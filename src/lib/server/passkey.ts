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

/** Reads what the browser signed over. Null when it is not for this site and purpose. */
export function readClientData(clientDataJSON: string, type: 'webauthn.create' | 'webauthn.get', origin: string): ClientData | null {
	try {
		const d = JSON.parse(new TextDecoder().decode(b64url.decode(clientDataJSON))) as ClientData;
		return d.type === type && d.origin === origin && typeof d.challenge === 'string' ? d : null;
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
