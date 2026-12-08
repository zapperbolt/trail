import { describe, expect, it } from 'vitest';
import { createSession, verifySession } from './session';
import { sha256Hex, timingSafeEqual } from './crypto';

describe('session cookie', () => {
	const secret = 'test-secret';
	const now = 1_800_000_000_000;

	it('accepts its own fresh token', async () => {
		expect(await verifySession(secret, await createSession(secret, 7, now), now)).toMatchObject({ userId: 7 });
	});
	it('rejects another secret, a tampered token and an expired one', async () => {
		const token = await createSession(secret, 7, now);
		expect(await verifySession('other', token, now)).toBeNull();
		// Changing who the token is for breaks its signature.
		expect(await verifySession(secret, token.replace('.7.', '.8.'), now)).toBeNull();
		expect(await verifySession(secret, token.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), now)).toBeNull();
		expect(await verifySession(secret, token, now + 366 * 86_400_000)).toBeNull();
		expect(await verifySession(secret, undefined, now)).toBeNull();
	});
	it('carries which sign-in round it belongs to, and a token from before rounds counts as round 0', async () => {
		expect(await verifySession(secret, await createSession(secret, 7, now), now)).toMatchObject({ userId: 7, epoch: 0 });
		const token = await createSession(secret, 7, now, 3);
		expect(await verifySession(secret, token, now)).toMatchObject({ userId: 7, epoch: 3 });
		// The round is signed: it cannot be edited to match.
		expect(await verifySession(secret, token.replace('.7.3.', '.7.4.'), now)).toBeNull();
	});
});

describe('crypto helpers', () => {
	it('compares in constant time and handles length mismatch', () => {
		expect(timingSafeEqual('abc', 'abc')).toBe(true);
		expect(timingSafeEqual('abc', 'abd')).toBe(false);
		expect(timingSafeEqual('abc', 'abcd')).toBe(false);
	});
	it('hashes stably', async () => {
		expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});
});
