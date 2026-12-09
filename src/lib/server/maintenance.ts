// Backups, raw-email purging and delete-all.
//
// Relative imports only: the scheduled handler in worker/index.ts bundles this
// file outside SvelteKit, where the $lib alias is not available.

import { isCardPayment } from './cards';
import { builtinCategory } from './merchants';

export interface MaintenanceEnv {
	DB: D1Database;
	RAW: KVNamespace;
	/** Optional R2 bucket for weekly backups. Without it, backups go to KV. */
	BACKUPS?: R2Bucket;
}

/** KV and D1 calls per request are limited, so bulk work goes in small steps. */
const STEP = 40;
const BACKUP_TABLES = ['accounts', 'categories', 'rules', 'transactions', 'splits', 'budgets', 'dismissed_matches', 'hidden_recurring', 'manual_recurring', 'goals', 'settings'] as const;
const KEEP_BACKUPS = 8;

/**
 * Everything needed to rebuild the ledger, as one JSON document. Raw email
 * bodies are left out on purpose: they are the most sensitive part and are
 * purged on a schedule anyway. Gmail's confirmation email is left out too.
 */
export async function exportAll(db: D1Database): Promise<string> {
	const results = await db.batch(BACKUP_TABLES.map((t) => db.prepare(`SELECT * FROM ${t}`)));
	const tables: Record<string, unknown[]> = {};
	BACKUP_TABLES.forEach((t, i) => (tables[t] = results[i].results));
	tables.settings = (tables.settings as { key: string }[]).filter((s) => s.key !== 'gmail_verification');
	return JSON.stringify({ app: 'trail', version: 1, exported_at: new Date().toISOString(), tables });
}

/** Deletes raw email bodies whose retention has run out. Returns how many. */
async function purgeRawBodies(env: MaintenanceEnv, now = new Date()): Promise<number> {
	const due = await env.DB.prepare(
		'SELECT id, raw_ref FROM raw_emails WHERE purge_after IS NOT NULL AND purge_after < ? AND raw_ref IS NOT NULL LIMIT ?'
	)
		.bind(now.toISOString(), STEP)
		.all<{ id: number; raw_ref: string }>();
	if (due.results.length === 0) return 0;
	for (const r of due.results) await env.RAW.delete(r.raw_ref);
	// One statement, not one per row: every database call is a subrequest, and a
	// Worker run has only 50 of them.
	await env.DB.prepare('UPDATE raw_emails SET raw_ref = NULL WHERE id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)')
		.bind(JSON.stringify(due.results.map((r) => r.id)))
		.run();
	return due.results.length;
}

/** Writes a dated backup to R2 when a bucket is bound, otherwise to KV. */
async function writeBackup(env: MaintenanceEnv, now = new Date()): Promise<string> {
	const body = await exportAll(env.DB);
	const key = `backup:${now.toISOString().slice(0, 10)}`;
	if (env.BACKUPS) {
		await env.BACKUPS.put(`${key.replace(':', '/')}.json`, body, { httpMetadata: { contentType: 'application/json' } });
		// Dated names sort oldest first. A year of Mondays fits in one page.
		const old = (await env.BACKUPS.list({ prefix: 'backup/' })).objects.map((o) => o.key).sort();
		const drop = old.slice(0, Math.max(0, old.length - KEEP_BACKUPS));
		if (drop.length) await env.BACKUPS.delete(drop);
	} else {
		await env.RAW.put(key, body);
		const old = (await env.RAW.list({ prefix: 'backup:' })).keys.map((k) => k.name).sort();
		for (const k of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) await env.RAW.delete(k);
	}
	await env.DB.prepare(
		`INSERT INTO settings (key, value) VALUES ('last_backup', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`
	)
		.bind(JSON.stringify({ at: now.toISOString(), where: env.BACKUPS ? 'r2' : 'kv', bytes: body.length }))
		.run();
	return key;
}

