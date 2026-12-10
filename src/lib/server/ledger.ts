import { monthDays, monthOf } from '../payday';
import { payRule } from './period';

// Read/write helpers for the screens. All reads go through the `ledger` view,
// so the owner's corrections always win over the parser.

export type Direction = 'debit' | 'credit' | 'transfer' | 'refund';

export interface LedgerRow {
	id: number;
	source: 'email' | 'manual';
	direction: Direction | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	occurred_at: string;
	category_id: number | null;
	category_name: string | null;
	note: string | null;
	ignored: number;
	needs_review: number;
	review_reasons: string | null;
	possible_dup_of: number | null;
	excerpt: string | null;
	parse_path: string | null;
	confirmed_at: string | null;
	account_id: number | null;
	transfer_group_id: number | null;
	refund_of_id: number | null;
	account_label: string | null;
	/** The account this sits in: the row's own account, or the account its card belongs to. */
	root_account_id: number | null;
	/** Which way the money moved on its account; null when a transfer does not say. */
	flow: 'out' | 'in' | null;
}

export type MoneyIn = 'earned' | 'other' | 'offset';

export interface Category {
	id: number;
	name: string;
	kind: 'spend' | 'income' | 'both';
	/** For money in: earned income, other money in (allowance, gifts), or money that lowers spending. */
	money_in: MoneyIn | null;
}

const SELECT_LEDGER = `
	SELECT l.*, c.name AS category_name, a.id AS root_account_id, (SELECT tf.flow FROM transactions tf WHERE tf.id = l.id) AS flow,
	       CASE WHEN a.id IS NULL THEN NULL ELSE COALESCE(a.nickname, upper(a.institution) || ' •' || a.last4) END AS account_label
	FROM ledger l
	LEFT JOIN categories c ON c.id = l.category_id
	LEFT JOIN accounts a0 ON a0.id = l.account_id
	LEFT JOIN accounts a ON a.id = COALESCE(a0.linked_to, a0.id)`;

/**
 * Bounds in UTC of the month "YYYY-MM", Singapore time. A month runs from the
 * person's pay day to the next one (see ../payday.ts), so with pay on the
 * 25th, "2026-11" is 25 November up to 25 December.
 */
export function monthRange(month: string): { start: string; end: string } {
	const { first, last } = monthDays(month, payRule());
	const sgtMidnight = (day: string) => Date.parse(`${day}T00:00:00Z`) - 8 * 3_600_000;
	return { start: new Date(sgtMidnight(first)).toISOString(), end: new Date(sgtMidnight(last) + 86_400_000).toISOString() };
}

/** The month `now` falls in: before this month's pay day, that is still last month's. */
export function currentMonth(now = new Date()): string {
	return monthOf(new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10), payRule());
}

