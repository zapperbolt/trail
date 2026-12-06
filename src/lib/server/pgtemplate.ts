// Test helper: applies pg/migrations to a PGlite. Kept apart from pgtest.ts so
// vitest's global setup (pgtest-setup.ts) can use it outside a test worker.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

// From this file, not the working directory, so tests run from anywhere.
const DIR = fileURLToPath(new URL('../../../pg/migrations/', import.meta.url));

export async function migrate(pg: PGlite): Promise<void> {
	// Migrations run as the superuser, like the migrate script does against Neon.
	for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) await pg.exec(readFileSync(DIR + f, 'utf8'));
}

/** A new database with every migration applied, dumped as a data directory. */
export async function buildTemplate(): Promise<Blob> {
	const pg = await PGlite.create();
	await migrate(pg);
	const blob = await pg.dumpDataDir('none');
	await pg.close();
	return blob;
}