/**
 * Gives uncategorised spends from known shops their built-in category. Only
 * the parser-owned column is written, and only where neither a rule nor the
 * owner has set a category. A row the owner has saved is left alone: no
 * category there is their choice of "Uncategorised". Works through the table in steps, keeping
 * its place in settings, so it can be called until `done`.
 */
export async function applyBuiltinCategories(db: D1Database, limit = 300): Promise<{ filled: number; done: boolean }> {
	const cursorRow = await db.prepare(`SELECT value FROM settings WHERE key = 'builtin_cursor'`).first<{ value: string }>();
	const cursor = Number(cursorRow?.value ?? 0) || 0;
	const rows = await db
		.prepare(
			`SELECT id, COALESCE(user_counterparty, parsed_counterparty) AS name,
			        (parsed_category_id IS NULL AND user_category_id IS NULL AND confirmed_at IS NULL AND source = 'email'
			         AND COALESCE(user_direction, parsed_direction) = 'debit') AS open
			 FROM transactions WHERE id > ? ORDER BY id LIMIT ?`
		)
		.bind(cursor, limit)
		.all<{ id: number; name: string | null; open: number }>();
	if (rows.results.length === 0) return { filled: 0, done: true };

	const cats = await db.prepare('SELECT id, name FROM categories').all<{ id: number; name: string }>();
	const idOf = new Map(cats.results.map((c) => [c.name, c.id]));
	const byCategory = new Map<number, number[]>();
	for (const r of rows.results) {
		const cat = r.open ? idOf.get(builtinCategory(r.name) ?? '') : undefined;
		if (cat === undefined) continue;
		if (!byCategory.has(cat)) byCategory.set(cat, []);
		byCategory.get(cat)!.push(r.id);
	}
	const last = rows.results[rows.results.length - 1].id;
	const statements = [...byCategory].flatMap(([cat, ids]) => {
		const out = [];
		// Stay well under D1's limit on bound values per statement.
		for (let i = 0; i < ids.length; i += 50) {
			const chunk = ids.slice(i, i + 50);
			out.push(
				db
					.prepare(
						`UPDATE transactions SET parsed_category_id = ?, category_source = 'rule'
						 WHERE parsed_category_id IS NULL AND user_category_id IS NULL AND confirmed_at IS NULL AND id IN (${chunk.map(() => '?').join(',')})`
					)
					.bind(cat, ...chunk)
			);
		}
		return out;
	});
	statements.push(
		db
			.prepare(`INSERT INTO settings (key, value) VALUES ('builtin_cursor', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`)
			.bind(String(last))
	);
	await db.batch(statements);
	const filled = [...byCategory.values()].reduce((n, ids) => n + ids.length, 0);
	return { filled, done: rows.results.length < limit };
}

/**
 * Turns credit card bill payments that came in before Trail knew about them
 * into transfers. Parser-owned column only, and never a row the owner has
 * confirmed or corrected.
 */
export async function markCardPayments(db: D1Database): Promise<number> {
	const rows = await db
		.prepare(
			`SELECT id, parsed_counterparty AS name FROM transactions
			 WHERE parsed_direction = 'debit' AND user_direction IS NULL AND confirmed_at IS NULL AND rule_id IS NULL
			   AND (lower(parsed_counterparty) LIKE '%card%' OR lower(parsed_counterparty) LIKE 'dbsc%' OR lower(parsed_counterparty) LIKE 'cc %')
			 LIMIT 500`
		)
		.all<{ id: number; name: string | null }>();
	const ids = rows.results.filter((r) => isCardPayment(r.name)).map((r) => r.id);
	if (ids.length === 0) return 0;
	await db
		.prepare(
			`UPDATE transactions SET parsed_direction = 'transfer', parsed_category_id = NULL, category_source = NULL
			 WHERE parsed_direction = 'debit' AND user_direction IS NULL AND confirmed_at IS NULL
			   AND id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)`
		)
		.bind(JSON.stringify(ids))
		.run();
	return ids.length;
}

