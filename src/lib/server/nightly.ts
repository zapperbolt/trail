import type { User } from './tenant';

/** Runs a day: one every 5 minutes. */
const SLOTS = 288;

/**
 * Everyone whose 5 minutes it is: person `id` runs (id - 1) % 288 slots after 19:00 UTC
 * (03:00 Singapore time), so the owner keeps that slot and 500 people make at most 2 a run.
 * Small runs matter: every database call is a subrequest, and a run has a limit on those.
 */
export function dueNow(users: User[], now: Date): User[] {
	const minutes = (now.getUTCHours() - 19 + 24) % 24 * 60 + now.getUTCMinutes();
	const turn = Math.floor(minutes / 5);
	return users.filter((u) => (u.id - 1) % SLOTS === turn);
}

/** The first run of each hour also does the upkeep that is for everyone. */
export const hourlyTurn = (now: Date): boolean => now.getUTCMinutes() < 5;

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
