// Passkey (WebAuthn) unlock: Face ID, a fingerprint or a security key. The
// device holds the private key; the app stores only the public key. A passkey
// can only be added while already unlocked with the passcode, so that session
// is what vouches for it and no attestation is checked. ES256 keys only, which
// every phone and laptop authenticator offers.

import { b64url } from '../b64url';
import { hmacHex, timingSafeEqual } from './crypto';
import { claimOnce } from './limits';

export { b64url };

export interface StoredPasskey {
	id: string;
	public_key: string;
	counter: number;
}

const CHALLENGE_TTL = 300;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
/** The first 16 bytes of the signature over a challenge's random part and expiry, as hex. */
const challengeMac = async (secret: string, body: Uint8Array) => (await hmacHex(secret, `webauthn.${hex(body)}`)).slice(0, 32);

/**
 * A fresh challenge, good for five minutes. Nothing is stored to make one: it is
 * 16 random bytes, when it runs out, and a signature over both, so asking for
 * challenges costs the app nothing.
 */
export async function newChallenge(secret: string, now = new Date()): Promise<string> {
	const out = new Uint8Array(36);
	crypto.getRandomValues(out.subarray(0, 16));
	new DataView(out.buffer).setUint32(16, Math.floor(now.getTime() / 1000) + CHALLENGE_TTL);
	const mac = await challengeMac(secret, out.subarray(0, 20));
	for (let i = 0; i < 16; i++) out[20 + i] = parseInt(mac.slice(i * 2, i * 2 + 2), 16);
	return b64url.encode(out);
}

/** True once for a challenge this app issued and that has not run out; it cannot be used again. `db` is the directory. */
export async function useChallenge(db: D1Database, secret: string, challenge: string, now = new Date()): Promise<boolean> {
	if (!secret || !/^[\w-]{20,100}$/.test(challenge)) return false;
	let bytes: Uint8Array;
	try {
		bytes = b64url.decode(challenge);
	} catch {
		return false;
	}
	if (bytes.length !== 36) return false;
	const body = bytes.subarray(0, 20);
	if (!timingSafeEqual(await challengeMac(secret, body), hex(bytes.subarray(20)))) return false;
	const left = new DataView(bytes.buffer, bytes.byteOffset + 16, 4).getUint32(0) - Math.floor(now.getTime() / 1000);
	if (left <= 0) return false;
	// Remembered only from here, once it has proved to be ours, and only until it would have run out anyway.
	return claimOnce(db, `webauthn:${hex(body.subarray(0, 16))}`, left, now);
}

interface ClientData {
	type: string;
	challenge: string;
	origin: string;
}

/**
 * Reads what the browser signed over. Null when it is not for this site and purpose. `origin` is
 * the one origin allowed, or a list of them (the website and the Android app, for the phone).
 */
export function readClientData(clientDataJSON: string, type: 'webauthn.create' | 'webauthn.get', origin: string | readonly string[]): ClientData | null {
	const allowed = typeof origin === 'string' ? [origin] : origin;
	try {
		const d = JSON.parse(new TextDecoder().decode(b64url.decode(clientDataJSON))) as ClientData;
		return d.type === type && allowed.includes(d.origin) && typeof d.challenge === 'string' ? d : null;
	} catch {
		return null;
	}
}

const importKey = (spki: string) => crypto.subtle.importKey('spki', b64url.decode(spki), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);

/** True when the text is a usable ES256 public key. */
export async function validPublicKey(spki: string): Promise<boolean> {
	try {
		await importKey(spki);
		return true;
	} catch {
		return false;
	}
}

/** An ECDSA signature as the authenticator sends it (DER) into the fixed r||s form WebCrypto wants. */
export function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (der[0] !== 0x30) return null;
	let at = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2;
	const out = new Uint8Array(new ArrayBuffer(64));
	for (const offset of [0, 32]) {
		if (der[at] !== 0x02) return null;
		const len = der[at + 1];
		let v = der.subarray(at + 2, at + 2 + len);
		while (v.length > 32 && v[0] === 0) v = v.subarray(1);
		if (v.length > 32) return null;
		out.set(v, offset + 32 - v.length);
		at += 2 + len;
	}
	return out;
}

export interface Assertion {
	clientDataJSON: string;
	authenticatorData: string;
	signature: string;
}

/**
 * Checks a sign-in with a stored passkey: made for this site, with the person
 * present and verified (face, finger or PIN), signed by the stored key, and
 * not a replay of an older one. Returns the new counter, or null.
 */
