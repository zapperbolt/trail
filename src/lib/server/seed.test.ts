// A new person on Postgres must start with exactly what a fresh D1 database
// had after every D1 migration. If a D1 migration (or seed_user) changes and
// the other doesn't, this fails.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { closeTestDbs, pgTestDb } from './pgtest';

afterEach(closeTestDbs);

const D1_DIR = fileURLToPath(new URL('../../../migrations/', import.meta.url));

type Category = { name: string; kind: string; money_in: string | null };

function freshD1() {
	const db = new DatabaseSync(':memory:');
	db.exec('PRAGMA foreign_keys = ON');
	for (const f of readdirSync(D1_DIR).filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(D1_DIR + f, 'utf8'));
	return db;
}

describe('seed_user', () => {
	it('gives a new person the same categories, in the same order, as a fresh D1 database', async () => {
		const d1 = freshD1();
		const want = d1.prepare('SELECT name, kind, money_in FROM categories ORDER BY id').all().map((r) => ({ ...r }) as Category);
		d1.close();

		const t = await pgTestDb();
		await t.directory.prepare("INSERT INTO users (email, inbox) VALUES ('a@example.test', 'in-a@example.test')").run();
		await t.forUser(1).prepare('SELECT seed_user()').run();
		const got = (await t.forUser(1).prepare('SELECT name, kind, money_in FROM categories ORDER BY id').all<Category>()).results;

		expect(want.length).toBeGreaterThan(0);
		expect(got).toEqual(want);
	});

	it('can run twice for one person, as two first sign-ins at once would', async () => {
		const t = await pgTestDb();
		await t.directory.prepare("INSERT INTO users (email, inbox) VALUES ('a@example.test', 'in-a@example.test')").run();
		const me = t.forUser(1);
		await me.prepare('SELECT seed_user()').run();
		const before = (await me.prepare('SELECT id, name FROM categories ORDER BY id').all()).results;
		await me.prepare('SELECT seed_user()').run();
		expect((await me.prepare('SELECT id, name FROM categories ORDER BY id').all()).results).toEqual(before);
		expect((await me.prepare('SELECT count(*)::int AS n FROM settings').first<{ n: number }>())!.n).toBe(1);
	});

	it('remembers the same paid-back category as D1 does', async () => {
		const d1 = freshD1();
		const want = d1
			.prepare("SELECT c.name FROM settings s JOIN categories c ON c.id = CAST(s.value AS INTEGER) WHERE s.key = 'paid_back_category'")
			.get() as { name: string };
		const wantKeys = d1.prepare('SELECT key FROM settings ORDER BY key').all().map((r) => r.key);
		d1.close();

		const t = await pgTestDb();
		await t.directory.prepare("INSERT INTO users (email, inbox) VALUES ('a@example.test', 'in-a@example.test')").run();
		const me = t.forUser(1);
		await me.prepare('SELECT seed_user()').run();
		const got = await me
			.prepare("SELECT c.name FROM settings s JOIN categories c ON c.id = s.value::bigint WHERE s.key = 'paid_back_category'")
			.first<{ name: string }>();
		const gotKeys = (await me.prepare('SELECT key FROM settings ORDER BY key').all<{ key: string }>()).results.map((r) => r.key);

		expect(got).toEqual({ name: want.name });
		expect(gotKeys).toEqual(wantKeys);
	});
});
