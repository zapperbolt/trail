import { afterEach, describe, expect, it } from 'vitest';
import { clearLimit, countLimit, hitLimit, purgeLimits } from './limits';
import { closeTestDbs, pgTestDb } from './pgtest';
import { clearFailures, clearPasscodeTries, isLockedOut, passcodeTry, passcodeUsable, recordFailure } from './session';

afterEach(closeTestDbs);

const T0 = new Date('2026-12-07T04:00:00.000Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

describe('sign-in limits kept in the database', () => {
	it('counts within a window and starts again once it has run out', async () => {
		const { directory: db } = await pgTestDb();
		expect(await hitLimit(db, 'k', 900, T0)).toBe(1);
		expect(await hitLimit(db, 'k', 900, later(1))).toBe(2);
		expect(await countLimit(db, 'k', later(2))).toBe(2);
		// The window is 15 minutes from the first hit, not from the latest.
		expect(await countLimit(db, 'k', later(16))).toBe(0);
		expect(await hitLimit(db, 'k', 900, later(16))).toBe(1);
	});

	it('does not lose hits that arrive together', async () => {
		const { directory: db } = await pgTestDb();
		await Promise.all(Array.from({ length: 8 }, () => hitLimit(db, 'k', 900, T0)));
		expect(await countLimit(db, 'k', T0)).toBe(8);
	});

	it('clears one key and purges only what has run out', async () => {
		const { directory: db } = await pgTestDb();
		await hitLimit(db, 'a', 60, T0);
		await hitLimit(db, 'b', 3600, T0);
		await clearLimit(db, 'a');
		expect(await countLimit(db, 'a', T0)).toBe(0);
		await hitLimit(db, 'a', 60, T0);
		await purgeLimits(db, later(5));
		expect((await db.prepare('SELECT key FROM auth_limits ORDER BY key').all<{ key: string }>()).results).toEqual([{ key: 'b' }]);
	});
});

describe('lockout', () => {
	it('locks an address out after five wrong tries, and a right one clears it', async () => {
		const { directory: db } = await pgTestDb();
		for (let i = 0; i < 4; i++) await recordFailure(db, '203.0.113.9', T0);
		expect(await isLockedOut(db, '203.0.113.9', T0)).toBe(false);
		await recordFailure(db, '203.0.113.9', T0);
		expect(await isLockedOut(db, '203.0.113.9', T0)).toBe(true);
		expect(await isLockedOut(db, '203.0.113.10', T0)).toBe(false);
		expect(await isLockedOut(db, '203.0.113.9', later(16))).toBe(false);
		await clearFailures(db, '203.0.113.9');
		expect(await isLockedOut(db, '203.0.113.9', T0)).toBe(false);
	});

	it('locks the passcode for everyone after five wrong tries from anywhere', async () => {
		const { directory: db } = await pgTestDb();
		// Five different addresses: the per-address lock never trips.
		// Each try is counted as it is made, before the passcode is looked at.
		for (let i = 0; i < 5; i++) {
			expect(await passcodeTry(db, T0)).toBe(true);
			await recordFailure(db, `203.0.113.${i}`, T0);
		}
		expect(await passcodeTry(db, T0)).toBe(false);
		expect(await passcodeTry(db, later(16))).toBe(true);
	});

	it('counts passcode tries made together, and the right passcode clears them', async () => {
		const { directory: db } = await pgTestDb();
		const tries = await Promise.all(Array.from({ length: 12 }, () => passcodeTry(db, T0)));
		expect(tries.filter(Boolean)).toHaveLength(5);
		await clearPasscodeTries(db);
		expect(await passcodeTry(db, T0)).toBe(true);
	});

	it('refuses a passcode short enough to guess', () => {
		expect(passcodeUsable('123456')).toBe(false);
		expect(passcodeUsable('')).toBe(false);
		expect(passcodeUsable('a-long-made-up-passcode')).toBe(true);
	});
});
