import { afterEach, describe, expect, it } from 'vitest';
import { b64url, derToRaw, newChallenge, readClientData, useChallenge, verifyAssertion, type StoredPasskey } from './passkey';
import { closeTestDbs, pgTestDb } from './pgtest';

afterEach(closeTestDbs);

const RP = 'example.test';
const ORIGIN = 'https://example.test';

/** r||s into DER, as an authenticator sends it. */
function rawToDer(raw: Uint8Array): Uint8Array {
	const part = (v: Uint8Array) => {
		let i = 0;
		while (i < v.length - 1 && v[i] === 0) i++;
		const t = v.subarray(i);
		const body = t[0] & 0x80 ? [0, ...t] : [...t];
		return [0x02, body.length, ...body];
	};
	const seq = [...part(raw.subarray(0, 32)), ...part(raw.subarray(32))];
	return new Uint8Array([0x30, seq.length, ...seq]);
}

async function device() {
	const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
	const key: StoredPasskey = { id: 'k1', public_key: b64url.encode(await crypto.subtle.exportKey('spki', pair.publicKey)), counter: 0 };
	const sign = async (o: { rp?: string; flags?: number; counter?: number; challenge?: string; type?: string } = {}) => {
		const auth = new Uint8Array(37);
		auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(o.rp ?? RP))));
		auth[32] = o.flags ?? 0x05;
		new DataView(auth.buffer).setUint32(33, o.counter ?? 0);
		const client = new TextEncoder().encode(JSON.stringify({ type: o.type ?? 'webauthn.get', challenge: o.challenge ?? 'abc', origin: ORIGIN }));
		const signed = new Uint8Array([...auth, ...new Uint8Array(await crypto.subtle.digest('SHA-256', client))]);
		const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed));
		return { clientDataJSON: b64url.encode(client), authenticatorData: b64url.encode(auth), signature: b64url.encode(rawToDer(raw)) };
	};
	return { key, sign };
}

describe('passkey sign-in', () => {
	it('accepts a signature from the stored key, for this site, with the person verified', async () => {
		const d = await device();
		expect(await verifyAssertion(d.key, await d.sign(), RP)).toBe(0);
		expect(await verifyAssertion(d.key, await d.sign({ counter: 7 }), RP)).toBe(7);
	});
	it('refuses another site, no verification, a replay, a changed message and another key', async () => {
		const d = await device();
		expect(await verifyAssertion(d.key, await d.sign({ rp: 'evil.test' }), RP)).toBeNull();
		expect(await verifyAssertion(d.key, await d.sign({ flags: 0x01 }), RP)).toBeNull();
		expect(await verifyAssertion({ ...d.key, counter: 7 }, await d.sign({ counter: 7 }), RP)).toBeNull();
		const a = await d.sign();
		expect(await verifyAssertion(d.key, { ...a, clientDataJSON: b64url.encode(new TextEncoder().encode('{"type":"webauthn.get"}')) }, RP)).toBeNull();
		expect(await verifyAssertion((await device()).key, a, RP)).toBeNull();
		expect(await verifyAssertion(d.key, { ...a, signature: 'AAAA' }, RP)).toBeNull();
	});
	it('reads what the browser signed only when it is for this site and purpose', async () => {
		const d = await device();
		const a = await d.sign({ challenge: 'xyz' });
		expect(readClientData(a.clientDataJSON, 'webauthn.get', ORIGIN)?.challenge).toBe('xyz');
		expect(readClientData(a.clientDataJSON, 'webauthn.create', ORIGIN)).toBeNull();
		expect(readClientData(a.clientDataJSON, 'webauthn.get', 'https://evil.test')).toBeNull();
		expect(readClientData('not-json', 'webauthn.get', ORIGIN)).toBeNull();
	});
	it('turns a DER signature into r and s', () => {
		const raw = new Uint8Array(64).fill(0x80);
		raw[32] = 0;
		expect(derToRaw(rawToDer(raw))).toEqual(raw);
		expect(derToRaw(new Uint8Array([1, 2, 3]))).toBeNull();
	});
});

describe('passkey challenge', () => {
	const now = new Date('2026-12-07T04:00:00.000Z');
	const SECRET = 'test-secret';

	it('is made without storing anything, and works once', async () => {
		const { directory: db } = await pgTestDb();
		const challenge = await newChallenge(SECRET, now);
		expect(challenge).toMatch(/^[\w-]{20,100}$/);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM auth_limits').first<{ n: number }>())?.n).toBe(0);
		expect(await useChallenge(db, SECRET, challenge, now)).toBe(true);
		expect(await useChallenge(db, SECRET, challenge, now)).toBe(false);
	});

	it('refuses one that is made up, changed, from another secret or older than five minutes', async () => {
		const { directory: db } = await pgTestDb();
		const challenge = await newChallenge(SECRET, now);
		expect(await useChallenge(db, SECRET, b64url.encode(crypto.getRandomValues(new Uint8Array(36))), now)).toBe(false);
		expect(await useChallenge(db, SECRET, challenge.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')), now)).toBe(false);
		expect(await useChallenge(db, 'other', challenge, now)).toBe(false);
		expect(await useChallenge(db, SECRET, challenge, new Date(now.getTime() + 301_000))).toBe(false);
		expect(await useChallenge(db, SECRET, 'short', now)).toBe(false);
		// None of those used it up.
		expect(await useChallenge(db, SECRET, challenge, now)).toBe(true);
	});
});
