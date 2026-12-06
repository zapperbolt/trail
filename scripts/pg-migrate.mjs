// Applies pg/migrations/*.sql to the database at MIGRATE_URL, in name order,
// each file once and in its own transaction. Stops at the first error.
//
//   MIGRATE_URL=postgres://owner@… npm run db:migrate
//
// schema_migrations keeps a sha256 of every file it applied. A file that has
// changed (or gone) since it was applied stops the run before anything is
// applied: a migration is never edited in place, a new one is added instead.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** sha256 of 0001_baseline.sql as the Neon project's main branch applied it (commit 446789d), before hashes were kept. */
const KNOWN = { '0001_baseline.sql': '037cedc7fd946d26aa09806d3f200ea6e6da077b07da9c8172acdfc446aee2f3' };

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * `db` needs `query(text, params)` returning `{ rows }` and `exec(text)` for a
 * file of several statements (a pg Client, adapted, or a PGlite).
 */
export async function migrate(db, dir, log = console.log) {
	await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now());
		ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS sha256 text`);
	const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
	const hashes = new Map(files.map((f) => [f, sha256(readFileSync(join(dir, f)))]));
	const applied = (await db.query('SELECT name, sha256 FROM schema_migrations ORDER BY name')).rows;

	// Check everything already applied before applying anything new.
	for (const { name, sha256: stored } of applied) {
		const now = hashes.get(name);
		if (now === undefined) throw new Error(`${name} was applied but is not in ${dir}. Restore it; never delete an applied migration.`);
		const was = stored ?? KNOWN[name];
		if (was === undefined) {
			log(`warning: ${name} was applied before hashes were kept; it cannot be checked`);
			continue;
		}
		if (now !== was)
			throw new Error(
				`${name} has changed since it was applied (applied sha256 ${was}, file now ${now}). ` +
					'Put the file back as it was and make the change in a new migration.'
			);
		if (stored === null) await db.query('UPDATE schema_migrations SET sha256 = $1 WHERE name = $2', [was, name]);
	}

	const done = new Set(applied.map((r) => r.name));
	for (const name of files) {
		if (done.has(name)) continue;
		log(`applying ${name}`);
		try {
			await db.exec('BEGIN');
			await db.exec(readFileSync(join(dir, name), 'utf8'));
			await db.query('INSERT INTO schema_migrations (name, sha256) VALUES ($1, $2)', [name, hashes.get(name)]);
			await db.exec('COMMIT');
		} catch (e) {
			await db.exec('ROLLBACK').catch(() => {});
			throw new Error(`${name}: ${e instanceof Error ? e.message : e}`);
		}
	}
	log('up to date');
}

async function main() {
	const url = process.env.MIGRATE_URL;
	if (!url) {
		console.error('Set MIGRATE_URL to the database connection string (an owner role, not trail_app).');
		process.exit(1);
	}
	const { default: pg } = await import('pg');
	const client = new pg.Client({ connectionString: url });
	try {
		await client.connect();
		const db = { query: (text, params) => client.query(text, params), exec: (text) => client.query(text) };
		await migrate(db, fileURLToPath(new URL('../pg/migrations/', import.meta.url)));
	} catch (e) {
		console.error(e instanceof Error ? e.message : e);
		process.exitCode = 1;
	} finally {
		await client.end().catch(() => {});
	}
}

const direct = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (direct) await main();
