import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { closeTestDbs, migratedPglite } from '../src/lib/server/pgtest';
import { checkAll, copyAll, describeError, pagedReader, remapRow } from './d1-to-neon.mjs';

it('the owner keeps ids; user 3 is offset by 2e9', () => {
	expect(remapRow('transactions', { id: 5, account_id: 2, refund_of_id: null }, 1)).toMatchObject({ id: 5, account_id: 2, refund_of_id: null, user_id: 1 });
	expect(remapRow('transactions', { id: 5, account_id: 2, transfer_group_id: 4 }, 3)).toMatchObject({ id: 2_000_000_005, account_id: 2_000_000_002, transfer_group_id: 2_000_000_004, user_id: 3 });
});
it('refuses an id or a person that would not fit in their range', () => {
	// An id this high would land among the next person's rows.
	expect(() => remapRow('transactions', { id: 1_000_000_000 }, 2)).toThrow(/does not fit/);
	expect(() => remapRow('transactions', { id: 5, account_id: 1_000_000_000 }, 2)).toThrow(/does not fit/);
	expect(remapRow('transactions', { id: 999_999_999 }, 2).id).toBe(1_999_999_999);
	// Person 101's range would start where ids made after the copy start.
	expect(() => remapRow('transactions', { id: 1 }, 101)).toThrow(/does not fit/);
	expect(remapRow('transactions', { id: 1 }, 100).id).toBe(99_000_000_001);
});
it('remaps the category id stored in settings', () =>
	expect(remapRow('settings', { key: 'paid_back_category', value: '14' }, 2)).toMatchObject({ value: '1000000014' }));
it('leaves other settings alone', () =>
	expect(remapRow('settings', { key: 'theme', value: '3' }, 2)).toMatchObject({ value: '3' }));
it('swaps db_slot for raw_prefix and leaves passkey ids alone', () => {
	expect(remapRow('users', { id: 1, email: 'a', db_slot: 0 }, 1)).toEqual({ id: 1, email: 'a', raw_prefix: '' });
	expect(remapRow('users', { id: 3, email: 'b', db_slot: 2 }, 3)).toEqual({ id: 3, email: 'b', raw_prefix: null });
	expect(remapRow('passkeys', { id: 'cred', user_id: 3 }, 3)).toEqual({ id: 'cred', user_id: 3 });
});

// --- Integration: real D1 schema (SQLite from migrations/) into PGlite migrated with pg/migrations.
// node:sqlite stands in for D1 here only: it is how a D1 database looks after migrations 0001–0013.

/** A D1 database as it is in production: every file in migrations/ (0001–0013) applied. */
function d1() {
	const db = new DatabaseSync(':memory:');
	for (const f of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
	return db;
}

function put(db, table, row) {
	const cols = Object.keys(row);
	db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row));
}

/** One person's money data, with the same ids in every database so only the offset keeps them apart. `k` varies the amounts. */
function seedPerson(db, k) {
	put(db, 'raw_emails', { id: 1, gmail_id: `g1-${k}`, body_sha256: 'a', received_at: '2026-11-01T00:00:00.000Z', parse_status: 'parsed' });
	put(db, 'raw_emails', { id: 2, gmail_id: `g2-${k}`, body_sha256: 'b', received_at: '2026-11-02T00:00:00.000Z', parse_status: 'parsed' });
	put(db, 'accounts', { id: 1, last4: '1111', institution: 'dbs' });
	put(db, 'accounts', { id: 2, last4: '2222', institution: 'dbs', kind: 'credit', linked_to: 1 });
	// A card linked to an account with a higher id: the self-reference points forward.
	put(db, 'accounts', { id: 3, last4: '3333', institution: 'trust', kind: 'credit' });
	put(db, 'accounts', { id: 4, last4: '4444', institution: 'trust', is_savings: 1 });
	db.exec('UPDATE accounts SET linked_to = 4 WHERE id = 3');
	put(db, 'rules', { id: 1, pattern: 'shop', action: 'category', category_id: 2 });
	const t = { received_at: '2026-11-01T00:00:00.000Z', parsed_direction: 'debit', parsed_currency: 'SGD', parsed_counterparty: 'Shop' };
	put(db, 'transactions', { ...t, id: 1, raw_email_id: 1, account_id: 1, parsed_amount_minor: 1000 * k, parsed_category_id: 2, rule_id: 1, transfer_group_id: 7 });
	put(db, 'transactions', { ...t, id: 2, raw_email_id: 2, account_id: 2, parsed_direction: 'refund', parsed_amount_minor: 300 * k, refund_of_id: 1, transfer_group_id: 7 });
	put(db, 'transactions', { ...t, id: 3, source: 'manual', parsed_amount_minor: 50, user_amount_minor: 70 * k, user_category_id: 14, possible_dup_of: 1 });
	put(db, 'transactions', { ...t, id: 4, source: 'manual', parsed_amount_minor: 5 });
	db.exec('UPDATE transactions SET possible_dup_of = 4 WHERE id = 1');
	put(db, 'splits', { id: 1, transaction_id: 1, category_id: 3, amount_minor: 200 });
	put(db, 'budgets', { category_id: 2, amount_minor: 50000 });
	put(db, 'dismissed_matches', { kind: 'transfer', a_id: 1, b_id: 2 });
	put(db, 'hidden_recurring', { key: 'gym', name: 'Gym' });
	put(db, 'manual_recurring', { id: 1, name: 'Phone', amount_minor: 2000, cadence: 'monthly', anchor_date: '2026-11-05' });
	put(db, 'goals', { id: 1, name: 'Trip', target_minor: 100000 });
	put(db, 'settings', { key: 'builtin_cursor', value: '3' });
	put(db, 'settings', { key: 'theme', value: '3' });
}

