import type { User } from './tenant';

/** Everyone whose hour it is: person `id` runs at (id - 1) % 24 hours after 19:00 UTC (03:00 Singapore time), so the owner keeps that slot and any number of people spread over the day. */
export function dueThisHour(users: User[], now: Date): User[] {
	const turn = (now.getUTCHours() - 19 + 24) % 24;
	return users.filter((u) => (u.id - 1) % 24 === turn);
}

/** Runs the work for each person one after another; one person failing is logged (no email or message text) and does not stop the rest. */
export async function runForEach(users: User[], work: (user: User) => Promise<void>): Promise<void> {
	for (const user of users) {
		try {
			await work(user);
		} catch (err) {
			console.error('[cron] failed', { user: user.id, kind: err instanceof Error ? err.name : 'unknown' });
		}
	}
}
