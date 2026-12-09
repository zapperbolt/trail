// Test helper: a fresh in-memory Postgres with one seeded person (id 1), behind
// the D1 API the app uses. Only imported by tests.
import { pgTestDb } from './pgtest';

/** One person's view of a new database. Their id is 1, given by the identity column. */
export async function testDb(): Promise<D1Database> {
	const { directory, forUser } = await pgTestDb();
	const { id } = (await directory
		.prepare('INSERT INTO users (email, inbox) VALUES (?1, ?2) RETURNING id')
		.bind('owner@example.com', 'owner-inbox@example.com')
		.first<{ id: number }>())!;
	const db = forUser(id);
	await db.prepare('SELECT seed_user()').run();
	return db;
}

/** A key-value store with the part of the KV API the app uses. */
export function testKv(): KVNamespace {
	const m = new Map<string, string>();
	return {
		// As KV does: `get(key, 'json')` (or `{ type: 'json' }`) hands back the parsed value.
		get: async (k: string, type?: string | { type?: string }) => {
			const v = m.get(k);
			if (v === undefined) return null;
			return (typeof type === 'string' ? type : type?.type) === 'json' ? JSON.parse(v) : v;
		},
		put: async (k: string, v: string) => void m.set(k, v),
		delete: async (k: string) => void m.delete(k),
		list: async ({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number } = {}) => ({
			keys: [...m.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit).map((name) => ({ name }))
		})
	} as unknown as KVNamespace;
}
