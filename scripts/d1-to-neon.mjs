// Copies every D1 database into the shared Neon database, once, at cutover.
//
//   MIGRATE_URL=postgres://owner@… node scripts/d1-to-neon.mjs [--dry-run]
//
// Run it against a database already migrated with `npm run db:migrate`, as the
// owner role (row-level security is not forced, so the owner sees every row).
// It is safe to run again: every insert ends ON CONFLICT DO NOTHING, so a second
// run only adds rows that arrived in D1 since the first. After copying it prints
// a check table (D1 vs Neon row counts per person and table, and each person's
// ledger amount sum) and exits non-zero on any mismatch. Rows the app adds after
// deploy are left out of the check (see checkAll). It refuses to start when the
// owner is not user 1, when anyone points at trail-u9 (Alfred's), or when Neon
// already has a different person under a D1 user's id or email.
//
// Logs carry table names, user ids and counts only, never row contents.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** Directory tables, read from `monion` only. login_codes are skipped: they last ten minutes. */
const DIRECTORY = ['users', 'invites', 'passkeys'];

/** Per-person tables in foreign-key order. */
export const PERSON_TABLES = [
	'raw_emails',
	'accounts',
	'categories',
	'rules',
	'transactions',
	'splits',
	'budgets',
	'dismissed_matches',
	'hidden_recurring',
	'manual_recurring',
	'goals',
	'settings'
];

/** Per-person tables whose `id` is an identity column. */
const ID_TABLES = new Set(['raw_emails', 'accounts', 'categories', 'rules', 'transactions', 'splits', 'manual_recurring', 'goals']);

/** Columns holding another row's id, which move with the offset. */
const REF_COLUMNS = {
	accounts: ['linked_to'],
	rules: ['category_id'],
	transactions: ['raw_email_id', 'account_id', 'parsed_category_id', 'user_category_id', 'rule_id', 'possible_dup_of', 'refund_of_id', 'transfer_group_id'],
	splits: ['transaction_id', 'category_id'],
	budgets: ['category_id'],
	dismissed_matches: ['a_id', 'b_id']
};

/** References to a row of the same table: inserted NULL, then set in a second pass. */
const SELF_REFS = { accounts: ['linked_to'], transactions: ['possible_dup_of', 'refund_of_id'] };

/** Settings whose value is an id. */
const ID_SETTINGS = new Set(['paid_back_category', 'builtin_cursor']);

/** Each person's copied ids live in [offset, offset + RANGE). */
const RANGE = 1_000_000_000;
export const offsetFor = (userId) => (Number(userId) - 1) * RANGE;

/**
 * After a copy, per-person sequences start here, above every person's offset
 * range (room for 100 people), so rows the app makes after deploy never take an
 * id a late D1 row will need, and the check can tell the two apart.
 */
export const SEQUENCE_FLOOR = 100_000_000_000;
export const dbNameForSlot = (slot) => (Number(slot) === 0 ? 'monion' : `trail-u${slot}`);

/** One D1 row as it goes into Neon: `user_id` added and every id moved by the person's offset. */
export function remapRow(table, row, userId) {
	if (table === 'users') {
		const { db_slot, ...rest } = row;
		return { ...rest, raw_prefix: Number(db_slot) === 0 ? '' : null };
	}
	if (DIRECTORY.includes(table) || table === 'login_codes') return { ...row };

	const off = offsetFor(userId);
	// Past these, one person's ids would run into the next person's, or into ids made after the copy.
	if (!(Number(userId) >= 1) || off + RANGE > SEQUENCE_FLOOR) throw new Error(`user ${userId} does not fit: ids are laid out for users 1 to ${SEQUENCE_FLOOR / RANGE}`);
	const move = (v) => {
		if (v === null || v === undefined) return v;
		if (!(Number(v) >= 0 && Number(v) < RANGE)) throw new Error(`an id in ${table} does not fit in one person's range of ${RANGE}`);
		return Number(v) + off;
	};
	const out = { ...row, user_id: Number(userId) };
	if (ID_TABLES.has(table) && 'id' in out) out.id = move(out.id);
	for (const c of REF_COLUMNS[table] ?? []) if (c in out) out[c] = move(out[c]);
	if (table === 'settings' && ID_SETTINGS.has(out.key) && /^\s*\d+\s*$/.test(String(out.value ?? ''))) out.value = String(move(out.value));
	return out;
}

