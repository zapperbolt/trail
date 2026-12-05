// Applies pg/migrations/*.sql to the database at MIGRATE_URL, in name order,
// each file once and in its own transaction. Stops at the first error.
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.MIGRATE_URL;
if (!url) {
	console.error('Set MIGRATE_URL to the database connection string (an owner role, not trail_app).');
	process.exit(1);
}

const dir = new URL('../pg/migrations/', import.meta.url);
const client = new pg.Client({ connectionString: url });

try {
	await client.connect();
	await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
	const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
	const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
	for (const name of files) {
		if (done.has(name)) continue;
		console.log(`applying ${name}`);
		try {
			await client.query('BEGIN');
			await client.query(readFileSync(new URL(name, dir), 'utf8'));
			await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
			await client.query('COMMIT');
		} catch (e) {
			await client.query('ROLLBACK').catch(() => {});
			throw new Error(`${name}: ${e instanceof Error ? e.message : e}`);
		}
	}
	console.log('up to date');
} catch (e) {
	console.error(e instanceof Error ? e.message : e);
	process.exitCode = 1;
} finally {
	await client.end().catch(() => {});
}