export function shiftMonth(month: string, delta: number): string {
	const [y, m] = month.split('-').map(Number);
	const d = new Date(Date.UTC(y, m - 1 + delta, 1));
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface MonthSummary {
	currency: string;
	/** Earned income only: money in filed under an "earned" category. */
	income: number;
	/** Every other money in: allowance, gifts, transfers in, and anything not sorted yet. */
	otherIn: number;
	spend: number;
	refunds: number;
}

/** True for a row whose category counts as earned income. Reads the row's `category_id`. */
const EARNED = `COALESCE((SELECT money_in FROM categories WHERE id = category_id) = 'earned', false)`;

/**
 * Income / spend per currency (no FX in v1). Transfers and ignored rows
 * are excluded. Refunds, paid back and cashback reduce spend rather than
 * counting as money in. Income is only what is earned; the rest of the
 * money coming in is `otherIn`.
 */
export async function monthSummary(db: D1Database, month: string): Promise<MonthSummary[]> {
	const { start, end } = monthRange(month);
	const rows = await db
		.prepare(
			`SELECT currency,
			        SUM(CASE WHEN direction = 'credit' AND ${EARNED} THEN amount_minor ELSE 0 END) AS income,
			        SUM(CASE WHEN direction = 'credit' AND NOT ${EARNED} THEN amount_minor ELSE 0 END) AS other_in,
			        SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END)  AS spend,
			        SUM(CASE WHEN direction = 'refund' THEN amount_minor ELSE 0 END) AS refunds
			 FROM ledger
			 WHERE ignored = 0 AND amount_minor IS NOT NULL AND currency IS NOT NULL
			   AND NOT (possible_dup_of IS NOT NULL AND confirmed_at IS NULL)
			   AND occurred_at >= ? AND occurred_at < ?
			 GROUP BY currency ORDER BY currency = 'SGD' DESC, currency`
		)
		.bind(start, end)
		.all<{ currency: string; income: number; other_in: number; spend: number; refunds: number }>();
	return rows.results.map((r) => ({ currency: r.currency, income: r.income, otherIn: r.other_in, spend: Math.max(0, r.spend - r.refunds), refunds: r.refunds }));
}

/** Rows that count toward totals: not ignored, and not an unconfirmed duplicate. */
const COUNTED = `ignored = 0 AND amount_minor IS NOT NULL AND NOT (possible_dup_of IS NOT NULL AND confirmed_at IS NULL)`;
const COUNTED_L = `l.ignored = 0 AND l.amount_minor IS NOT NULL AND NOT (l.possible_dup_of IS NOT NULL AND l.confirmed_at IS NULL)`;

/**
 * Spend per category between two instants. Reads `ledger_parts`, so a split
 * counts in its own category. Refunds reduce the category they belong to.
 */
export async function categoryTotals(db: D1Database, start: string, end: string) {
	const rows = await db
		.prepare(
			`SELECT p.category_id AS id, COALESCE(c.name, 'Uncategorised') AS name, p.currency,
			        SUM(CASE WHEN p.direction = 'debit' THEN p.amount_minor ELSE -p.amount_minor END) AS total
			 FROM ledger_parts p LEFT JOIN categories c ON c.id = p.category_id
			 WHERE p.ignored = 0 AND p.direction IN ('debit','refund') AND p.amount_minor IS NOT NULL
			   AND NOT (p.possible_dup_of IS NOT NULL AND p.confirmed_at IS NULL)
			   AND p.occurred_at >= ? AND p.occurred_at < ?
			 GROUP BY p.category_id, c.name, p.currency
			 HAVING SUM(CASE WHEN p.direction = 'debit' THEN p.amount_minor ELSE -p.amount_minor END) > 0
			 ORDER BY total DESC`
		)
		.bind(start, end)
		.all<{ id: number | null; name: string; currency: string; total: number }>();
	return rows.results;
}

export async function categoryBreakdown(db: D1Database, month: string) {
	const { start, end } = monthRange(month);
	return (await categoryTotals(db, start, end)).slice(0, 12);
}

/** Money in for a month, split by category. Uncategorised comes back with a null id. */
export async function incomeByCategory(db: D1Database, month: string) {
	const { start, end } = monthRange(month);
	const rows = await db
		.prepare(
			`SELECT l.category_id AS id, COALESCE(c.name, 'Uncategorised') AS name, l.currency, SUM(l.amount_minor) AS total, COUNT(*) AS n
			 FROM ledger l LEFT JOIN categories c ON c.id = l.category_id
			 WHERE ${COUNTED_L} AND l.direction = 'credit' AND l.currency IS NOT NULL AND l.occurred_at >= ? AND l.occurred_at < ?
			 GROUP BY l.category_id, c.name, l.currency ORDER BY total DESC`
		)
		.bind(start, end)
		.all<{ id: number | null; name: string; currency: string; total: number; n: number }>();
	return rows.results;
}

export async function listMonth(db: D1Database, month: string): Promise<LedgerRow[]> {
	const { start, end } = monthRange(month);
	const rows = await db
		.prepare(`${SELECT_LEDGER} WHERE l.occurred_at >= ? AND l.occurred_at < ? ORDER BY l.occurred_at DESC, l.id DESC`)
		.bind(start, end)
		.all<LedgerRow>();
	return rows.results;
}

export async function listReview(db: D1Database): Promise<LedgerRow[]> {
	const rows = await db
		.prepare(`${SELECT_LEDGER} WHERE l.needs_review = 1 AND l.confirmed_at IS NULL ORDER BY l.occurred_at DESC LIMIT 200`)
		.all<LedgerRow>();
	return rows.results;
}

export async function reviewCount(db: D1Database): Promise<number> {
	const r = await db
		.prepare('SELECT COUNT(*) AS n FROM transactions WHERE needs_review = 1 AND confirmed_at IS NULL')
		.first<{ n: number }>();
	return r?.n ?? 0;
}

export async function getRow(db: D1Database, id: number): Promise<LedgerRow | null> {
	return db.prepare(`${SELECT_LEDGER} WHERE l.id = ?`).bind(id).first<LedgerRow>();
}

export async function listCategories(db: D1Database): Promise<Category[]> {
	return (await db.prepare(`SELECT id, name, kind, money_in FROM categories ORDER BY name = 'Other', name COLLATE "C"`).all<Category>()).results;
}

/** Days since the last stored alert per sender domain (staleness warning, D4f). */
export async function lastAlertAge(db: D1Database) {
	const rows = await db
		.prepare(
			`SELECT CASE WHEN from_address ILIKE '%dbs%' OR from_address ILIKE '%posb%' THEN 'DBS'
			             WHEN from_address ILIKE '%trust%' THEN 'Trust' ELSE 'Other' END AS bank,
			        MAX(received_at) AS last
			 FROM raw_emails GROUP BY bank ORDER BY bank`
		)
		.all<{ bank: string; last: string }>();
	return rows.results.map((r) => ({ bank: r.bank, days: Math.floor((Date.now() - Date.parse(r.last)) / 86_400_000) }));
}

export interface Correction {
	direction: Direction;
	amount_minor: number;
	currency: string;
	counterparty: string | null;
	occurred_at: string;
	category_id: number | null;
	note: string | null;
	ignored: boolean;
	/** Left out when the form has no account picker: the account is then kept as it is. */
	account_id?: number | null;
}

/** Writes the owner's values into user_* columns and confirms the row. */
export async function saveCorrection(db: D1Database, id: number, c: Correction) {
	// One batch, so one transaction: a save cut off halfway must not leave splits bigger than the new amount.
	const steps = [
		db.prepare(
			`UPDATE transactions SET
			   user_direction = ?, user_amount_minor = ?, user_currency = ?, user_counterparty = ?,
			   user_occurred_at = ?, user_category_id = ?, note = ?, ignored = ?,
			   category_source = CASE WHEN ?::bigint IS NOT NULL THEN 'user' ELSE category_source END,
			   -- Choosing "Uncategorised" must stick, so the parser's guess goes too.
			   parsed_category_id = CASE WHEN ?::bigint IS NULL THEN NULL ELSE parsed_category_id END,
			   needs_review = 0, confirmed_at = ?,
			   -- The owner chose this direction; if it becomes a refund again, netPaidBack marks it anew.
			   auto_refund = false,
			   -- A corrected direction says which way the money went; a transfer does not, so what is known is kept.
			   flow = COALESCE(?, flow)
			 WHERE id = ?`
		)
		.bind(
			c.direction, c.amount_minor, c.currency, c.counterparty, c.occurred_at, c.category_id, c.note,
			c.ignored ? 1 : 0, c.category_id, c.category_id, new Date().toISOString(), flowOf(c.direction), id
		)
	];
	if (c.account_id !== undefined) {
		// Skipped when it would clash: the same bank reference can only sit on an account once.
		// Only when the account really changed: a card payment stays on its card otherwise.
		steps.push(
			db.prepare(
				`UPDATE transactions SET account_id = ?1::bigint WHERE id = ?2
				   AND COALESCE((SELECT COALESCE(a.linked_to, a.id) FROM accounts a WHERE a.id = transactions.account_id), -1) IS DISTINCT FROM COALESCE(?1::bigint, -1)
				   AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.account_id = ?1::bigint AND o.bank_ref = transactions.bank_ref AND o.id <> transactions.id)`
			)
			.bind(c.account_id, id)
		);
	}
	// Splits must stay below the amount; if an edit breaks that, drop them.
	steps.push(
		db.prepare(
			`DELETE FROM splits WHERE transaction_id = ?1
			   AND (SELECT COALESCE(SUM(amount_minor), 0) FROM splits WHERE transaction_id = ?1) >= ?2`
		)
		.bind(id, c.amount_minor)
	);
	// Raw body can now be purged on schedule (kept 90 days).
	steps.push(
		db.prepare(
			`UPDATE raw_emails SET purge_after = ?
			 WHERE id = (SELECT raw_email_id FROM transactions WHERE id = ?)`
		)
		.bind(new Date(Date.now() + 90 * 86_400_000).toISOString(), id)
	);
	await db.batch(steps);
	if (c.direction === 'credit' && c.category_id !== null) await netPaidBack(db);
}

/** True where the row's direction suits the category's kind (spending on money out, income on money in). */
const FITS_KIND = `(SELECT CASE c.kind WHEN 'both' THEN true WHEN 'income' THEN COALESCE(user_direction, parsed_direction) = 'credit'
                          ELSE COALESCE(user_direction, parsed_direction) IN ('debit','refund') END FROM categories c WHERE c.id = ?)`;

/** Categories whose money in lowers spending: paid back, cashback, and any the owner marks the same way. */
const OFFSET = `(SELECT id FROM categories WHERE money_in = 'offset')`;

/**
 * Money filed as "Paid back" (a friend returning their share) or "Cashback"
 * lowers spending like a refund instead of counting as money in. Run after
 * anything that can put such a category on money coming in.
 */
export async function netPaidBack(db: D1Database) {
	await db.batch([
		db.prepare(
			`UPDATE transactions SET parsed_direction = 'refund'
			 WHERE parsed_direction = 'credit' AND user_direction IS NULL AND COALESCE(user_category_id, parsed_category_id) IN ${OFFSET}`
		),
		// Marked as Trail's doing, so a category change can undo it (and never a refund chosen by hand).
		db.prepare(`UPDATE transactions SET user_direction = 'refund', auto_refund = true WHERE user_direction = 'credit' AND COALESCE(user_category_id, parsed_category_id) IN ${OFFSET}`)
	]);
}

/** Says a payment received was for a spend: it takes that spend's category and lowers it. */
export async function paidBackFor(db: D1Database, spendId: number, moneyInId: number) {
	await db
		.prepare(
			`UPDATE transactions SET user_direction = 'refund', refund_of_id = ?1,
			   user_category_id = (SELECT category_id FROM ledger WHERE id = ?1),
			   category_source = 'user'
			 WHERE id = ?2 AND ?1::bigint <> ?2::bigint AND (SELECT direction FROM ledger WHERE id = ?1) = 'debit'`
		)
		.bind(spendId, moneyInId)
		.run();
}

/** Spends from the two months before a payment came in, newest first: what it could be paying back. */
export async function spendsBefore(db: D1Database, at: string) {
	const from = new Date(Date.parse(at) - 62 * 86_400_000).toISOString();
	return (
		await db
			.prepare(
				`SELECT id, counterparty, amount_minor, currency, occurred_at FROM ledger
				 WHERE ${COUNTED} AND direction = 'debit' AND occurred_at >= ? AND occurred_at <= ? ORDER BY occurred_at DESC LIMIT 60`
			)
			.bind(from, at)
			.all<{ id: number; counterparty: string | null; amount_minor: number; currency: string; occurred_at: string }>()
	).results;
}

/** Which way the money moved, for an account's balance. A transfer typed in by hand does not say. */
const flowOf = (d: Direction) => (d === 'debit' ? 'out' : d === 'transfer' ? null : 'in');

export async function createManual(db: D1Database, c: Correction): Promise<number> {
	const now = new Date().toISOString();
	const row = await db
		.prepare(
			`INSERT INTO transactions (source, received_at, user_direction, user_amount_minor, user_currency,
			   user_counterparty, user_occurred_at, user_category_id, note, ignored, category_source, parse_path, confirmed_at,
			   account_id, flow)
			 VALUES ('manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user', 'manual', ?, ?, ?) RETURNING id`
		)
		.bind(
			now, c.direction, c.amount_minor, c.currency, c.counterparty, c.occurred_at, c.category_id, c.note, c.ignored ? 1 : 0, now,
			c.account_id ?? null, flowOf(c.direction)
		)
		.first<{ id: number }>();
	if (c.direction === 'credit' && c.category_id !== null) await netPaidBack(db);
	return row!.id;
}

export interface Move {
	amount_minor: number;
	currency: string;
	occurred_at: string;
	note: string | null;
	/** The account the money leaves. Null when it comes from outside Trail's accounts (say, cash paid in). */
	from: number | null;
	/** The account the money arrives in. Null when it leaves Trail's accounts. */
	to: number | null;
}

/**
 * Moves money between the owner's own accounts: a row out of one and a row
 * into the other, paired as one transfer. Neither counts as spending or
 * income, but each account's balance moves. Returns the ids written.
 */
export async function createTransfer(db: D1Database, m: Move): Promise<number[]> {
	const now = new Date().toISOString();
	const labels = new Map(
		(await accountChoices(db)).filter((a) => a.id === m.from || a.id === m.to).map((a) => [a.id, a.label])
	);
	const sides = [
		m.from === null ? null : { account: m.from, flow: 'out', name: m.to === null ? 'Moved out' : `To ${labels.get(m.to) ?? 'account'}` },
		m.to === null ? null : { account: m.to, flow: 'in', name: m.from === null ? 'Moved in' : `From ${labels.get(m.from) ?? 'account'}` }
	].filter((s) => s !== null);
	// Both halves in one batch, so one transaction: never money out of one account and nothing into the other.
	const written = await db.batch(
		sides.map((s) =>
			db.prepare(
				`INSERT INTO transactions (source, received_at, user_direction, user_amount_minor, user_currency, user_counterparty,
				   user_occurred_at, note, category_source, parse_path, confirmed_at, account_id, flow)
				 VALUES ('manual', ?1, 'transfer', ?2, ?3, ?4, ?5, ?6, 'user', 'manual', ?1, ?7, ?8) RETURNING id`
			)
			.bind(now, m.amount_minor, m.currency, s.name, m.occurred_at, m.note, s.account, s.flow)
		)
	);
	const ids = written.map((r) => (r.results as { id: number }[])[0].id);
	// Pairing them can come after: each row already moves its own account's balance correctly.
	if (ids.length) {
		await db
			.prepare(`UPDATE transactions SET transfer_group_id = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
			.bind(ids[0], ...ids)
			.run();
	}
	return ids;
}

/**
 * Adds a rule, or re-points an existing rule for the same text, then applies it
 * to rows the owner has not confirmed yet. Only parser-owned columns are
 * written, so anything the owner set by hand is left alone.
 */
export async function addRule(db: D1Database, pattern: string, action: 'category' | 'ignore' | 'mark_transfer', categoryId: number | null) {
	const existing = await db
		.prepare(
			// One rule per name for spending and one for income, so the same person can have both.
			`SELECT r.id FROM rules r LEFT JOIN categories c ON c.id = r.category_id
			 WHERE lower(r.pattern) = lower(?1) AND r.action = ?2
			   AND (?2 != 'category' OR COALESCE(c.kind, '') = COALESCE((SELECT kind FROM categories WHERE id = ?3), ''))`
		)
		.bind(pattern, action, categoryId)
		.first<{ id: number }>();
	let ruleId: number;
	if (existing) {
		ruleId = existing.id;
		await db.prepare('UPDATE rules SET category_id = ? WHERE id = ?').bind(categoryId, ruleId).run();
	} else {
		const row = await db
			.prepare('INSERT INTO rules (pattern, action, category_id) VALUES (?, ?, ?) RETURNING id')
			.bind(pattern, action, categoryId)
			.first<{ id: number }>();
		ruleId = row!.id;
	}
	const match = `confirmed_at IS NULL AND strpos(lower(COALESCE(user_counterparty, parsed_counterparty, '')), lower(?)) > 0`;
	if (action === 'category') {
		await db
			.prepare(
				`UPDATE transactions SET parsed_category_id = ?1, category_source = 'rule', rule_id = ?2
				 WHERE (parsed_category_id IS NULL OR rule_id = ?2 OR (rule_id IS NULL AND category_source = 'rule')) AND ${match.replace('?', '?3')}
				   AND ${FITS_KIND.replace('?', '?1')}`
			)
			.bind(categoryId, ruleId, pattern)
			.run();
	} else if (action === 'ignore') {
		await db.prepare(`UPDATE transactions SET ignored = 1, rule_id = ? WHERE ${match}`).bind(ruleId, pattern).run();
	} else {
		await db
			.prepare(`UPDATE transactions SET parsed_direction = 'transfer', rule_id = ? WHERE ${match}`)
			.bind(ruleId, pattern)
			.run();
	}
	if (action === 'category') await netPaidBack(db);
}

export async function listRules(db: D1Database) {
	return (
		await db
			.prepare('SELECT r.id, r.pattern, r.action, c.name AS category FROM rules r LEFT JOIN categories c ON c.id = r.category_id ORDER BY r.id DESC')
			.all<{ id: number; pattern: string; action: string; category: string | null }>()
	).results;
}

/** Removes a rule and takes back what it did to rows the owner has not saved. Saved rows keep what they have. */
export async function deleteRule(db: D1Database, id: number) {
	const mine = 'rule_id = ? AND confirmed_at IS NULL';
	await db.batch([
		db.prepare(`UPDATE transactions SET parsed_category_id = NULL, category_source = NULL WHERE ${mine} AND category_source = 'rule' AND (SELECT action FROM rules WHERE id = rule_id) = 'category'`).bind(id),
		db.prepare(`UPDATE transactions SET ignored = 0 WHERE ${mine} AND (SELECT action FROM rules WHERE id = rule_id) = 'ignore'`).bind(id),
		// What the email said before the rule is not kept, so the way the money moved decides.
		db
			.prepare(
				`UPDATE transactions SET parsed_direction = CASE flow WHEN 'in' THEN 'credit' ELSE 'debit' END
				 WHERE ${mine} AND parsed_direction = 'transfer' AND flow IS NOT NULL AND (SELECT action FROM rules WHERE id = rule_id) = 'mark_transfer'`
			)
			.bind(id),
		db.prepare('UPDATE transactions SET rule_id = NULL WHERE rule_id = ?').bind(id),
		db.prepare('DELETE FROM rules WHERE id = ?').bind(id)
	]);
}

export interface AccountRow {
	id: number;
	last4: string;
	institution: string;
	nickname: string | null;
	kind: 'bank' | 'credit';
	/** 1 for a bank account whose money is put aside. */
	is_savings: number;
	/** Set on a card: the account its money comes from. */
	linked_to: number | null;
	balance_minor: number | null;
	balance_at: string | null;
}

/** Accounts for pickers. A card linked to an account is left out: it is shown as that account. */
export async function listAccounts(db: D1Database) {
	return (
		await db
			.prepare('SELECT id, last4, institution, nickname FROM accounts WHERE linked_to IS NULL ORDER BY institution COLLATE "C", last4 COLLATE "C"')
			.all<{ id: number; last4: string; institution: string; nickname: string | null }>()
	).results;
}

/** Every account with the name shown for it, for the picker on a transaction. Cards are part of their account. */
export async function accountChoices(db: D1Database): Promise<{ id: number; label: string }[]> {
	return (
		await db
			.prepare(`SELECT id, COALESCE(nickname, upper(institution) || ' •' || last4) AS label FROM accounts WHERE linked_to IS NULL ORDER BY institution COLLATE "C", last4 COLLATE "C"`)
			.all<{ id: number; label: string }>()
	).results;
}

export async function listAllAccounts(db: D1Database): Promise<AccountRow[]> {
	return (
		await db
			.prepare('SELECT id, last4, institution, nickname, kind, is_savings, linked_to, balance_minor, balance_at FROM accounts ORDER BY institution COLLATE "C", last4 COLLATE "C"')
			.all<AccountRow>()
	).results;
}

/** Adds an account by hand. Returns false when that bank and number are already there. */
export async function addAccount(db: D1Database, institution: string, last4: string, nickname: string | null, type: AccountType): Promise<boolean> {
	const r = await db
		.prepare('INSERT INTO accounts (institution, last4, nickname, kind, is_savings) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
		.bind(institution, last4, nickname, type === 'credit' ? 'credit' : 'bank', type === 'savings' ? 1 : 0)
		.run();
	return (r.meta.changes ?? 0) > 0;
}

/** Removes an account that has nothing on it. Returns false when it has transactions or cards. */
export async function deleteAccount(db: D1Database, id: number): Promise<boolean> {
	const r = await db
		.prepare(
			`DELETE FROM accounts WHERE id = ?1
			   AND NOT EXISTS (SELECT 1 FROM transactions WHERE account_id = ?1)
			   AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.linked_to = ?1)`
		)
		.bind(id)
		.run();
	return (r.meta.changes ?? 0) > 0;
}

export async function renameAccount(db: D1Database, id: number, nickname: string | null) {
	await db.prepare('UPDATE accounts SET nickname = ? WHERE id = ?').bind(nickname, id).run();
}

export type AccountType = 'bank' | 'savings' | 'credit';

export async function setAccountKind(db: D1Database, id: number, type: AccountType) {
	await db
		.prepare('UPDATE accounts SET kind = ?, is_savings = ? WHERE id = ? AND linked_to IS NULL')
		.bind(type === 'credit' ? 'credit' : 'bank', type === 'savings' ? 1 : 0, id)
		.run();
}

/** Sets what the account holds (or, for a credit card, owes) right now. Null clears it. */
export async function setAccountBalance(db: D1Database, id: number, minor: number | null, now = new Date()) {
	await db
		.prepare('UPDATE accounts SET balance_minor = ?1, balance_at = ?2 WHERE id = ?3 AND linked_to IS NULL')
		.bind(minor, minor === null ? null : now.toISOString(), id)
		.run();
}

/**
 * Says a card draws its money from an account, so the two are shown as one.
 * Nothing is moved: unlinking (parent null) puts everything back. Returns
 * false when the link would make a chain.
 */
export async function linkAccount(db: D1Database, id: number, parentId: number | null): Promise<boolean> {
	if (parentId === null) {
		await db.prepare('UPDATE accounts SET linked_to = NULL WHERE id = ?').bind(id).run();
		return true;
	}
	const r = await db
		.prepare(
			`UPDATE accounts SET linked_to = ?2, nickname = NULL, kind = 'bank', is_savings = 0, balance_minor = NULL, balance_at = NULL
			 WHERE id = ?1 AND ?1::bigint <> ?2::bigint
			   AND EXISTS (SELECT 1 FROM accounts p WHERE p.id = ?2 AND p.linked_to IS NULL)
			   AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.linked_to = ?1)`
		)
		.bind(id, parentId)
		.run();
	return (r.meta.changes ?? 0) > 0;
}

/**
 * Puts a card, by its last 4 digits, under an account. If alerts already made
 * an entry for that number, that entry (and its payments) moves under the
 * account. Returns false when the number is the account's own, is an account
 * with cards of its own, or the account is unknown.
 */
export async function addCard(db: D1Database, accountId: number, last4: string): Promise<boolean> {
	const parent = await db.prepare('SELECT institution FROM accounts WHERE id = ? AND linked_to IS NULL').bind(accountId).first<{ institution: string }>();
	if (!parent) return false;
	const existing = await db.prepare('SELECT id FROM accounts WHERE institution = ? AND last4 = ?').bind(parent.institution, last4).first<{ id: number }>();
	if (existing) return linkAccount(db, existing.id, accountId);
	await db.prepare('INSERT INTO accounts (institution, last4, linked_to) VALUES (?, ?, ?)').bind(parent.institution, last4, accountId).run();
	return true;
}

/** Takes a card off its account. With no payments it is simply gone; with payments it has to stay, as an account of its own. */
export async function removeCard(db: D1Database, cardId: number): Promise<'removed' | 'kept'> {
	const r = await db
		.prepare('DELETE FROM accounts WHERE id = ?1 AND linked_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions WHERE account_id = ?1)')
		.bind(cardId)
		.run();
	if ((r.meta.changes ?? 0) > 0) return 'removed';
	await linkAccount(db, cardId, null);
	return 'kept';
}

export interface AccountActivity {
	/** The account, or the account a card is linked to. */
	account_id: number;
	count: number;
	last_at: string | null;
	/** SGD this month, counted the same way as Home. */
	month_in: number;
	month_out: number;
	/** SGD in less out since the account's balance was set; 0 when none is set. */
	since_balance: number;
}

/** Activity per account, with linked cards folded into their account. */
export async function accountActivity(db: D1Database, start: string, end: string): Promise<AccountActivity[]> {
	return (
		await db
			.prepare(
				`SELECT r.id AS account_id, COUNT(*) AS count, MAX(l.occurred_at) AS last_at,
				        COALESCE(SUM(CASE WHEN ${COUNTED_L} AND l.currency = 'SGD' AND l.occurred_at >= ?1 AND l.occurred_at < ?2
				                          AND l.direction = 'credit' THEN l.amount_minor ELSE 0 END), 0) AS month_in,
				        COALESCE(SUM(CASE WHEN ${COUNTED_L} AND l.currency = 'SGD' AND l.occurred_at >= ?1 AND l.occurred_at < ?2
				                          THEN CASE l.direction WHEN 'debit' THEN l.amount_minor WHEN 'refund' THEN -l.amount_minor ELSE 0 END
				                          ELSE 0 END), 0) AS month_out,
				        COALESCE(SUM(CASE WHEN r.balance_at IS NOT NULL AND l.occurred_at > r.balance_at AND l.currency = 'SGD'
				                               AND l.amount_minor IS NOT NULL AND NOT (l.possible_dup_of IS NOT NULL AND l.confirmed_at IS NULL)
				                          THEN CASE WHEN l.direction = 'debit' THEN -l.amount_minor
				                                    WHEN l.direction IN ('credit','refund') THEN l.amount_minor
				                                    WHEN t.flow = 'out' THEN -l.amount_minor
				                                    WHEN t.flow = 'in' THEN l.amount_minor ELSE 0 END
				                          ELSE 0 END), 0) AS since_balance
				 FROM ledger l
				 JOIN transactions t ON t.id = l.id
				 JOIN accounts a ON a.id = l.account_id
				 JOIN accounts r ON r.id = COALESCE(a.linked_to, a.id)
				 GROUP BY r.id`
			)
			.bind(start, end)
			.all<AccountActivity>()
	).results;
}

/**
 * Money in less money out per Singapore day, across every account that has a
 * balance set. A credit card counts the same way: spending on it lowers what
 * the owner has, paying it off raises it.
 */
export async function dailyNet(db: D1Database, since: string): Promise<{ day: string; net: number }[]> {
	return (
		await db
			.prepare(
				`SELECT sg_day(l.occurred_at) AS day,
				        SUM(CASE WHEN l.direction = 'debit' THEN -l.amount_minor
				                 WHEN l.direction IN ('credit','refund') THEN l.amount_minor
				                 WHEN t.flow = 'out' THEN -l.amount_minor
				                 WHEN t.flow = 'in' THEN l.amount_minor ELSE 0 END) AS net
				 FROM ledger l
				 JOIN transactions t ON t.id = l.id
				 JOIN accounts a ON a.id = l.account_id
				 JOIN accounts r ON r.id = COALESCE(a.linked_to, a.id)
				 WHERE r.balance_minor IS NOT NULL AND l.currency = 'SGD' AND l.amount_minor IS NOT NULL
				   AND NOT (l.possible_dup_of IS NOT NULL AND l.confirmed_at IS NULL) AND l.occurred_at >= ?
				 GROUP BY day`
			)
			.bind(since)
			.all<{ day: string; net: number }>()
	).results;
}

/** How many transactions have no account (added by hand, or the alert did not name one). */
export async function countWithoutAccount(db: D1Database): Promise<number> {
	return (await db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE account_id IS NULL').first<{ n: number }>())?.n ?? 0;
}

// ---- Activity search and calendar ----

export type Flow = 'all' | 'in' | 'out';

export interface Search {
	/** Inclusive start and exclusive end, UTC ISO. Null means no bound. */
	start: string | null;
	end: string | null;
	flow: Flow;
	q: string;
	categoryId: number | 'none' | null;
	accountId: number | null;
	minMinor: number | null;
	maxMinor: number | null;
}

export const SEARCH_LIMIT = 500;

/** Activity list with every filter applied in SQL. Newest first. */
export async function searchLedger(db: D1Database, f: Search, limit = SEARCH_LIMIT): Promise<LedgerRow[]> {
	const where: string[] = [];
	const args: (string | number)[] = [];
	if (f.start) (where.push('l.occurred_at >= ?'), args.push(f.start));
	if (f.end) (where.push('l.occurred_at < ?'), args.push(f.end));
	if (f.flow === 'in') where.push(`l.direction IN ('credit','refund')`);
	if (f.flow === 'out') where.push(`l.direction = 'debit'`);
	if (f.q) {
		where.push(`(strpos(lower(COALESCE(l.counterparty, '')), lower(?)) > 0 OR strpos(lower(COALESCE(l.note, '')), lower(?)) > 0)`);
		args.push(f.q, f.q);
	}
	if (f.categoryId === 'none') where.push('l.category_id IS NULL');
	else if (f.categoryId !== null) {
		where.push('(l.category_id = ? OR EXISTS (SELECT 1 FROM splits s WHERE s.transaction_id = l.id AND s.category_id = ?))');
		args.push(f.categoryId, f.categoryId);
	}
	// A card linked to an account is shown with it.
	if (f.accountId !== null) (where.push('l.account_id IN (SELECT id FROM accounts WHERE id = ? OR linked_to = ?)'), args.push(f.accountId, f.accountId));
	if (f.minMinor !== null) (where.push('l.amount_minor >= ?'), args.push(f.minMinor));
	if (f.maxMinor !== null) (where.push('l.amount_minor <= ?'), args.push(f.maxMinor));
	const rows = await db
		.prepare(
			`${SELECT_LEDGER} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
			 ORDER BY l.occurred_at DESC, l.id DESC LIMIT ?`
		)
		.bind(...args, limit)
		.all<LedgerRow>();
	return rows.results;
}

/**
 * Spend per Singapore calendar day ("YYYY-MM-DD" → minor units, SGD only).
 * A day where refunds beat spending comes back below zero, so the days add
 * up to the month's spending on Home.
 */
export async function dailySpend(db: D1Database, month: string): Promise<Record<string, number>> {
	const { start, end } = monthRange(month);
	const rows = await db
		.prepare(
			`SELECT sg_day(occurred_at) AS day,
			        SUM(CASE WHEN direction = 'debit' THEN amount_minor WHEN direction = 'refund' THEN -amount_minor ELSE 0 END) AS spend
			 FROM ledger
			 WHERE ignored = 0 AND currency = 'SGD' AND amount_minor IS NOT NULL
			   AND NOT (possible_dup_of IS NOT NULL AND confirmed_at IS NULL)
			   AND occurred_at >= ? AND occurred_at < ?
			 GROUP BY day`
		)
		.bind(start, end)
		.all<{ day: string; spend: number }>();
	return Object.fromEntries(rows.results.map((r) => [r.day, r.spend]));
}

/** Transactions on one Singapore calendar day. */
export async function listDay(db: D1Database, day: string): Promise<LedgerRow[]> {
	const start = new Date(Date.parse(`${day}T00:00:00Z`) - 8 * 3_600_000).toISOString();
	const end = new Date(Date.parse(start) + 86_400_000).toISOString();
	const rows = await db
		.prepare(`${SELECT_LEDGER} WHERE l.occurred_at >= ? AND l.occurred_at < ? ORDER BY l.occurred_at DESC`)
		.bind(start, end)
		.all<LedgerRow>();
	return rows.results;
}

// ---- Settings ----

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
	const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
	return r?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string) {
	await db
		.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value')
		.bind(key, value)
		.run();
}

// ---- Budgets ----

export interface BudgetRow {
	category_id: number;
	name: string;
	amount_minor: number;
}

export async function listBudgets(db: D1Database): Promise<BudgetRow[]> {
	return (
		await db
			.prepare('SELECT b.category_id, c.name, b.amount_minor FROM budgets b JOIN categories c ON c.id = b.category_id ORDER BY c.name COLLATE "C"')
			.all<BudgetRow>()
	).results;
}

export async function setBudget(db: D1Database, categoryId: number, amountMinor: number | null) {
	if (amountMinor === null) {
		await db.prepare('DELETE FROM budgets WHERE category_id = ?').bind(categoryId).run();
		return;
	}
	await db
		.prepare('INSERT INTO budgets (category_id, amount_minor) VALUES (?, ?) ON CONFLICT (user_id, category_id) DO UPDATE SET amount_minor = excluded.amount_minor')
		.bind(categoryId, amountMinor)
		.run();
}

export async function overallBudget(db: D1Database): Promise<number | null> {
	const v = Number(await getSetting(db, 'budget_overall'));
	return Number.isSafeInteger(v) && v > 0 ? v : null;
}

export async function setOverallBudget(db: D1Database, amountMinor: number | null) {
	if (amountMinor === null) await db.prepare(`DELETE FROM settings WHERE key = 'budget_overall'`).run();
	else await setSetting(db, 'budget_overall', String(amountMinor));
}

/** SGD spend (less refunds) between two instants. */
export async function spendBetween(db: D1Database, start: string, end: string): Promise<number> {
	const r = await db
		.prepare(
			`SELECT COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor WHEN direction = 'refund' THEN -amount_minor ELSE 0 END), 0) AS spend
			 FROM ledger WHERE ${COUNTED} AND currency = 'SGD' AND occurred_at >= ? AND occurred_at < ?`
		)
		.bind(start, end)
		.first<{ spend: number }>();
	return Math.max(0, r?.spend ?? 0);
}

// ---- Insights ----

/** Earned income, other money in and spend in SGD for the `n` months ending at `month`, oldest first. */
export async function monthlyTrend(db: D1Database, month: string, n: number) {
	// One small query per month: months can start on any day and differ in length.
	const months = Array.from({ length: n }, (_, i) => shiftMonth(month, i - (n - 1)));
	const sum = db.prepare(
		`SELECT SUM(CASE WHEN direction = 'credit' AND ${EARNED} THEN amount_minor ELSE 0 END) AS income,
		        SUM(CASE WHEN direction = 'credit' AND NOT ${EARNED} THEN amount_minor ELSE 0 END) AS other_in,
		        SUM(CASE WHEN direction = 'debit' THEN amount_minor WHEN direction = 'refund' THEN -amount_minor ELSE 0 END) AS spend
		 FROM ledger WHERE ${COUNTED} AND currency = 'SGD' AND occurred_at >= ? AND occurred_at < ?`
	);
	const rows = await db.batch<{ income: number | null; other_in: number | null; spend: number | null }>(
		months.map((m) => {
			const r = monthRange(m);
			return sum.bind(r.start, r.end);
		})
	);
	return months.map((m, i) => {
		const r = rows[i].results[0];
		return { month: m, income: r?.income ?? 0, otherIn: r?.other_in ?? 0, spend: Math.max(0, r?.spend ?? 0) };
	});
}

/** SGD spends between two instants, for recurring and leak detection. */
export async function chargesBetween(db: D1Database, start: string, end: string) {
	return (
		await db
			.prepare(
				// `marked`: the owner filed it under a category they named for subscriptions.
				`SELECT id, counterparty, amount_minor, occurred_at,
				        COALESCE((SELECT (lower(c.name) LIKE '%subscri%')::int FROM categories c WHERE c.id = ledger.category_id), 0) AS marked,
				        -- A statement gives the day but not the time, so its entries all sit at midday.
				        COALESCE(parse_path, '') != 'statement' AS timed
				 FROM ledger
				 WHERE ${COUNTED} AND currency = 'SGD' AND direction = 'debit' AND occurred_at >= ? AND occurred_at < ?
				 ORDER BY occurred_at`
			)
			.bind(start, end)
			.all<{ id: number; counterparty: string | null; amount_minor: number; occurred_at: string; marked: number; timed: number }>()
	).results;
}

export async function topMerchants(db: D1Database, month: string) {
	const { start, end } = monthRange(month);
	return (
		await db
			.prepare(
				// Spellings that differ only in case count as one shop, shown under one of them.
				`SELECT MIN(COALESCE(counterparty, 'Unknown')) AS name, SUM(amount_minor) AS total, COUNT(*) AS n
				 FROM ledger WHERE ${COUNTED} AND currency = 'SGD' AND direction = 'debit' AND occurred_at >= ? AND occurred_at < ?
				 GROUP BY lower(COALESCE(counterparty, 'Unknown')) ORDER BY total DESC LIMIT 8`
			)
			.bind(start, end)
			.all<{ name: string; total: number; n: number }>()
	).results;
}

// ---- Match suggestions (suggested, never applied automatically) ----

export interface MatchCandidate {
	id: number;
	direction: Direction | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	occurred_at: string;
	account_id: number | null;
	transfer_group_id: number | null;
	refund_of_id: number | null;
}

/** Rows from the last `days` days that could be half of a pair. */
export async function matchCandidates(db: D1Database, days = 120): Promise<MatchCandidate[]> {
	const since = new Date(Date.now() - days * 86_400_000).toISOString();
	return (
		await db
			.prepare(
				`SELECT id, direction, amount_minor, currency, counterparty, occurred_at, transfer_group_id, refund_of_id,
				        (SELECT COALESCE(a.linked_to, a.id) FROM accounts a WHERE a.id = ledger.account_id) AS account_id
				 FROM ledger WHERE ${COUNTED} AND occurred_at >= ? ORDER BY occurred_at`
			)
			.bind(since)
			.all<MatchCandidate>()
	).results;
}

export async function listDismissed(db: D1Database) {
	return (await db.prepare('SELECT kind, a_id, b_id FROM dismissed_matches').all<{ kind: string; a_id: number; b_id: number }>()).results;
}

export async function dismissMatch(db: D1Database, kind: 'transfer' | 'refund' | 'double', a: number, b: number) {
	await db
		.prepare('INSERT INTO dismissed_matches (kind, a_id, b_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
		.bind(kind, Math.min(a, b), Math.max(a, b))
		.run();
}

/** Marks both rows as one move between the owner's accounts. */
export async function confirmTransfer(db: D1Database, outId: number, inId: number) {
	const now = new Date().toISOString();
	await db
		.prepare(
			`UPDATE transactions SET user_direction = 'transfer', transfer_group_id = ?, needs_review = 0,
			   confirmed_at = COALESCE(confirmed_at, ?) WHERE id IN (?, ?)`
		)
		.bind(Math.min(outId, inId), now, outId, inId)
		.run();
}

/** Links money back to the spend it refunds: like money paid back, it is filed under what the spend was for. */
export async function confirmRefund(db: D1Database, spendId: number, refundId: number) {
	await paidBackFor(db, spendId, refundId);
}

/** Leaves the second charge of a double out of totals. */
export async function ignoreRow(db: D1Database, id: number) {
	await db.prepare('UPDATE transactions SET ignored = 1 WHERE id = ?').bind(id).run();
}

export async function getRows(db: D1Database, ids: number[]): Promise<LedgerRow[]> {
	if (!ids.length) return [];
	const rows = await db
		.prepare(`${SELECT_LEDGER} WHERE l.id IN (${ids.map(() => '?').join(',')})`)
		.bind(...ids)
		.all<LedgerRow>();
	return rows.results;
}

// ---- Splits ----

export interface SplitRow {
	id: number;
	category_id: number | null;
	category_name: string | null;
	amount_minor: number;
	note: string | null;
}

export async function listSplits(db: D1Database, transactionId: number): Promise<SplitRow[]> {
	return (
		await db
			.prepare(
				`SELECT s.id, s.category_id, c.name AS category_name, s.amount_minor, s.note
				 FROM splits s LEFT JOIN categories c ON c.id = s.category_id WHERE s.transaction_id = ? ORDER BY s.id`
			)
			.bind(transactionId)
			.all<SplitRow>()
	).results;
}

/** Adds a split. Returns false when it would not leave anything in the main category. */
export async function addSplit(db: D1Database, transactionId: number, categoryId: number | null, amountMinor: number, note: string | null): Promise<boolean> {
	const r = await db
		.prepare(
			`INSERT INTO splits (transaction_id, category_id, amount_minor, note)
			 SELECT ?1::bigint, ?2::bigint, ?3::bigint, ?4::text
			 WHERE ?3::bigint + (SELECT COALESCE(SUM(amount_minor), 0) FROM splits WHERE transaction_id = ?1)
			       < (SELECT amount_minor FROM ledger WHERE id = ?1)`
		)
		.bind(transactionId, categoryId, amountMinor, note)
		.run();
	return (r.meta.changes ?? 0) > 0;
}

export async function deleteSplit(db: D1Database, transactionId: number, splitId: number) {
	await db.prepare('DELETE FROM splits WHERE id = ? AND transaction_id = ?').bind(splitId, transactionId).run();
}

// ---- Categories ----

/** What a category is for, as picked in Settings: spending, one of the three kinds of money in, or both ways. */
export type CategoryType = 'spend' | MoneyIn | 'both';

const TYPE_COLUMNS: Record<CategoryType, { kind: Category['kind']; money_in: MoneyIn | null }> = {
	spend: { kind: 'spend', money_in: null },
	earned: { kind: 'income', money_in: 'earned' },
	other: { kind: 'income', money_in: 'other' },
	offset: { kind: 'income', money_in: 'offset' },
	both: { kind: 'both', money_in: null }
};

export const isCategoryType = (v: string): v is CategoryType => Object.hasOwn(TYPE_COLUMNS, v);

export async function addCategory(db: D1Database, name: string, type: CategoryType) {
	const t = TYPE_COLUMNS[type];
	await db.prepare('INSERT INTO categories (name, kind, money_in) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(name, t.kind, t.money_in).run();
	if (t.money_in === 'offset') await netPaidBack(db);
}

/**
 * Changes what a category is for. Money in under it follows: made a
 * spending-lowering type, it turns into refunds; moved off that type, the
 * refunds it made become money in again. A refund tied to a particular spend
 * is left as it is.
 */
export async function setCategoryType(db: D1Database, id: number, type: CategoryType) {
	const t = TYPE_COLUMNS[type];
	const was = await db.prepare('SELECT name, money_in FROM categories WHERE id = ?').bind(id).first<{ name: string; money_in: MoneyIn | null }>();
	// "Other" has to stay usable for money in and out.
	if (!was || was.name === 'Other') return;
	await db.prepare('UPDATE categories SET kind = ?, money_in = ? WHERE id = ?').bind(t.kind, t.money_in, id).run();
	if (was.money_in === 'offset' && t.money_in !== 'offset') {
		await db.batch([
			db
				.prepare(
					`UPDATE transactions SET parsed_direction = 'credit'
					 WHERE parsed_direction = 'refund' AND user_direction IS NULL AND refund_of_id IS NULL
					   AND COALESCE(user_category_id, parsed_category_id) = ?`
				)
				.bind(id),
			db
				.prepare(
					`UPDATE transactions SET user_direction = 'credit', auto_refund = false
					 WHERE user_direction = 'refund' AND auto_refund AND refund_of_id IS NULL AND COALESCE(user_category_id, parsed_category_id) = ?`
				)
				.bind(id)
		]);
	}
	if (t.money_in === 'offset') await netPaidBack(db);
}

export async function renameCategory(db: D1Database, id: number, name: string): Promise<boolean> {
	try {
		// "Other" keeps its name, so it is always there to pick.
		await db.prepare(`UPDATE categories SET name = ? WHERE id = ? AND name != 'Other'`).bind(name, id).run();
		return true;
	} catch {
		return false; // the name is already taken
	}
}

/** Removes a category. Its transactions become uncategorised; nothing else is lost. "Other" stays: every list offers it. */
export async function deleteCategory(db: D1Database, id: number) {
	const c = await db.prepare('SELECT name FROM categories WHERE id = ?').bind(id).first<{ name: string }>();
	if (!c || c.name === 'Other') return;
	await db.batch([
		// Money in that this category turned into refunds is money in again (see setCategoryType).
		db
			.prepare(
				`UPDATE transactions SET parsed_direction = 'credit'
				 WHERE parsed_direction = 'refund' AND user_direction IS NULL AND refund_of_id IS NULL
				   AND COALESCE(user_category_id, parsed_category_id) = ?1 AND (SELECT money_in FROM categories WHERE id = ?1) = 'offset'`
			)
			.bind(id),
		db
			.prepare(
				`UPDATE transactions SET user_direction = 'credit', auto_refund = false
				 WHERE user_direction = 'refund' AND auto_refund AND refund_of_id IS NULL
				   AND COALESCE(user_category_id, parsed_category_id) = ?1 AND (SELECT money_in FROM categories WHERE id = ?1) = 'offset'`
			)
			.bind(id),
		db.prepare('UPDATE transactions SET user_category_id = NULL WHERE user_category_id = ?').bind(id),
		db.prepare(`UPDATE transactions SET parsed_category_id = NULL, category_source = NULL WHERE parsed_category_id = ?`).bind(id),
		db.prepare('UPDATE splits SET category_id = NULL WHERE category_id = ?').bind(id),
		db.prepare('UPDATE transactions SET rule_id = NULL WHERE rule_id IN (SELECT id FROM rules WHERE category_id = ?)').bind(id),
		db.prepare('DELETE FROM rules WHERE category_id = ?').bind(id),
		db.prepare('DELETE FROM budgets WHERE category_id = ?').bind(id),
		db.prepare('DELETE FROM categories WHERE id = ?').bind(id)
	]);
}

// ---- Repeating charges the owner has hidden ----

export async function listHiddenRecurring(db: D1Database) {
	return (await db.prepare('SELECT key, name FROM hidden_recurring ORDER BY name COLLATE "C"').all<{ key: string; name: string }>()).results;
}

export async function hideRecurring(db: D1Database, key: string, name: string) {
	await db.prepare('INSERT INTO hidden_recurring (key, name) VALUES (?, ?) ON CONFLICT DO NOTHING').bind(key, name).run();
}

export async function unhideRecurring(db: D1Database, key: string) {
	await db.prepare('DELETE FROM hidden_recurring WHERE key = ?').bind(key).run();
}

// ---- The original email behind a transaction ----

export async function emailFor(db: D1Database, transactionId: number) {
	return db
		.prepare(
			`SELECT r.raw_ref, r.subject, r.from_address, r.email_date, r.received_at, r.purge_after
			 FROM transactions t JOIN raw_emails r ON r.id = t.raw_email_id WHERE t.id = ?`
		)
		.bind(transactionId)
		.first<{ raw_ref: string | null; subject: string | null; from_address: string | null; email_date: string | null; received_at: string; purge_after: string | null }>();
}

/** What is held right now, for the "what Trail keeps" list in Settings. */
export async function storedCounts(db: D1Database) {
	const r = await db
		.prepare(
			`SELECT (SELECT COUNT(*) FROM transactions) AS transactions,
			        (SELECT COUNT(*) FROM raw_emails WHERE raw_ref IS NOT NULL) AS emails_kept,
			        (SELECT COUNT(*) FROM raw_emails WHERE raw_ref IS NULL) AS emails_deleted`
		)
		.first<{ transactions: number; emails_kept: number; emails_deleted: number }>();
	return r ?? { transactions: 0, emails_kept: 0, emails_deleted: 0 };
}

// ---- Sort uncategorised ----

/** Every counted spend (or money in) that has no category yet. */
export async function uncategorised(db: D1Database, direction: 'debit' | 'credit') {
	return (
		await db
			.prepare(
				`SELECT counterparty, amount_minor FROM ledger
				 WHERE ${COUNTED} AND direction = ? AND category_id IS NULL AND counterparty IS NOT NULL
				 ORDER BY occurred_at DESC LIMIT 5000`
			)
			.bind(direction)
			.all<{ counterparty: string; amount_minor: number }>()
	).results;
}

/**
 * Files every payment whose name contains `pattern` and remembers it. The rule
 * covers new and unconfirmed rows (parser-owned column). Rows the owner had
 * already confirmed without a category are filed too, as the owner's own
 * choice, since this is the owner choosing. A spending category only
 * goes on money out, an income one on money in.
 */
export async function fileByName(db: D1Database, pattern: string, categoryId: number) {
	await addRule(db, pattern, 'category', categoryId);
	await db
		.prepare(
			`UPDATE transactions SET user_category_id = ?1, category_source = 'user'
			 WHERE confirmed_at IS NOT NULL AND user_category_id IS NULL AND parsed_category_id IS NULL
			   AND ${FITS_KIND.replace('?', '?1')}
			   AND strpos(lower(COALESCE(user_counterparty, parsed_counterparty, '')), lower(?2)) > 0`
		)
		.bind(categoryId, pattern)
		.run();
	await netPaidBack(db);
}

// ---- Subscriptions added by hand ----

export interface ManualRecurringRow {
	id: number;
	name: string;
	amount_minor: number;
	cadence: 'weekly' | 'monthly' | 'yearly';
	anchor_date: string;
}

export async function listManualRecurring(db: D1Database): Promise<ManualRecurringRow[]> {
	return (await db.prepare('SELECT id, name, amount_minor, cadence, anchor_date FROM manual_recurring ORDER BY id').all<ManualRecurringRow>()).results;
}

export async function addManualRecurring(db: D1Database, r: Omit<ManualRecurringRow, 'id'>) {
	await db
		.prepare('INSERT INTO manual_recurring (name, amount_minor, cadence, anchor_date) VALUES (?, ?, ?, ?)')
		.bind(r.name, r.amount_minor, r.cadence, r.anchor_date)
		.run();
}

export async function deleteManualRecurring(db: D1Database, id: number) {
	await db.prepare('DELETE FROM manual_recurring WHERE id = ?').bind(id).run();
}

// ---- Savings goals ----

export interface GoalRow {
	id: number;
	name: string;
	target_minor: number;
	saved_minor: number;
	target_date: string | null;
}

export async function listGoals(db: D1Database): Promise<GoalRow[]> {
	return (await db.prepare('SELECT id, name, target_minor, saved_minor, target_date FROM goals ORDER BY id').all<GoalRow>()).results;
}

export async function addGoal(db: D1Database, name: string, targetMinor: number, targetDate: string | null) {
	await db.prepare('INSERT INTO goals (name, target_minor, target_date) VALUES (?, ?, ?)').bind(name, targetMinor, targetDate).run();
}

/** Puts money towards a goal, or takes it back out with a negative amount. Never below zero. */
export async function addToGoal(db: D1Database, id: number, deltaMinor: number) {
	await db.prepare('UPDATE goals SET saved_minor = GREATEST(0, saved_minor + ?) WHERE id = ?').bind(deltaMinor, id).run();
}

export async function deleteGoal(db: D1Database, id: number) {
	await db.prepare('DELETE FROM goals WHERE id = ?').bind(id).run();
}
