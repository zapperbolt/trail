// The shape pg/migrations leaves a database in: what a fresh database gets
// (0001 then 0002), and what 0002 does to a database that already had the
// original 0001 applied and holds people's rows (the Neon project's main branch).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { closeTestDbs, migratedPglite, pgliteExec } from './pgtest';
import { pgDb } from './pg';

afterEach(closeTestDbs);

const DIR = fileURLToPath(new URL('../../../pg/migrations/', import.meta.url));

/** Every money column and the passkey counter: SQLite kept them as 64-bit integers. */
const WIDE = [
	['accounts', 'balance_minor'],
	['transactions', 'parsed_amount_minor'],
	['transactions', 'user_amount_minor'],
	['transactions', 'settled_amount_minor'],
	['budgets', 'amount_minor'],
	['splits', 'amount_minor'],
	['manual_recurring', 'amount_minor'],
	['goals', 'target_minor'],
	['goals', 'saved_minor'],
	['passkeys', 'counter']
] as const;

async function columns(pg: PGlite) {
	const r = await pg.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
		`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
		 WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`
	);
	return new Map(r.rows.map((c) => [`${c.table_name}.${c.column_name}`, c]));
}

describe('a fresh database (0001 then 0002)', () => {
	it('has money_in and is_savings as the code expects', async () => {
		const cols = await columns(await migratedPglite());
		expect(cols.get('categories.money_in')).toMatchObject({ data_type: 'text', is_nullable: 'YES', column_default: null });
		expect(cols.get('accounts.is_savings')).toMatchObject({ data_type: 'integer', is_nullable: 'NO', column_default: '0' });
	});

	it('only allows the three kinds of money in', async () => {
		const pg = await migratedPglite();
		await pg.query("INSERT INTO users (id, email, inbox) VALUES (1, 'a@x.test', 'ia@x.test')");
		await expect(pg.query("INSERT INTO categories (user_id, name, money_in) VALUES (1, 'x', 'gift')")).rejects.toThrow(/check constraint/);
		await pg.query("INSERT INTO categories (user_id, name, money_in) VALUES (1, 'y', 'offset')");
	});

	it('keeps every money column and the passkey counter 64-bit, as SQLite did', async () => {
		const cols = await columns(await migratedPglite());
		for (const [t, c] of WIDE) expect(cols.get(`${t}.${c}`)?.data_type, `${t}.${c}`).toBe('bigint');
		expect(cols.get('ledger.amount_minor')?.data_type).toBe('bigint');
		expect(cols.get('ledger_parts.amount_minor')?.data_type).toBe('bigint');
	});

	it('the ledger views still apply the reader\'s row-level security', async () => {
		const pg = await migratedPglite();
		const r = await pg.query<{ relname: string; reloptions: string[] }>(
			"SELECT relname, reloptions FROM pg_class WHERE relname IN ('ledger', 'ledger_parts') ORDER BY relname"
		);
		expect(r.rows).toEqual([
			{ relname: 'ledger', reloptions: ['security_invoker=true'] },
			{ relname: 'ledger_parts', reloptions: ['security_invoker=true'] }
		]);
	});

	it('the app role can read the views but not write through them', async () => {
		const pg = await migratedPglite();
		const r = await pg.query<{ table_name: string; privilege_type: string }>(
			`SELECT table_name, privilege_type FROM information_schema.role_table_grants
			 WHERE grantee = 'trail_app' AND table_name IN ('ledger', 'ledger_parts') ORDER BY table_name, privilege_type`
		);
		expect(r.rows).toEqual([
			{ table_name: 'ledger', privilege_type: 'SELECT' },
			{ table_name: 'ledger_parts', privilege_type: 'SELECT' }
		]);
	});

	it('a passkey counter past 2^31 is stored', async () => {
		const pg = await migratedPglite();
		const directory = pgDb(pgliteExec(pg, 'trail_app'), null);
		await directory.prepare("INSERT INTO users (id, email, inbox) VALUES (1, 'a@x.test', 'ia@x.test')").run();
		await directory.prepare("INSERT INTO passkeys (id, public_key, counter, name, user_id) VALUES ('cred', 'pk', 0, 'Phone', 1)").run();
		await directory.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(4_000_000_000, 'cred').run();
		expect(await directory.prepare("SELECT counter FROM passkeys WHERE id = 'cred'").first('counter')).toBe(4_000_000_000);
	});
});

describe('0002 on a database that already had the original 0001', () => {
	async function original() {
		const pg = await PGlite.create();
		await pg.exec(readFileSync(DIR + '0001_baseline.sql', 'utf8'));
		return pg;
	}

	it('0001 is exactly what Neon already applied: no money_in, no is_savings', async () => {
		const pg = await original();
		const cols = await columns(pg);
		expect(cols.has('categories.money_in')).toBe(false);
		expect(cols.has('accounts.is_savings')).toBe(false);
		await pg.close();
	});

	it('catches up and keeps the rows already there', async () => {
		const pg = await original();
		await pg.exec(`
			INSERT INTO users (id, email, inbox) VALUES (1, 'a@x.test', 'ia@x.test');
			INSERT INTO accounts (id, user_id, last4, institution, balance_minor) VALUES (1, 1, '1234', 'dbs', 70000);
			INSERT INTO transactions (id, user_id, source, received_at, account_id, parsed_direction, parsed_amount_minor)
				VALUES (1, 1, 'manual', '2026-12-01T00:00:00.000Z', 1, 'debit', 1234);
			INSERT INTO splits (user_id, transaction_id, amount_minor) VALUES (1, 1, 234);
			INSERT INTO passkeys (id, public_key, counter, name, user_id) VALUES ('cred', 'pk', 7, 'Phone', 1);`);
		await pg.exec(readFileSync(DIR + '0002_main_catch_up.sql', 'utf8'));

		const cols = await columns(pg);
		expect(cols.get('categories.money_in')?.data_type).toBe('text');
		expect(cols.get('accounts.is_savings')).toMatchObject({ data_type: 'integer', is_nullable: 'NO', column_default: '0' });
		for (const [t, c] of WIDE) expect(cols.get(`${t}.${c}`)?.data_type, `${t}.${c}`).toBe('bigint');

		const me = pgDb(pgliteExec(pg, 'trail_app'), 1);
		expect(await me.prepare('SELECT is_savings, balance_minor FROM accounts').first()).toEqual({ is_savings: 0, balance_minor: 70000 });
		expect((await me.prepare('SELECT amount_minor FROM ledger_parts ORDER BY amount_minor').all<{ amount_minor: number }>()).results).toEqual([
			{ amount_minor: 234 },
			{ amount_minor: 1000 }
		]);
		expect(await pgDb(pgliteExec(pg, 'trail_app'), 2).prepare('SELECT count(*) AS n FROM ledger').first('n')).toBe(0);
		expect(await pgDb(pgliteExec(pg, 'trail_app'), null).prepare('SELECT counter FROM passkeys').first('counter')).toBe(7);

		await me.prepare('SELECT seed_user()').run();
		expect(await me.prepare("SELECT kind, money_in FROM categories WHERE name = 'Paid back'").first()).toEqual({ kind: 'income', money_in: 'offset' });
		expect(await me.prepare("SELECT kind FROM categories WHERE name = 'Other'").first('kind')).toBe('both');
		await pg.close();
	});
});