/** Once a day per person: purge due bodies; on Mondays also take the weekly backup. */
export async function runScheduled(env: MaintenanceEnv, now = new Date()): Promise<void> {
	const purged = await purgeRawBodies(env, now);
	console.log('[cron] purged raw bodies', { purged });
	const { filled } = await applyBuiltinCategories(env.DB);
	console.log('[cron] built-in categories', { filled });
	const cardPayments = await markCardPayments(env.DB);
	console.log('[cron] card bill payments', { cardPayments });
	// Monday in Singapore. Each person's turn is at a different time of day.
	if (new Date(now.getTime() + 8 * 3_600_000).getUTCDay() === 1) {
		await writeBackup(env, now);
		console.log('[cron] backup written');
	}
}

/**
 * One step of delete-all. Removes stored email bodies and backups (KV and R2) a
 * few at a time; once none are left, clears the database (categories, colours
 * and appearance are kept). Call until `done`.
 */
export async function wipeStep(env: MaintenanceEnv): Promise<{ done: boolean }> {
	for (const prefix of ['raw:', 'backup:', 'import:']) {
		const page = await env.RAW.list({ prefix, limit: STEP });
		for (const k of page.keys) await env.RAW.delete(k.name);
		if (page.keys.length > 0) return { done: false };
	}
	if (env.BACKUPS) {
		const page = await env.BACKUPS.list({ prefix: 'backup/', limit: STEP });
		if (page.objects.length > 0) {
			await env.BACKUPS.delete(page.objects.map((o) => o.key));
			return { done: false };
		}
	}
	await env.DB.batch([
		env.DB.prepare('DELETE FROM splits'),
		env.DB.prepare('DELETE FROM dismissed_matches'),
		env.DB.prepare('DELETE FROM hidden_recurring'),
		env.DB.prepare('DELETE FROM manual_recurring'),
		env.DB.prepare('DELETE FROM goals'),
		env.DB.prepare('DELETE FROM budgets'),
		env.DB.prepare('UPDATE transactions SET possible_dup_of = NULL, refund_of_id = NULL, rule_id = NULL'),
		env.DB.prepare('DELETE FROM transactions'),
		env.DB.prepare('DELETE FROM raw_emails'),
		env.DB.prepare('DELETE FROM rules'),
		env.DB.prepare('DELETE FROM accounts'),
		env.DB.prepare(`DELETE FROM settings WHERE key NOT IN ('theme', 'mode', 'hide_amounts', 'palettes', 'digest', 'pay_day')`)
	]);
	return { done: true };
}

/** Name, kind, and what money in under it counts as (see migration 0011). */
const START_CATEGORIES: [string, string, string | null][] = [
	['Food & drink', 'spend', null], ['Groceries', 'spend', null], ['Transport', 'spend', null], ['Shopping', 'spend', null],
	['Bills & utilities', 'spend', null], ['Entertainment', 'spend', null], ['Health', 'spend', null], ['Other', 'both', null],
	['Salary', 'income', 'earned'], ['Transfers in', 'income', 'other'], ['Refunds', 'both', null], ['Other income', 'income', 'earned'],
	['Allowance', 'income', 'other'], ['Paid back', 'income', 'offset'], ['Cashback', 'income', 'offset'], ['Cash', 'spend', null]
];

/**
 * One step of removing a person for good: their stored emails and files, then
 * every row, leaving the database as new for whoever is given it next. Call
 * until `done`. `env` must be that person's own view (never the directory).
 */
export async function eraseStep(env: MaintenanceEnv): Promise<{ done: boolean }> {
	const page = await env.RAW.list({ limit: STEP });
	for (const k of page.keys) await env.RAW.delete(k.name);
	if (page.keys.length > 0) return { done: false };
	if (!(await wipeStep(env)).done) return { done: false };
	await env.DB.batch([
		env.DB.prepare('DELETE FROM settings'),
		env.DB.prepare('DELETE FROM categories'),
		...START_CATEGORIES.map(([name, kind, moneyIn]) =>
			env.DB.prepare('INSERT INTO categories (name, kind, money_in) VALUES (?, ?, ?)').bind(name, kind, moneyIn)
		)
	]);
	return { done: true };
}