function fixtures() {
	const monion = d1();
	put(monion, 'users', { id: 1, email: 'owner@example.com', db_slot: 0, inbox: 'in1@example.com', is_admin: 1 });
	put(monion, 'users', { id: 3, email: 'friend@example.com', db_slot: 2, inbox: 'in3@example.com' });
	put(monion, 'invites', { email: 'next@example.com' });
	put(monion, 'login_codes', { email: 'next@example.com', code_hash: 'h', expires_at: 'x', window_start: 'x' });
	put(monion, 'passkeys', { id: 'pk-owner', public_key: 'k', name: 'Phone', user_id: 1 });
	put(monion, 'passkeys', { id: 'pk-friend', public_key: 'k', name: 'Phone', user_id: 3 });
	seedPerson(monion, 1);
	const u2 = d1();
	seedPerson(u2, 2);
	const dbs = { monion, 'trail-u2': u2 };
	const queryD1 = async (name, sql) => dbs[name].prepare(sql).all().map((r) => ({ ...r }));
	// Pages of 2 rows, so every table is read across page boundaries.
	const readTable = pagedReader(queryD1, 2);
	return { dbs, readTable, queryD1 };
}

/** Neon: a PGlite with pg/migrations applied, connected as the owner. */
const neon = () => migratedPglite();
afterEach(closeTestDbs);

const B = 2_000_000_000;
const FLOOR = 100_000_000_000;
const nums = (rows, col) => rows.map((r) => (r[col] === null ? null : Number(r[col])));
const quiet = () => {};