const ident = (name) => {
	if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected identifier ${JSON.stringify(name)}`);
	return `"${name}"`;
};

/** Neon's columns per table, so a D1 column Neon lacks stops the copy instead of being dropped. */
async function neonColumns(client) {
	const { rows } = await client.query(
		`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`
	);
	const out = new Map();
	for (const r of rows) {
		if (!out.has(r.table_name)) out.set(r.table_name, new Set());
		out.get(r.table_name).add(r.column_name);
	}
	return out;
}

/** Multi-row INSERT … ON CONFLICT DO NOTHING. Returns how many rows were new. */
async function insertRows(client, table, rows, columns) {
	if (rows.length === 0) return 0;
	const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
	const known = columns.get(table) ?? new Set();
	for (const c of cols) if (!known.has(c)) throw new Error(`Neon has no column ${table}.${c}`);
	const per = Math.max(1, Math.min(500, Math.floor(30000 / cols.length)));
	let inserted = 0;
	for (let i = 0; i < rows.length; i += per) {
		const chunk = rows.slice(i, i + per);
		const params = [];
		const tuples = chunk.map((r) => `(${cols.map((c) => (params.push(r[c] ?? null), `$${params.length}`)).join(', ')})`);
		const res = await client.query(
			`INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING RETURNING 1`,
			params
		);
		inserted += res.rows.length;
	}
	return inserted;
}

/**
 * Second pass for self-references, over every row so a reference cleared in D1
 * is cleared in Neon too. Only rows whose value differs are touched, so a re-run updates nothing.
 */
async function setSelfRefs(client, table, cols, rows, userId) {
	const todo = rows;
	let updated = 0;
	for (let i = 0; i < todo.length; i += 500) {
		const chunk = todo.slice(i, i + 500);
		const params = [userId];
		const tuples = chunk.map((r) => `(${[r.id, ...cols.map((c) => r[c] ?? null)].map((v) => (params.push(v), `$${params.length}::bigint`)).join(', ')})`);
		const res = await client.query(
			`UPDATE ${ident(table)} AS t SET ${cols.map((c) => `${ident(c)} = v.${ident(c)}`).join(', ')}
			 FROM (VALUES ${tuples.join(', ')}) AS v(id, ${cols.map(ident).join(', ')})
			 WHERE t.user_id = $1 AND t.id = v.id AND (${cols.map((c) => `t.${ident(c)} IS DISTINCT FROM v.${ident(c)}`).join(' OR ')})
			 RETURNING 1`,
			params
		);
		updated += res.rows.length;
	}
	return updated;
}

async function inTransaction(client, fn) {
	await client.query('BEGIN');
	try {
		const out = await fn();
		await client.query('COMMIT');
		return out;
	} catch (e) {
		await client.query('ROLLBACK').catch(() => {});
		throw e;
	}
}

const byId = (a, b) => Number(a.id) - Number(b.id);

/**
 * Stops before writing anything when Neon already has a different person under a
 * D1 user's id or email: someone signed up on both sides during the switchover
 * (see "pause sign-ups" in docs/neon-cutover.md). Copying on would file one
 * person's rows under the other. Names ids only, never addresses.
 */
async function refuseOtherPeople(client, users) {
	const { rows } = await client.query('SELECT id::text AS id, lower(email) AS email FROM users');
	const emailOf = new Map(rows.map((r) => [Number(r.id), r.email]));
	const idOf = new Map(rows.map((r) => [r.email, Number(r.id)]));
	for (const u of users) {
		const id = Number(u.id);
		const email = String(u.email).toLowerCase();
		const there = emailOf.get(id);
		const other = idOf.get(email);
		if ((there !== undefined && there !== email) || (other !== undefined && other !== id))
			throw new Error(`D1 user ${id} is a different person in Neon (user ${other ?? id}): refusing to copy; sign-ups must be paused during the switchover`);
	}
}

/**
 * Copies the directory from `monion`, then each person's database, then moves
 * the identity sequences to SEQUENCE_FLOOR (users: past the highest id). `readTable(dbName, table)` returns
 * every row of a D1 table; `client.query(text, params)` runs SQL on Neon as the owner.
 * With `dryRun`, only reads and logs counts; `client` is not used.
 */
export async function copyAll({ readTable, client, log = console.log, dryRun = false }) {
	const users = (await readTable('monion', 'users')).sort(byId);
	const owner = users.find((u) => Number(u.db_slot) === 0);
	// The owner keeps their ids (offset 0) only if they are user 1.
	if (!owner) log('warning: no slot 0 owner in monion.users; every person is copied with an offset');
	if (owner && Number(owner.id) !== 1) throw new Error(`the slot 0 user has id ${owner.id}, not 1: the owner must be user 1 to keep their ids`);
	// trail-u9 was freed on 2026-11-30 and now belongs to Alfred, not Trail.
	const foreign = users.find((u) => dbNameForSlot(u.db_slot) === 'trail-u9');
	if (foreign) throw new Error(`user ${foreign.id} points at trail-u9, which belongs to Alfred: refusing to copy`);
	const directory = {};
	for (const t of DIRECTORY) directory[t] = (await readTable('monion', t)).map((r) => remapRow(t, r, r.user_id ?? r.id));

	let inserted = 0;
	let updated = 0;
	const columns = dryRun ? null : await neonColumns(client);
	if (!dryRun) await refuseOtherPeople(client, users);

	if (dryRun) for (const t of DIRECTORY) log(`directory ${t}: ${directory[t].length} rows`);
	else
		await inTransaction(client, async () => {
			for (const t of DIRECTORY) {
				const n = await insertRows(client, t, directory[t], columns);
				inserted += n;
				log(`directory ${t}: ${directory[t].length} read, ${n} inserted`);
			}
		});

	for (const u of users) {
		const userId = Number(u.id);
		const dbName = dbNameForSlot(u.db_slot);
		// Read everything first so the Neon transaction stays short.
		const data = {};
		for (const t of PERSON_TABLES) data[t] = (await readTable(dbName, t)).map((r) => remapRow(t, r, userId));

		if (dryRun) {
			for (const t of PERSON_TABLES) log(`user ${userId} (${dbName}) ${t}: ${data[t].length} rows`);
			continue;
		}

		await inTransaction(client, async () => {
			for (const t of PERSON_TABLES) {
				const self = SELF_REFS[t] ?? [];
				const rows = self.length ? data[t].map((r) => ({ ...r, ...Object.fromEntries(self.map((c) => [c, null])) })) : data[t];
				const n = await insertRows(client, t, rows, columns);
				inserted += n;
				let m = 0;
				if (self.length) m = await setSelfRefs(client, t, self, data[t], userId);
				updated += m;
				log(`user ${userId} (${dbName}) ${t}: ${data[t].length} read, ${n} inserted${self.length ? `, ${m} self-references set` : ''}`);
			}
		});
	}

	if (!dryRun) {
		// Never lowered: a re-run after deploy keeps whatever the app has used since.
		// users keeps small ids, as a person's id sets their offset.
		for (const t of ['users', ...ID_TABLES]) {
			await client.query(
				`SELECT setval(s, GREATEST((SELECT COALESCE(max(id), 1) FROM ${ident(t)}), $2::bigint,
				   COALESCE((SELECT last_value FROM pg_sequences WHERE format('%I.%I', schemaname, sequencename) = s), 1)))
				 FROM (SELECT pg_get_serial_sequence($1, 'id') AS s) x`,
				[t, t === 'users' ? 1 : SEQUENCE_FLOOR]
			);
		}
		log(`done: ${inserted} rows inserted, ${updated} self-references set, sequences moved to ${SEQUENCE_FLOOR} or past the highest ids`);
	}
	return { inserted, updated };
}

/**
 * Compares D1 with Neon: row counts per person and table (and for the
 * directory), and each person's sum of ledger amount_minor. The D1 side is
 * asked afresh with `queryD1(dbName, sql)` (count and sum queries), never taken
 * from the rows that were copied, so a short or cut read shows up here.
 *
 * After deploy the app writes to Neon too. Tables with ids count (and sum) only
 * the person's copied range, so rows made since are left out. Tables without
 * ids can't tell the two apart: more rows in Neon is expected after deploy and
 * only warns; fewer still fails.
 * Logs a table and returns `{ ok, rows }`; `ok` is false on any mismatch.
 */
export async function checkAll({ queryD1, client, log = console.log }) {
	const rows = [];
	const add = (user, table, d1, neon, { mayGrow = false } = {}) => {
		const same = String(d1) === String(neon);
		const warn = !same && mayGrow && BigInt(neon) > BigInt(d1);
		rows.push({ user, table, d1: String(d1), neon: String(neon), ok: same || warn, warn });
	};
	const one = async (sql, params) => (await client.query(sql, params)).rows[0].n;
	const d1Count = async (dbName, t) => Number((await queryD1(dbName, `SELECT count(*) AS n FROM ${ident(t)}`))[0].n);

	// Sign-ups and new passkeys after deploy add directory rows too.
	for (const t of DIRECTORY) add('-', t, await d1Count('monion', t), await one(`SELECT count(*)::int AS n FROM ${ident(t)}`), { mayGrow: true });

	const users = (await queryD1('monion', 'SELECT id, db_slot FROM users')).sort(byId);
	for (const u of users) {
		const userId = Number(u.id);
		const dbName = dbNameForSlot(u.db_slot);
		const off = offsetFor(userId);
		const range = [userId, off, off + RANGE];
		for (const t of PERSON_TABLES) {
			const d1 = await d1Count(dbName, t);
			if (ID_TABLES.has(t)) add(userId, t, d1, await one(`SELECT count(*)::int AS n FROM ${ident(t)} WHERE user_id = $1 AND id >= $2 AND id < $3`, range));
			else add(userId, t, d1, await one(`SELECT count(*)::int AS n FROM ${ident(t)} WHERE user_id = $1`, [userId]), { mayGrow: true });
		}
		const d1Sum = BigInt((await queryD1(dbName, 'SELECT COALESCE(sum(amount_minor), 0) AS s FROM ledger'))[0].s ?? 0);
		const neonSum = await one(
			`SELECT COALESCE(sum(l.amount_minor), 0)::text AS n FROM ledger l JOIN transactions t ON t.id = l.id
			 WHERE t.user_id = $1 AND t.id >= $2 AND t.id < $3`,
			range
		);
		add(userId, 'ledger amount', d1Sum, neonSum);
	}

	const ok = rows.every((r) => r.ok);
	const w = [6, 20, 16, 16];
	const line = (cells) => cells.map((c, i) => String(c).padEnd(w[i])).join(' ');
	log(line(['user', 'table', 'd1', 'neon']) + ' result');
	for (const r of rows) log(line([r.user, r.table, r.d1, r.neon]) + (r.warn ? ' warn (more in Neon: rows added since deploy)' : r.ok ? ' ok' : ' MISMATCH'));
	const warned = rows.filter((r) => r.warn).length;
	log(ok ? `check: everything matches${warned ? ` (${warned} warn: more rows in Neon, expected after deploy)` : ''}` : `check: ${rows.filter((r) => !r.ok).length} MISMATCH(ES)`);
	return { ok, rows };
}

const run = promisify(execFile);

/** Production D1 access: one SQL statement on a remote D1 database through wrangler. */
export async function wranglerQuery(dbName, sql) {
	if (!/^[a-z0-9-]+$/.test(dbName)) throw new Error(`unexpected database name ${JSON.stringify(dbName)}`);
	// The project's own wrangler, run by node itself: `npx` is a .cmd on Windows, which execFile cannot start.
	const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
	const { stdout } = await run(process.execPath, [wrangler, 'd1', 'execute', dbName, '--remote', '--json', '--command', sql], {
		maxBuffer: 1024 * 1024 * 1024
	});
	try {
		return JSON.parse(stdout)[0].results;
	} catch {
		// Not the error's own message: it can quote row contents.
		throw new Error(`could not read wrangler output for ${dbName}`);
	}
}

const PAGE_KEY = '__d1_to_neon_key';

/**
 * A `readTable` that reads every row a page at a time through `query`, keyed on
 * rowid (`id` for the ledger view) rather than OFFSET, so rows added or removed
 * mid-read cannot shift a page and skip one.
 */
export function pagedReader(query, pageSize = 2000) {
	return async (dbName, table) => {
		ident(table);
		const key = table === 'ledger' ? 'id' : 'rowid';
		const out = [];
		let after = null;
		for (;;) {
			const where = after === null ? '' : `WHERE ${key} > ${Number(after)} `;
			const page = await query(dbName, `SELECT ${key} AS ${PAGE_KEY}, * FROM ${table} ${where}ORDER BY ${key} LIMIT ${pageSize}`);
			for (const r of page) {
				const { [PAGE_KEY]: k, ...row } = r;
				after = k;
				out.push(row);
			}
			if (page.length < pageSize) return out;
		}
	};
}

/** Reads each table once per run. */
function remembering(readTable) {
	const seen = new Map();
	return (dbName, table) => {
		const k = `${dbName}/${table}`;
		if (!seen.has(k)) seen.set(k, readTable(dbName, table));
		return seen.get(k).then((rows) => rows.map((r) => ({ ...r })));
	};
}

/** What to print for an error. Postgres data errors (class 22) can quote row values, so only their code is shown. */
export function describeError(e) {
	const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
	if (/^22[0-9A-Z]{3}$/.test(code)) return `Postgres data error ${code} (message withheld: it can quote row values)`;
	return e instanceof Error ? e.message : String(e);
}

async function main() {
	const dryRun = process.argv.includes('--dry-run');
	const readTable = remembering(pagedReader(wranglerQuery));
	if (dryRun) {
		await copyAll({ readTable, client: null, dryRun: true });
		return;
	}
	const url = process.env.MIGRATE_URL;
	if (!url) {
		console.error('Set MIGRATE_URL to the Neon connection string (an owner role, not trail_app).');
		process.exitCode = 1;
		return;
	}
	const { default: pg } = await import('pg');
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	try {
		await copyAll({ readTable, client });
		const { ok } = await checkAll({ queryD1: wranglerQuery, client });
		if (!ok) process.exitCode = 1;
	} finally {
		await client.end().catch(() => {});
	}
}

const direct = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (direct) {
	main().catch((e) => {
		console.error(describeError(e));
		process.exitCode = 1;
	});
}
