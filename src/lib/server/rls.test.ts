import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDbs, pgTestDb } from './pgtest';

afterEach(closeTestDbs);

let t: Awaited<ReturnType<typeof pgTestDb>>;
beforeEach(async () => {
	t = await pgTestDb();
	await t.directory.prepare("INSERT INTO users (id, email, inbox, is_admin) VALUES (1,'a@x.test','ia@x.test',1),(2,'b@x.test','ib@x.test',0)").run();
	for (const id of [1, 2]) await t.forUser(id).prepare('SELECT seed_user()').run();
});

describe('row-level security', () => {
	it('each person gets their own 16 categories', async () => {
		for (const id of [1, 2]) expect((await t.forUser(id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
	it('a person never sees another person\'s ledger rows', async () => {
		await t.forUser(1).prepare("INSERT INTO transactions (source, received_at, parsed_amount_minor, parsed_direction) VALUES ('manual','2026-12-01T00:00:00.000Z',500,'debit')").run();
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM ledger').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM ledger_parts').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(1).prepare('SELECT count(*) AS n FROM ledger').first<{ n: number }>())!.n).toBe(1);
	});
	it('the directory connection sees no per-person rows and cannot write them', async () => {
		expect((await t.directory.prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(0);
		await expect(t.directory.prepare("INSERT INTO categories (name) VALUES ('x')").run()).rejects.toThrow(/row-level security/);
	});
	it('a person cannot point at another person\'s category', async () => {
		const theirs = await t.forUser(1).prepare('SELECT id FROM categories LIMIT 1').first<{ id: number }>();
		await expect(
			t.forUser(2).prepare("INSERT INTO transactions (source, received_at, user_category_id) VALUES ('manual','2026-12-01T00:00:00.000Z',?)").bind(theirs!.id).run()
		).rejects.toThrow(/foreign key/);
	});
	it('a person cannot write a row for someone else', async () => {
		await expect(t.forUser(2).prepare("INSERT INTO goals (user_id, name, target_minor) VALUES (1,'x',100)").run()).rejects.toThrow(/row-level security/);
	});
	it('removing a person removes their rows', async () => {
		await t.directory.prepare('DELETE FROM users WHERE id = 2').run();
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(1).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
});

describe('migration history', () => {
	it('the app role cannot read or write schema_migrations', async () => {
		// pg-migrate creates this table before the first migration runs.
		const m = await pgTestDb('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
		await expect(m.directory.prepare('SELECT * FROM schema_migrations').all()).rejects.toThrow(/permission denied/);
		await expect(m.directory.prepare("INSERT INTO schema_migrations (name) VALUES ('x')").run()).rejects.toThrow(/permission denied/);
		await expect(m.forUser(1).prepare('DELETE FROM schema_migrations').run()).rejects.toThrow(/permission denied/);
	});
});