describe('copyAll', () => {
	it('copies everyone, twice, and the second run adds nothing', async () => {
		const { readTable, queryD1 } = fixtures();
		const client = await neon();

		const first = await copyAll({ readTable, client, log: quiet });
		expect(first.inserted).toBeGreaterThan(0);
		const second = await copyAll({ readTable, client, log: quiet });
		expect(second.inserted).toBe(0);
		expect(second.updated).toBe(0);

		const check = await checkAll({ queryD1, client, log: quiet });
		expect(check.rows.filter((r) => !r.ok)).toEqual([]);
		expect(check.ok).toBe(true);
		// Every per-person table and the amount sum are checked for both people.
		expect(check.rows.filter((r) => r.user === 3).map((r) => r.table)).toContain('ledger amount');

		const q = async (sql, p) => (await client.query(sql, p)).rows;

		// Directory.
		expect(await q('SELECT id::int, email, raw_prefix, is_admin FROM users ORDER BY id')).toEqual([
			{ id: 1, email: 'owner@example.com', raw_prefix: '', is_admin: 1 },
			{ id: 3, email: 'friend@example.com', raw_prefix: null, is_admin: 0 }
		]);
		expect(await q('SELECT id, user_id::int FROM passkeys ORDER BY id')).toEqual([
			{ id: 'pk-friend', user_id: 3 },
			{ id: 'pk-owner', user_id: 1 }
		]);
		expect(await q('SELECT email FROM invites')).toEqual([{ email: 'next@example.com' }]);
		expect(await q('SELECT * FROM login_codes')).toEqual([]);

		// The owner keeps their ids.
		const own = await q('SELECT * FROM transactions WHERE user_id = 1 ORDER BY id');
		expect(nums(own, 'id')).toEqual([1, 2, 3, 4]);
		expect(nums(own, 'possible_dup_of')).toEqual([4, null, 1, null]);
		expect(nums(own, 'refund_of_id')).toEqual([null, 1, null, null]);
		expect(nums(await q('SELECT linked_to FROM accounts WHERE user_id = 1 ORDER BY id'), 'linked_to')).toEqual([null, 1, 4, null]);

		// User 3: every id and every reference moves by 2e9.
		const acc = await q('SELECT id, linked_to FROM accounts WHERE user_id = 3 ORDER BY id');
		expect(nums(acc, 'id')).toEqual([B + 1, B + 2, B + 3, B + 4]);
		expect(nums(acc, 'linked_to')).toEqual([null, B + 1, B + 4, null]);
		expect(nums(await q('SELECT id FROM raw_emails WHERE user_id = 3 ORDER BY id'), 'id')).toEqual([B + 1, B + 2]);
		const cats = await q('SELECT id FROM categories WHERE user_id = 3 ORDER BY id');
		expect(cats).toHaveLength(16);
		expect(Number(cats[0].id)).toBe(B + 1);
		// What money in counts as, and savings accounts, come across as D1 has them (migrations 0011–0013).
		for (const u of [1, 3]) {
			expect(await q('SELECT name, kind, money_in FROM categories WHERE user_id = $1 ORDER BY id', [u])).toEqual(
				(await queryD1(u === 1 ? 'monion' : 'trail-u2', 'SELECT name, kind, money_in FROM categories ORDER BY id'))
			);
			expect(nums(await q('SELECT is_savings FROM accounts WHERE user_id = $1 ORDER BY id', [u]), 'is_savings')).toEqual([0, 0, 0, 1]);
		}
		expect(await q("SELECT name, kind, money_in FROM categories WHERE user_id = 3 AND name IN ('Other', 'Salary', 'Allowance', 'Paid back') ORDER BY id")).toEqual([
			{ name: 'Other', kind: 'both', money_in: null },
			{ name: 'Salary', kind: 'income', money_in: 'earned' },
			{ name: 'Allowance', kind: 'income', money_in: 'other' },
			{ name: 'Paid back', kind: 'income', money_in: 'offset' }
		]);
		expect(await q('SELECT id::text, category_id::text FROM rules WHERE user_id = 3')).toEqual([{ id: String(B + 1), category_id: String(B + 2) }]);
		const tx = await q('SELECT * FROM transactions WHERE user_id = 3 ORDER BY id');
		expect(nums(tx, 'id')).toEqual([B + 1, B + 2, B + 3, B + 4]);
		expect(nums(tx, 'raw_email_id')).toEqual([B + 1, B + 2, null, null]);
		expect(nums(tx, 'account_id')).toEqual([B + 1, B + 2, null, null]);
		expect(nums(tx, 'parsed_category_id')).toEqual([B + 2, null, null, null]);
		expect(nums(tx, 'user_category_id')).toEqual([null, null, B + 14, null]);
		expect(nums(tx, 'rule_id')).toEqual([B + 1, null, null, null]);
		expect(nums(tx, 'possible_dup_of')).toEqual([B + 4, null, B + 1, null]);
		expect(nums(tx, 'refund_of_id')).toEqual([null, B + 1, null, null]);
		expect(nums(tx, 'transfer_group_id')).toEqual([B + 7, B + 7, null, null]);
		expect(await q('SELECT id::text, transaction_id::text, category_id::text FROM splits WHERE user_id = 3')).toEqual([
			{ id: String(B + 1), transaction_id: String(B + 1), category_id: String(B + 3) }
		]);
		expect(await q('SELECT category_id::text FROM budgets WHERE user_id = 3')).toEqual([{ category_id: String(B + 2) }]);
		expect(await q('SELECT a_id::text, b_id::text FROM dismissed_matches WHERE user_id = 3')).toEqual([{ a_id: String(B + 1), b_id: String(B + 2) }]);
		expect(nums(await q('SELECT id FROM manual_recurring WHERE user_id = 3'), 'id')).toEqual([B + 1]);
		expect(nums(await q('SELECT id FROM goals WHERE user_id = 3'), 'id')).toEqual([B + 1]);
		expect(await q('SELECT key FROM hidden_recurring WHERE user_id = 3')).toEqual([{ key: 'gym' }]);
		expect(await q('SELECT key, value FROM settings WHERE user_id = 3 ORDER BY key')).toEqual([
			{ key: 'builtin_cursor', value: String(B + 3) },
			{ key: 'paid_back_category', value: String(B + 14) },
			{ key: 'theme', value: '3' }
		]);
		expect(await q('SELECT key, value FROM settings WHERE user_id = 1 ORDER BY key')).toEqual([
			{ key: 'builtin_cursor', value: '3' },
			{ key: 'paid_back_category', value: '14' },
			{ key: 'theme', value: '3' }
		]);

		// New rows start above every person's offset range; new people continue after the highest user id.
		expect(await q("INSERT INTO goals (user_id, name, target_minor) VALUES (1, 'New', 1) RETURNING id::text")).toEqual([{ id: String(FLOOR + 1) }]);
		expect(await q("INSERT INTO users (email, inbox) VALUES ('n@example.com', 'n-in@example.com') RETURNING id::int")).toEqual([{ id: 4 }]);
		expect(await q("INSERT INTO categories (user_id, name) VALUES (3, 'New') RETURNING id::text")).toEqual([{ id: String(FLOOR + 1) }]);

		// Through row-level security, user 3 sees only their own rows.
		const seen = await client.transaction(async (t) => {
			await t.query('SET LOCAL ROLE trail_app');
			await t.query("SELECT set_config('app.user_id', '3', true)");
			const ids = (await t.query('SELECT id FROM transactions ORDER BY id')).rows;
			const owners = (await t.query('SELECT DISTINCT user_id::int AS u FROM categories')).rows;
			const sum = (await t.query('SELECT sum(amount_minor)::int AS s FROM ledger')).rows[0].s;
			return { ids: nums(ids, 'id'), owners, sum };
		});
		expect(seen).toEqual({ ids: [B + 1, B + 2, B + 3, B + 4], owners: [{ u: 3 }], sum: 2000 + 600 + 140 + 5 });
	});

	it('a missing row or a changed amount fails the check', async () => {
		const { readTable, queryD1 } = fixtures();
		const client = await neon();
		await copyAll({ readTable, client, log: quiet });
		await client.query('DELETE FROM goals WHERE user_id = 3');
		await client.query('UPDATE transactions SET user_amount_minor = 999 WHERE id = 4');
		const lines = [];
		const check = await checkAll({ queryD1, client, log: (s) => lines.push(s) });
		expect(check.ok).toBe(false);
		expect(check.rows.filter((r) => !r.ok).map((r) => [r.user, r.table])).toEqual([
			[3, 'goals'],
			[1, 'ledger amount']
		].sort((a, b) => a[0] - b[0]));
		expect(lines.join('\n')).toMatch(/MISMATCH/);
	});

	it('logs counts and table names, never row contents', async () => {
		const { readTable, queryD1 } = fixtures();
		const client = await neon();
		const lines = [];
		const log = (s) => lines.push(String(s));
		await copyAll({ readTable, client, log });
		await checkAll({ queryD1, client, log });
		await copyAll({ readTable, client: null, log, dryRun: true });
		const out = lines.join('\n');
		expect(out).toMatch(/transactions/);
		expect(out).not.toMatch(/example\.com|Shop|Gym|Trip|Phone/);
	});

	it('a dry run writes nothing', async () => {
		const { readTable, queryD1 } = fixtures();
		const client = await neon();
		await copyAll({ readTable, client, log: quiet, dryRun: true });
		expect((await client.query('SELECT count(*)::int AS n FROM users')).rows).toEqual([{ n: 0 }]);
	});

	it('the check asks D1 itself, so a short read is caught', async () => {
		const { readTable, queryD1 } = fixtures();
		const client = await neon();
		// A reader that loses the last goal of user 3's database, as a cut page would.
		const short = async (name, table) => {
			const rows = await readTable(name, table);
			return name === 'trail-u2' && table === 'goals' ? rows.slice(0, -1) : rows;
		};
		await copyAll({ readTable: short, client, log: quiet });
		const check = await checkAll({ queryD1, client, log: quiet });
		expect(check.ok).toBe(false);
		expect(check.rows.filter((r) => !r.ok).map((r) => [r.user, r.table, r.d1, r.neon])).toEqual([[3, 'goals', '1', '0']]);
	});

	it('a self-reference cleared in D1 after the first run is cleared in Neon', async () => {
		const { dbs, readTable, queryD1 } = fixtures();
		const client = await neon();
		await copyAll({ readTable, client, log: quiet });
		dbs['trail-u2'].exec('UPDATE transactions SET possible_dup_of = NULL WHERE id = 3');
		dbs['trail-u2'].exec('UPDATE accounts SET linked_to = NULL WHERE id = 2');
		const second = await copyAll({ readTable, client, log: quiet });
		expect(second).toEqual({ inserted: 0, updated: 2 });
		expect((await client.query('SELECT possible_dup_of FROM transactions WHERE id = $1', [B + 3])).rows[0].possible_dup_of).toBeNull();
		expect((await client.query('SELECT linked_to FROM accounts WHERE id = $1', [B + 2])).rows[0].linked_to).toBeNull();
		expect((await checkAll({ queryD1, client, log: quiet })).ok).toBe(true);
	});

	it('a re-run after deploy keeps rows Neon made and adds late D1 rows, and the check still passes', async () => {
		const { dbs, readTable, queryD1 } = fixtures();
		const client = await neon();
		await copyAll({ readTable, client, log: quiet });
		// After deploy: the app, as trail_app, adds a goal and hides a recurring for user 3, the highest id.
		const live = await client.transaction(async (t) => {
			await t.query('SET LOCAL ROLE trail_app');
			await t.query("SELECT set_config('app.user_id', '3', true)");
			await t.query("INSERT INTO hidden_recurring (key, name) VALUES ('late', 'Late')");
			return (await t.query("INSERT INTO goals (name, target_minor) VALUES ('Live', 1) RETURNING id::text")).rows[0].id;
		});
		expect(Number(live)).toBeGreaterThanOrEqual(FLOOR);
		// Meanwhile a goal reached user 3's D1 database before the old build stopped.
		put(dbs['trail-u2'], 'goals', { id: 2, name: 'Late', target_minor: 5 });
		const second = await copyAll({ readTable, client, log: quiet });
		expect(second.inserted).toBe(1);
		expect(nums((await client.query('SELECT id FROM goals WHERE user_id = 3 ORDER BY id')).rows, 'id')).toEqual([B + 1, B + 2, Number(live)]);
		const lines = [];
		const check = await checkAll({ queryD1, client, log: (s) => lines.push(s) });
		expect(check.ok).toBe(true);
		expect(check.rows.find((r) => r.user === 3 && r.table === 'goals')).toMatchObject({ d1: '2', neon: '2', ok: true });
		expect(check.rows.find((r) => r.user === 3 && r.table === 'hidden_recurring')).toMatchObject({ d1: '1', neon: '2', ok: true, warn: true });
		expect(lines.join('\n')).toMatch(/hidden_recurring .* warn/);
		// A table without ids that has fewer rows in Neon than in D1 still fails.
		await client.query('DELETE FROM budgets WHERE user_id = 3');
		const bad = await checkAll({ queryD1, client, log: quiet });
		expect(bad.ok).toBe(false);
		expect(bad.rows.filter((r) => !r.ok).map((r) => [r.user, r.table])).toEqual([[3, 'budgets']]);
		// A third run never lowers a sequence, even when the newest row is gone.
		await client.query('DELETE FROM goals WHERE id = $1', [live]);
		await copyAll({ readTable, client, log: quiet });
		expect(Number((await client.query("INSERT INTO goals (user_id, name, target_minor) VALUES (3, 'Next', 1) RETURNING id::text")).rows[0].id)).toBe(Number(live) + 1);
	});

	it('warns when no one is in slot 0', async () => {
		const { dbs, readTable } = fixtures();
		const client = await neon();
		dbs.monion.exec('UPDATE users SET db_slot = 8 WHERE id = 1');
		const lines = [];
		await copyAll({ readTable: (n, t) => readTable(n === 'trail-u8' ? 'monion' : n, t), client, log: (s) => lines.push(s) });
		expect(lines.join('\n')).toMatch(/warning: no slot 0 owner/);
	});

	it('refuses to copy anyone whose database is trail-u9 (Alfred\'s)', async () => {
		const { dbs, readTable } = fixtures();
		const client = await neon();
		dbs.monion.exec('UPDATE users SET db_slot = 9 WHERE id = 3');
		await expect(copyAll({ readTable, client, log: quiet })).rejects.toThrow(/trail-u9, which belongs to Alfred/);
		expect((await client.query('SELECT count(*)::int AS n FROM users')).rows).toEqual([{ n: 0 }]);
	});

	it('refuses to copy, writing nothing, when Neon has someone else under a D1 id or email', async () => {
		const { readTable } = fixtures();
		// Someone signed up on the new build under id 3 while user 3 joined on D1.
		const client = await neon();
		await client.query("INSERT INTO users (id, email, inbox) VALUES (3, 'late@example.org', 'late-in@example.org')");
		const lines = [];
		const err = await copyAll({ readTable, client, log: (s) => lines.push(s) }).catch((e) => e);
		expect(err.message).toMatch(/D1 user 3 is a different person in Neon/);
		expect(err.message).not.toMatch(/example/);
		expect((await client.query('SELECT count(*)::int AS n FROM users')).rows).toEqual([{ n: 1 }]);
		// The same address under another id is refused too.
		const other = await neon();
		await other.query("INSERT INTO users (id, email, inbox) VALUES (4, 'Friend@Example.com', 'x-in@example.org')");
		await expect(copyAll({ readTable, client: other, log: quiet })).rejects.toThrow(/D1 user 3 is a different person in Neon \(user 4\)/);
		// The same person on both sides is fine: that is a re-run.
		const same = await neon();
		await copyAll({ readTable, client: same, log: quiet });
		await expect(copyAll({ readTable, client: same, log: quiet })).resolves.toMatchObject({ inserted: 0 });
	});

	it('refuses to copy when the slot 0 user is not user 1', async () => {
		const { dbs, readTable } = fixtures();
		const client = await neon();
		dbs.monion.exec('UPDATE users SET id = 5 WHERE id = 1');
		await expect(copyAll({ readTable, client, log: quiet })).rejects.toThrow(/slot 0 user has id 5/);
		expect((await client.query('SELECT count(*)::int AS n FROM users')).rows).toEqual([{ n: 0 }]);
	});
});

