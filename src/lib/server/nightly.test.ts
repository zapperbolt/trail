import { afterEach, describe, expect, it, vi } from 'vitest';
import { dueThisHour, runForEach } from './nightly';
import type { User } from './tenant';

afterEach(() => vi.restoreAllMocks());

describe('nightly', () => {
	it('every person runs exactly once a day', () => {
		const users = Array.from({ length: 60 }, (_, i) => ({ id: i + 1 }) as User);
		const seen = Array.from({ length: 24 }, (_, h) => dueThisHour(users, new Date(Date.UTC(2026, 11, 5, h)))).flat();
		expect(seen.map((u) => u.id).sort((a, b) => a - b)).toEqual(users.map((u) => u.id));
	});
	it('the owner keeps the 03:00 Singapore slot', () =>
		expect(dueThisHour([{ id: 1 } as User], new Date(Date.UTC(2026, 11, 5, 19))).map((u) => u.id)).toEqual([1]));
	it('one person failing does not stop the next', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const users = [1, 25].map((id) => ({ id }) as User);
		const ran: number[] = [];
		await runForEach(dueThisHour(users, new Date(Date.UTC(2026, 11, 5, 19))), async (u) => {
			ran.push(u.id);
			if (u.id === 1) throw new Error('boom a@b.test');
		});
		expect(ran).toEqual([1, 25]);
		expect(spy).toHaveBeenCalledWith('[cron] failed', { user: 1, kind: 'Error' });
	});
});
