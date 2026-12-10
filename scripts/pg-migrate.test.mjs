import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, sha256 } from './pg-migrate.mjs';

const REAL = 'pg/migrations';
const open = [];
const dirs = [];
afterEach(async () => {
	await Promise.all(open.splice(0).map((pg) => pg.close()));
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function db() {
	const pg = await PGlite.create();
	open.push(pg);
	return pg;
}
function tmp(files) {
	const d = mkdtempSync(join(tmpdir(), 'trail-migrations-'));
	dirs.push(d);
	for (const [name, sql] of Object.entries(files)) writeFileSync(join(d, name), sql);
	return d;
}
const logger = () => {
	const lines = [];
	return { lines, log: (l) => lines.push(l) };
};
const history = async (pg) => (await pg.query('SELECT name, sha256 FROM schema_migrations ORDER BY name')).rows;

// Each test starts an in-memory Postgres and applies every migration, which under a full
// run can take longer than the default 5 seconds.
describe('pg-migrate', { timeout: 30_000 }, () => {
	it('applies every file once and records its hash', async () => {
		const pg = await db();
		const a = logger();
		await migrate(pg, REAL, a.log);
		expect(a.lines).toEqual(['applying 0001_baseline.sql', 'applying 0002_main_catch_up.sql', 'applying 0003_sign_in_limits.sql', 'applying 0004_email_templates.sql', 'applying 0005_seed_twice.sql', 'applying 0006_template_sightings.sql', 'applying 0007_auto_refund.sql', 'up to date']);
		expect(await history(pg)).toEqual([
			{ name: '0001_baseline.sql', sha256: sha256(readFileSync(`${REAL}/0001_baseline.sql`)) },
			{ name: '0002_main_catch_up.sql', sha256: sha256(readFileSync(`${REAL}/0002_main_catch_up.sql`)) },
			{ name: '0003_sign_in_limits.sql', sha256: sha256(readFileSync(`${REAL}/0003_sign_in_limits.sql`)) },
			{ name: '0004_email_templates.sql', sha256: sha256(readFileSync(`${REAL}/0004_email_templates.sql`)) },
			{ name: '0005_seed_twice.sql', sha256: sha256(readFileSync(`${REAL}/0005_seed_twice.sql`)) },
			{ name: '0006_template_sightings.sql', sha256: sha256(readFileSync(`${REAL}/0006_template_sightings.sql`)) },
			{ name: '0007_auto_refund.sql', sha256: sha256(readFileSync(`${REAL}/0007_auto_refund.sql`)) }
		]);
		const b = logger();
		await migrate(pg, REAL, b.log);
		expect(b.lines).toEqual(['up to date']);
	});

	it('on Neon main (0001 applied by the old script, no hash column) applies 0002 and records 0001\'s hash', async () => {
		const pg = await db();
		await pg.exec('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
		await pg.exec(readFileSync(`${REAL}/0001_baseline.sql`, 'utf8'));
		await pg.query("INSERT INTO schema_migrations (name) VALUES ('0001_baseline.sql')");
		const a = logger();
		await migrate(pg, REAL, a.log);
		expect(a.lines).toEqual(['applying 0002_main_catch_up.sql', 'applying 0003_sign_in_limits.sql', 'applying 0004_email_templates.sql', 'applying 0005_seed_twice.sql', 'applying 0006_template_sightings.sql', 'applying 0007_auto_refund.sql', 'up to date']);
		expect((await history(pg)).every((r) => r.sha256)).toBe(true);
	});

	it('refuses, and applies nothing, when an applied file has changed since', async () => {
		const pg = await db();
		const dir = tmp({ '0001_a.sql': 'CREATE TABLE a (x int);' });
		await migrate(pg, dir, () => {});
		writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (x int, y int);');
		writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (x int);');
		await expect(migrate(pg, dir, () => {})).rejects.toThrow(/0001_a\.sql has changed since it was applied/);
		expect((await history(pg)).map((r) => r.name)).toEqual(['0001_a.sql']);
	});

	it('refuses when an applied file is gone', async () => {
		const pg = await db();
		const dir = tmp({ '0001_a.sql': 'CREATE TABLE a (x int);' });
		await migrate(pg, dir, () => {});
		rmSync(join(dir, '0001_a.sql'));
		await expect(migrate(pg, dir, () => {})).rejects.toThrow(/0001_a\.sql was applied but is not in/);
	});

	it('refuses when 0001 has no recorded hash and is not the version Neon applied', async () => {
		const pg = await db();
		const dir = tmp({ '0001_baseline.sql': 'CREATE TABLE a (x int);' });
		await pg.exec('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
		await pg.query("INSERT INTO schema_migrations (name) VALUES ('0001_baseline.sql')");
		await expect(migrate(pg, dir, () => {})).rejects.toThrow(/0001_baseline\.sql has changed since it was applied/);
	});

	it('warns, and leaves it unknown, for any other file applied before hashes were kept', async () => {
		const pg = await db();
		const dir = tmp({ '0005_x.sql': 'CREATE TABLE x (x int);' });
		await pg.exec('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
		await pg.query("INSERT INTO schema_migrations (name) VALUES ('0005_x.sql')");
		const a = logger();
		await migrate(pg, dir, a.log);
		expect(a.lines).toEqual(['warning: 0005_x.sql was applied before hashes were kept; it cannot be checked', 'up to date']);
		expect(await history(pg)).toEqual([{ name: '0005_x.sql', sha256: null }]);
	});

	it('a failing file is rolled back and not recorded', async () => {
		const pg = await db();
		const dir = tmp({ '0001_a.sql': 'CREATE TABLE a (x int);', '0002_b.sql': 'CREATE TABLE b (x int); SELECT nope;' });
		await expect(migrate(pg, dir, () => {})).rejects.toThrow(/^0002_b\.sql: /);
		expect((await history(pg)).map((r) => r.name)).toEqual(['0001_a.sql']);
		expect((await pg.query("SELECT to_regclass('b') AS b")).rows[0].b).toBeNull();
	});
});