describe('pagedReader', () => {
	it('reads every row across page boundaries by key, views included', async () => {
		const { queryD1 } = fixtures();
		const seen = [];
		const read = pagedReader(async (name, sql) => (seen.push(sql), queryD1(name, sql)), 2);
		for (const t of ['categories', 'settings', 'transactions', 'ledger']) {
			const all = await queryD1('monion', `SELECT * FROM ${t}`);
			expect(await read('monion', t)).toEqual(all);
		}
		expect(seen.some((s) => /WHERE rowid > \d+ ORDER BY rowid LIMIT 2/.test(s))).toBe(true);
		expect(seen.some((s) => /WHERE id > \d+ ORDER BY id LIMIT 2/.test(s))).toBe(true);
		expect(seen.some((s) => /OFFSET/.test(s))).toBe(false);
	});

	it('a row deleted mid-read does not make it skip another', async () => {
		const { dbs, queryD1 } = fixtures();
		let calls = 0;
		const read = pagedReader(async (name, sql) => {
			const rows = await queryD1(name, sql);
			if (++calls === 1) dbs.monion.exec('DELETE FROM categories WHERE id = 1');
			return rows;
		}, 2);
		expect((await read('monion', 'categories')).map((r) => r.id)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
	});
});

describe('describeError', () => {
	it('withholds the message of Postgres data errors, which can quote row values', () => {
		const e = Object.assign(new Error('invalid input syntax for type bigint: "secret"'), { code: '22P02' });
		expect(describeError(e)).toBe('Postgres data error 22P02 (message withheld: it can quote row values)');
		expect(describeError(e)).not.toMatch(/secret/);
	});
	it('keeps other messages', () => {
		expect(describeError(Object.assign(new Error('relation "x" does not exist'), { code: '42P01' }))).toBe('relation "x" does not exist');
		expect(describeError(new Error('plain'))).toBe('plain');
	});
});
