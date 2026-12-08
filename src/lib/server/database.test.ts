import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Exec } from './pg';
import { closeTestDbs, migratedPglite, pgliteExec } from './pgtest';

// withDatabase builds its executor with neonExec; here each URL names a PGlite executor instead.
const execs = new Map<string, Exec>();
vi.mock('./neon', () => ({ neonExec: (url: string) => execs.get(url)! }));
const { checkRole, withDatabase } = await import('./database');

afterEach(closeTestDbs);

/** An executor as `role` (null: the superuser) that counts the calls it gets. */
async function counted(role: string | null) {
	const inner = pgliteExec(await migratedPglite(), role);
	const calls = { n: 0 };
	const exec: Exec = (s, u) => (calls.n++, inner(s, u));
	return { exec, calls };
}

describe('the database role', () => {
	it('trail_app passes the check', async () => {
		const { exec } = await counted('trail_app');
		await expect(checkRole(exec)).resolves.toBeUndefined();
	});

	it('the superuser fails it', async () => {
		const { exec } = await counted(null);
		await expect(checkRole(exec)).rejects.toMatchObject({ name: 'UnsafeDatabaseRole' });
	});

	it('the role that owns the tables fails it', async () => {
		const pg = await migratedPglite();
		const owner = (await pg.query<{ o: string }>("SELECT pg_get_userbyid(relowner) AS o FROM pg_class WHERE relname = 'transactions'")).rows[0].o;
		await pg.exec('CREATE ROLE plain_owner_member; GRANT trail_app TO plain_owner_member;');
		await pg.exec(`GRANT ${owner} TO plain_owner_member`);
		await expect(checkRole(pgliteExec(pg, 'plain_owner_member'))).rejects.toMatchObject({ name: 'UnsafeDatabaseRole' });
	});

	it('fails when the table it guards has row-level security switched off', async () => {
		const pg = await migratedPglite();
		await pg.exec('ALTER TABLE transactions DISABLE ROW LEVEL SECURITY');
		await expect(checkRole(pgliteExec(pg, 'trail_app'))).rejects.toMatchObject({ name: 'UnsafeDatabaseRole' });
	});

	it('looks at the table the app reads, not one of the same name elsewhere', async () => {
		const pg = await migratedPglite();
		// Owned by a role trail_app belongs to: read by mistake, it would fail the check.
		await pg.exec('CREATE ROLE elsewhere_owner; GRANT elsewhere_owner TO trail_app; CREATE SCHEMA elsewhere AUTHORIZATION elsewhere_owner; CREATE TABLE elsewhere.transactions (); ALTER TABLE elsewhere.transactions OWNER TO elsewhere_owner;');
		await expect(checkRole(pgliteExec(pg, 'trail_app'))).resolves.toBeUndefined();
	});

	it('withDatabase checks once per isolate, before the first query', async () => {
		const { exec, calls } = await counted('trail_app');
		execs.set('postgres://safe', exec);
		const env = withDatabase({ DATABASE_URL: 'postgres://safe' });
		expect(await env.DB.prepare('SELECT 1 AS one').first()).toEqual({ one: 1 });
		expect(calls.n).toBe(2);
		await env.DB_FOR(1).prepare('SELECT 1').run();
		const again = withDatabase({ DATABASE_URL: 'postgres://safe' });
		await again.DB.prepare('SELECT 1').run();
		expect(calls.n).toBe(4);
	});

	it('withDatabase refuses every query as an unsafe role', async () => {
		const { exec, calls } = await counted(null);
		execs.set('postgres://owner', exec);
		const env = withDatabase({ DATABASE_URL: 'postgres://owner' });
		await expect(env.DB.prepare('SELECT 1').run()).rejects.toMatchObject({ name: 'UnsafeDatabaseRole' });
		await expect(env.DB_FOR(1).prepare('SELECT 1').run()).rejects.toMatchObject({ name: 'UnsafeDatabaseRole' });
		// Only the check ran, once.
		expect(calls.n).toBe(1);
	});
});
