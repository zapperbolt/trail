// Test helper: an in-memory Postgres (PGlite) with every file in pg/migrations
// applied, behind the same executor shape as production. Only imported by tests.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgDb, type Exec, type PgResult } from './pg';

const DIR = 'pg/migrations';

/** `before` is SQL run as the superuser ahead of the migrations, as pg-migrate creates schema_migrations first. */
export async function pgTestDb(before?: string): Promise<{ exec: Exec; directory: D1Database; forUser(id: number): D1Database }> {
	const pg = await PGlite.create();
	if (before) await pg.exec(before);
	// Migrations run as the superuser, like the migrate script does against Neon.
	for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) await pg.exec(readFileSync(`${DIR}/${f}`, 'utf8'));

	// Every call is one transaction as trail_app, so row-level security applies as it does in production.
	const exec: Exec = (statements, userId) =>
		pg.transaction(async (tx) => {
			await tx.query('SET LOCAL ROLE trail_app');
			if (userId !== null) await tx.query("SELECT set_config('app.user_id', $1, true)", [String(userId)]);
			const out: PgResult[] = [];
			for (const s of statements) {
				const r = await tx.query<Record<string, unknown>>(s.text, s.params);
				out.push({ rows: r.rows, fields: r.fields, rowCount: r.affectedRows ?? null });
			}
			return out;
		});

	return { exec, directory: pgDb(exec, null), forUser: (id: number) => pgDb(exec, id) };
}