export async function verifyAssertion(key: StoredPasskey, a: Assertion, rpId: string): Promise<number | null> {
	try {
		const auth = b64url.decode(a.authenticatorData);
		if (auth.length < 37) return null;
		const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
		if (!rpHash.every((x, i) => x === auth[i])) return null;
		// Bit 0: someone was there. Bit 2: the device checked who.
		if ((auth[32] & 0x05) !== 0x05) return null;
		const counter = new DataView(auth.buffer, auth.byteOffset + 33, 4).getUint32(0);
		// Many passkeys always report 0. Where a counter is kept, it must go up.
		if ((key.counter > 0 || counter > 0) && counter <= key.counter) return null;

		const sig = derToRaw(b64url.decode(a.signature));
		if (!sig) return null;
		const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', b64url.decode(a.clientDataJSON)));
		const signed = new Uint8Array(auth.length + 32);
		signed.set(auth);
		signed.set(clientHash, auth.length);
		const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(key.public_key), sig, signed);
		return ok ? counter : null;
	} catch {
		return null;
	}
}

export async function listPasskeys(db: D1Database, userId: number) {
	return (
		await db.prepare('SELECT id, name, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at').bind(userId).all<{ id: string; name: string; created_at: string }>()
	).results;
}

/**
 * Where the phone app's passkeys may come from. iOS signs with the site's own origin. Android
 * signs with "android:apk-key-hash:" and the SHA-256 of the key the app is signed with, so
 * that is allowed only for the fingerprints set in ANDROID_CERT_SHA256 (hex, as the Play
 * Console and keytool print it; several are comma-separated). Nothing set, no Android origin.
 */
export function appOrigins(siteOrigin: string, androidCertSha256: string | undefined): string[] {
	const out = [siteOrigin];
	for (const one of (androidCertSha256 ?? '').split(',')) {
		const hex = one.replace(/[:\s]/g, '');
		if (!/^[0-9a-f]{64}$/i.test(hex)) continue;
		const bytes = new Uint8Array(32);
		for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
		out.push(`android:apk-key-hash:${b64url.encode(bytes)}`);
	}
	return out;
}

const MAX_KEYS = 10;

/**
 * Adds a passkey for a person who is signed in, which is what vouches for it. Returns null when
 * added, or what to tell them. `control` is the directory. The same steps for the website and
 * the phone; only the origins allowed differ.
 */
export async function addPasskey(control: D1Database, secret: string, userId: number, body: Record<string, unknown> | null, origins: readonly string[]): Promise<string | null> {
	const text = (k: string) => (typeof body?.[k] === 'string' ? (body[k] as string) : '');
	const client = readClientData(text('clientDataJSON'), 'webauthn.create', origins);
	if (!client || !(await useChallenge(control, secret, client.challenge))) return 'That took too long. Try again.';
	if (body?.alg !== -7 || !(await validPublicKey(text('publicKey')))) return 'This device offers a kind of passkey Trail cannot use.';
	const id = text('id');
	if (!/^[\w-]{10,400}$/.test(id)) return 'Bad passkey.';
	const count = await control.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').bind(userId).first<{ n: number }>();
	if ((count?.n ?? 0) >= MAX_KEYS) return 'Remove a passkey before adding another.';
	// DO NOTHING: an id that is already someone's can never be taken over.
	await control
		.prepare('INSERT INTO passkeys (id, public_key, counter, name, user_id) VALUES (?, ?, 0, ?, ?) ON CONFLICT DO NOTHING')
		.bind(id, text('publicKey'), text('name').trim().slice(0, 40) || 'This device', userId)
		.run();
	return null;
}

/**
 * Checks a passkey sign-in and moves its counter on. Returns whose it is, or null. `db` is the
 * directory. Failures are counted by the caller, which knows the address.
 */
export async function passkeySignIn(
	db: D1Database,
	secret: string,
	body: Record<string, unknown> | null,
	origins: readonly string[],
	rpId: string
): Promise<{ user_id: number; session_epoch: number } | null> {
	const text = (k: string) => (typeof body?.[k] === 'string' ? (body[k] as string) : '');
	const key = await db
		.prepare('SELECT p.id, p.public_key, p.counter, p.user_id, u.session_epoch FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?')
		.bind(text('id'))
		.first<StoredPasskey & { user_id: number; session_epoch: number }>();
	const client = readClientData(text('clientDataJSON'), 'webauthn.get', origins);
	const counter =
		key && client && (await useChallenge(db, secret, client.challenge))
			? await verifyAssertion(key, { clientDataJSON: text('clientDataJSON'), authenticatorData: text('authenticatorData'), signature: text('signature') }, rpId)
			: null;
	if (!key || counter === null) return null;
	await db.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(counter, key.id).run();
	return { user_id: key.user_id, session_epoch: key.session_epoch };
}
