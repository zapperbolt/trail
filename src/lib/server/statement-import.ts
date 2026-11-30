// Database side of the statement upload: which entries are already in the
// ledger, and writing the ones the owner chose. Entries go into parser-owned
// columns, like a bank alert, so later corrections and rules behave the same
// way. Nothing is confirmed on the owner's behalf.
import { isCardPayment } from './cards';
import { netPaidBack } from './ledger';
import { builtinCategory, builtinIncomeCategory, categoryFits } from './merchants';
import { matchExisting, rowKey, type ExistingRow, type ParsedStatement, type RowStatus, type StatementRow } from './statement';

const DAY = 86_400_000;

export async function statusOf(db: D1Database, rows: StatementRow[]): Promise<RowStatus[]> {
	if (rows.length === 0) return [];
	const times = rows.map((r) => Date.parse(r.occurred_at));
	const posted = rows.map((r) => Date.parse(`${r.posted}T00:00:00Z`));
	const start = new Date(Math.min(...times) - 3 * DAY).toISOString();
	const end = new Date(Math.max(...posted) + 3 * DAY).toISOString();
	const existing = await db
		.prepare(
			`SELECT l.id, l.direction, l.amount_minor, l.currency, l.occurred_at, t.bank_ref
			 FROM ledger l JOIN transactions t ON t.id = l.id
			 WHERE (l.occurred_at >= ?1 AND l.occurred_at < ?2) OR t.bank_ref LIKE 'stmt:%'`
		)
		.bind(start, end)
		.all<ExistingRow>();
	return matchExisting(rows, existing.results);
}

interface RuleRow {
	id: number;
	pattern: string;
	action: 'category' | 'ignore' | 'mark_transfer';
	category_id: number | null;
	kind: string | null;
}

/** Writes the chosen entries. Returns how many were added. */
export async function importRows(db: D1Database, statement: ParsedStatement, rows: StatementRow[]): Promise<number> {
	const [rules, cats] = await Promise.all([
		db.prepare(`SELECT r.id, r.pattern, r.action, r.category_id, c.kind FROM rules r LEFT JOIN categories c ON c.id = r.category_id ORDER BY r.action = 'category', r.id`).all<RuleRow>(),
		db.prepare('SELECT id, name FROM categories').all<{ id: number; name: string }>()
	]);
	const categoryId = new Map(cats.results.map((c) => [c.name, c.id]));

	// One account per account number, named as the statement names it.
	const accountId = new Map<string, number>();
	// Every account with entries in the statement, so its balance is set even when all of them were already here.
	for (const number of new Set(statement.rows.map((r) => r.account))) {
		const name = statement.accounts.find((a) => a.number === number)?.name ?? null;
		const acc = await db
			.prepare(
				`INSERT INTO accounts (last4, institution, nickname) VALUES (?, 'dbs', ?)
				 ON CONFLICT(institution, last4) DO UPDATE SET last4 = excluded.last4 RETURNING id`
			)
			.bind(number.replace(/\D/g, '').slice(-4), name)
			.first<{ id: number }>();
		if (acc) accountId.set(number, acc.id);
	}

	// The statement prints the balance after every entry. Where its own totals
	// agree with what was read, the last one becomes the account's balance as at
	// the end of that day, unless a newer balance is already there.
	const balances = [];
	for (const [number, id] of accountId) {
		if (!statement.accounts.find((a) => a.number === number)?.checked) continue;
		const last = statement.rows.filter((r) => r.account === number).at(-1);
		if (!last) continue;
		// Midnight in Singapore at the end of the posting day.
		const at = `${last.posted}T16:00:00.000Z`;
		balances.push(
			db
				.prepare(
					`UPDATE accounts SET balance_minor = ?1, balance_at = ?2
					 WHERE id = COALESCE((SELECT linked_to FROM accounts WHERE id = ?3), ?3) AND (balance_at IS NULL OR balance_at < ?2)`
				)
				.bind(last.balance_minor, at, id)
		);
	}
	if (balances.length) await db.batch(balances);
	if (rows.length === 0) return 0;

	const payload = rows.map((r) => {
		const name = (r.counterparty ?? '').toLowerCase();
		const rule = name ? rules.results.find((x) => name.includes(x.pattern.toLowerCase()) && (x.action !== 'category' || categoryFits(x.kind, r.direction))) : undefined;
		let direction: string = r.direction;
		let category: number | null = null;
		if (rule?.action === 'category') category = rule.category_id;
		if (rule?.action === 'mark_transfer') direction = 'transfer';
		if (!rule && direction === 'debit' && isCardPayment(r.counterparty)) direction = 'transfer';
		if (!rule && direction === 'debit') category = categoryId.get(builtinCategory(r.counterparty) ?? '') ?? null;
		if (!rule && direction === 'credit') category = categoryId.get(/salary/i.test(r.type) ? 'Salary' : (builtinIncomeCategory(r.counterparty) ?? '')) ?? null;
		return {
			account_id: accountId.get(r.account) ?? null,
			bank_ref: rowKey(r),
			direction,
			flow: r.flow,
			amount: r.amount_minor,
			counterparty: r.counterparty,
			occurred_at: r.occurred_at,
			category,
			category_source: category ? 'rule' : null,
			rule_id: rule?.id ?? null,
			ignored: rule?.action === 'ignore' ? 1 : 0,
			excerpt: `${r.type} | ${r.description}`.slice(0, 200)
		};
	});

	// One statement for any number of rows: the rows travel as a JSON array.
	const res = await db
		.prepare(
			`INSERT OR IGNORE INTO transactions
			   (source, parse_path, received_at, account_id, bank_ref, parsed_direction, flow, parsed_amount_minor, parsed_currency,
			    parsed_counterparty, parsed_occurred_at, parsed_category_id, category_source, rule_id, ignored, excerpt)
			 SELECT 'manual', 'statement', ?1,
			        json_extract(value, '$.account_id'), json_extract(value, '$.bank_ref'), json_extract(value, '$.direction'), json_extract(value, '$.flow'),
			        json_extract(value, '$.amount'), 'SGD', json_extract(value, '$.counterparty'), json_extract(value, '$.occurred_at'),
			        json_extract(value, '$.category'), json_extract(value, '$.category_source'), json_extract(value, '$.rule_id'),
			        json_extract(value, '$.ignored'), json_extract(value, '$.excerpt')
			 FROM json_each(?2)`
		)
		.bind(new Date().toISOString(), JSON.stringify(payload))
		.run();
	await netPaidBack(db);
	return res.meta.changes ?? rows.length;
}
