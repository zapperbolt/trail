import { afterEach, describe, expect, it, vi } from 'vitest';
import { dueNow, hourlyTurn, runForEach } from './nightly';
import type { User } from './tenant';

afterEach(() => vi.restoreAllMocks());

describe('nightly', () => {
	// One run every 5 minutes: 288 a day.
	const runs = Array.from({ length: 288 }, (_, i) => new Date(Date.UTC(2026, 11, 5, 0, i * 5)));
	it('every person runs exactly once a day, and a run serves at most 2 of 500', () => {
		const users = Array.from({ length: 500 }, (_, i) => ({ id: i + 1 }) as User);
		const each = runs.map((at) => dueNow(users, at));
		expect(each.flat().map((u) => u.id).sort((a, b) => a - b)).toEqual(users.map((u) => u.id));
		expect(Math.max(...each.map((r) => r.length))).toBe(2);
	});
	it('the owner keeps the 03:00 Singapore slot, and a late start still counts', () => {
		expect(dueNow([{ id: 1 } as User], new Date(Date.UTC(2026, 11, 5, 19))).map((u) => u.id)).toEqual([1]);
		expect(dueNow([{ id: 1 } as User], new Date(Date.UTC(2026, 11, 5, 19, 4, 59))).map((u) => u.id)).toEqual([1]);
		expect(dueNow([{ id: 1 } as User], new Date(Date.UTC(2026, 11, 5, 19, 5)))).toEqual([]);
	});
	it('the upkeep for everyone runs once an hour', () => expect(runs.filter(hourlyTurn)).toHaveLength(24));
	it('one person failing does not stop the next', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const users = [1, 289].map((id) => ({ id }) as User);
		const ran: number[] = [];
		await runForEach(dueNow(users, new Date(Date.UTC(2026, 11, 5, 19))), async (u) => {
			ran.push(u.id);
			if (u.id === 1) throw new Error('boom a@b.test');
		});
		expect(ran).toEqual([1, 289]);
		expect(spy).toHaveBeenCalledWith('[cron] failed', { user: 1, kind: 'Error' });
	});
});
