// One shared Postgres database (Neon) behind the D1 shape the rest of the app uses.
// Relative imports only: worker/index.ts bundles this file.
import { neonExec } from './neon';
import { pgDb, type Exec } from './pg';

/**
 * Row-level security only holds if the app's role is not a superuser, has no
 * BYPASSRLS and does not own (or belong to the owner of) the tables, and if it
 * is switched on for them. `transactions` stands for them all, and it is the one
 * the app's own queries reach, not a table of that name in another schema. Throws
 * an Error named 'UnsafeDatabaseRole' otherwise; hooks answer 503.
 */
export async function checkRole(exec: Exec): Promise<void> {
	const [r] = await exec(
		[
			{
				text: `SELECT r.rolbypassrls AS bypass, r.rolsuper AS super, pg_has_role(current_user, c.relowner, 'MEMBER') AS owns, c.relrowsecurity AS guarded
				 FROM pg_roles r, pg_class c WHERE r.rolname = current_user AND c.oid = to_regclass('transactions')`,
				params: []
			}
		],
		null
	);
	const row = r.rows[0];
	// No row (no transactions table, or no role row) fails closed too.
	if (!row || row.bypass || row.super || row.owns || !row.guarded) {
		const e = new Error('DATABASE_URL must be the trail_app login role: not a superuser, no BYPASSRLS, not the table owner, and row-level security must be on');
		e.name = 'UnsafeDatabaseRole';
		throw e;
	}
}

/** Per isolate: one check per connection string, kept unless the check itself could not run. */
const checked = new Map<string, Promise<void>>();

function checkedExec(url: string, exec: Exec): Exec {
	return async (statements, userId) => {
		let check = checked.get(url);
		if (!check) {
			check = checkRole(exec);
			checked.set(url, check);
			// A network failure is tried again on the next request; an unsafe role stays refused.
			check.catch((e: unknown) => {
				if (!(e instanceof Error && e.name === 'UnsafeDatabaseRole')) checked.delete(url);
			});
		}
		await check;
		return exec(statements, userId);
	};
}

/**
 * Adds the database to a Worker environment: `DB` is the directory (no person
 * set), `DB_FOR(id)` is one person's view. Tests that already supply `DB_FOR`
 * get their environment back unchanged.
 */
export function withDatabase<E extends { DATABASE_URL?: string; DB?: unknown }>(env: E): E & { DB: D1Database; DB_FOR: (userId: number) => D1Database } {
	if ('DB_FOR' in env && env.DB_FOR) return env as E & { DB: D1Database; DB_FOR: (userId: number) => D1Database };
	if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
	const exec = checkedExec(env.DATABASE_URL, neonExec(env.DATABASE_URL));
	// Object.create: every other binding is read through from the real environment.
	return Object.assign(Object.create(env), { DB: pgDb(exec, null), DB_FOR: (id: number) => pgDb(exec, id) });
}
