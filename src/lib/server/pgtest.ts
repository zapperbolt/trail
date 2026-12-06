// Test helper: an in-memory Postgres (PGlite) with every file in pg/migrations
// applied, behind the same executor shape as production. Only imported by tests.
//
// Migrating takes most of a second, so each test worker migrates once and every
// test database after that is a copy of that data directory.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgDb, type Exec, type PgResult } from './pg';

// From this file, not the working directory, so tests run from anywhere.
const DIR = fileURLToPath(new URL('../../../pg/migrations/', import.meta.url));

async function migrate(pg: PGlite): Promise<void> {
	// Migrations run as the superuser, like the migrate script does against Neon.
	for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) await pg.exec(readFileSync(DIR + f, 'utf8'));
}

let template: Promise<Blob> | undefined;
/** The migrated data directory, built once per worker. */
function migrated(): Promise<Blob> {
	template ??= (async () => {
		const pg = await PGlite.create();
		await migrate(pg);
		const blob = await pg.dumpDataDir('none');
		await pg.close();
		return blob;
	})();
	return template;
}

const open = new Set<PGlite>();

/** Close every database this worker opened. Test files call it in afterEach. */
export async function closeTestDbs(): Promise<void> {
	const all = [...open];
	open.clear();
	await Promise.all(all.map((pg) => pg.close()));
}

/** A raw PGlite with every migration applied, connected as the superuser. Closed by closeTestDbs. */
export async function migratedPglite(before?: string): Promise<PGlite> {
	let pg: PGlite;
	if (before) {
		// SQL that must run ahead of the migrations needs a database built from nothing.
		pg = await PGlite.create();
		await pg.exec(before);
		await migrate(pg);
	} else {
		pg = await PGlite.create({ loadDataDir: await migrated() });
	}
	open.add(pg);
	return pg;
}

/** The production executor shape over PGlite: every call is one transaction, as `role` (or the superuser when null). */
export function pgliteExec(pg: PGlite, role: string | null): Exec {
	return (statements, userId) =>
		pg.transaction(async (tx) => {
			if (role) await tx.query(`SET LOCAL ROLE ${role}`);
			if (userId !== null) await tx.query("SELECT set_config('app.user_id', $1, true)", [String(userId)]);
			const out: PgResult[] = [];
			for (const s of statements) {
				const r = await tx.query<Record<string, unknown>>(s.text, s.params);
				out.push({ rows: r.rows, fields: r.fields, rowCount: r.affectedRows ?? null });
			}
			return out;
		});
}

/** `before` is SQL run as the superuser ahead of the migrations, as pg-migrate creates schema_migrations first. */
export async function pgTestDb(before?: string): Promise<{ exec: Exec; directory: D1Database; forUser(id: number): D1Database; close(): Promise<void> }> {
	const pg = await migratedPglite(before);
	// As trail_app, so row-level security applies as it does in production.
	const exec = pgliteExec(pg, 'trail_app');

	const close = async () => {
		open.delete(pg);
		await pg.close();
	};
	return { exec, directory: pgDb(exec, null), forUser: (id: number) => pgDb(exec, id), close };
}
