// Counters for wrong sign-in tries, kept in the database (auth_limits) so that
// hits arriving together are all counted. Relative imports only: tenant.ts and
// session.ts are bundled from worker/index.ts.

/**
 * Counts one more against `key` and returns the count so far. The window is
 * `windowS` seconds from the first hit; after that the count starts again at 1.
 */
export async function hitLimit(db: D1Database, key: string, windowS: number, now = new Date()): Promise<number> {
	const row = await db
		.prepare(
			`INSERT INTO auth_limits (key, n, expires_at) VALUES (?1, 1, ?2)
			 ON CONFLICT (key) DO UPDATE SET
			   n = CASE WHEN auth_limits.expires_at <= ?3 THEN 1 ELSE auth_limits.n + 1 END,
			   expires_at = CASE WHEN auth_limits.expires_at <= ?3 THEN ?2 ELSE auth_limits.expires_at END
			 RETURNING n`
		)
		.bind(key, new Date(now.getTime() + windowS * 1000).toISOString(), now.toISOString())
		.first<{ n: number }>();
	return row?.n ?? 0;
}

/** The count against `key` in its current window: 0 when there is none or it has run out. */
export async function countLimit(db: D1Database, key: string, now = new Date()): Promise<number> {
	const row = await db.prepare('SELECT n FROM auth_limits WHERE key = ?1 AND expires_at > ?2').bind(key, now.toISOString()).first<{ n: number }>();
	return row?.n ?? 0;
}

export async function clearLimit(db: D1Database, key: string): Promise<void> {
	await db.prepare('DELETE FROM auth_limits WHERE key = ?').bind(key).run();
}

/**
 * True the first time `key` is claimed and false ever after, until it runs out.
 * For things that may be used once, such as a passkey challenge.
 */
export async function claimOnce(db: D1Database, key: string, windowS: number, now = new Date()): Promise<boolean> {
	const r = await db
		.prepare('INSERT INTO auth_limits (key, n, expires_at) VALUES (?1, 1, ?2) ON CONFLICT (key) DO NOTHING')
		.bind(key, new Date(now.getTime() + windowS * 1000).toISOString())
		.run();
	return (r.meta.changes ?? 0) > 0;
}

/** Removes every counter whose window has run out. The hourly job calls it. */
export async function purgeLimits(db: D1Database, now = new Date()): Promise<void> {
	await db.prepare('DELETE FROM auth_limits WHERE expires_at <= ?').bind(now.toISOString()).run();
}
