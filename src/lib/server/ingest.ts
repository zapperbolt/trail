import { bankOf, parseBanks } from './banks';
import { isCardPayment } from './cards';
import { netPaidBack } from './ledger';
import { sha256Hex } from './crypto';
import { builtinCategory, builtinIncomeCategory, categoryFits, isAtmWithdrawal } from './merchants';
import { findAmountCandidates, parseBankEmail } from './parse';
import type { AiRunner } from './parse/extract';
import { templatesFor } from './templates';

export interface IngestEnv {
	DB: D1Database;
	RAW: KVNamespace;
	AI: AiRunner | null;
}

export interface IngestInput {
	gmailId: string;
	raw: string;
	receivedAt?: string;
	/**
	 * Re-read an email that was already processed (after a parser fix). Only
	 * parser-owned columns are rewritten; the owner's corrections are kept.
	 */
	reparse?: boolean;
}

export type IngestOutcome =
	| { status: 'duplicate'; rawEmailId: number }
	| { status: 'no_amount'; rawEmailId: number }
	| { status: 'parsed' | 'review' | 'failed'; rawEmailId: number; transactionId: number };

const MAX_RAW_BYTES = 1_500_000;

interface RuleRow {
	id: number;
	pattern: string;
	action: 'category' | 'ignore' | 'mark_transfer';
	category_id: number | null;
	kind: string | null;
}

/**
 * Store first, then parse. Throws ONLY when the email could
 * not be stored, so the Apps Script leaves it unlabelled and retries next run.
 * Every parse problem becomes a review row instead of an error.
 */
export async function ingestEmail(env: IngestEnv, input: IngestInput): Promise<IngestOutcome> {
	if (!input.gmailId || !input.raw) throw new IngestError(400, 'gmailId and raw are required');
	if (input.raw.length > MAX_RAW_BYTES) throw new IngestError(413, 'email too large');

	const receivedAt = new Date().toISOString();
	const bodySha = await sha256Hex(input.raw);

	// 1. Durable receipt row. Gmail id is the unique key.
	const inserted = await env.DB.prepare(
		`INSERT INTO raw_emails (gmail_id, body_sha256, received_at) VALUES (?, ?, ?)
		 ON CONFLICT (user_id, gmail_id) DO NOTHING RETURNING id`
	)
		.bind(input.gmailId, bodySha, receivedAt)
		.first<{ id: number }>();

	let rawEmailId: number;
	if (inserted) {
		rawEmailId = inserted.id;
	} else {
		const existing = await env.DB.prepare('SELECT id, parse_status FROM raw_emails WHERE gmail_id = ?')
			.bind(input.gmailId)
			.first<{ id: number; parse_status: string }>();
		if (!existing) throw new IngestError(500, 'receipt row missing after conflict');
		// Already handled: acknowledge so the script labels it done. Re-parse
		// only rows that never finished.
		if (!input.reparse && existing.parse_status !== 'stored' && existing.parse_status !== 'failed') {
			return { status: 'duplicate', rawEmailId: existing.id };
		}
		rawEmailId = existing.id;
	}

	// 2. Raw body in KV. A failure here must surface so the script retries.
	const rawRef = `raw:${rawEmailId}`;
	await env.RAW.put(rawRef, input.raw);
	await env.DB.prepare('UPDATE raw_emails SET raw_ref = ? WHERE id = ?').bind(rawRef, rawEmailId).run();

	// 3. Parse. Nothing below may lose the email.
	let parsed;
	try {
		parsed = await parseBankEmail(input.raw, env.AI, receivedAt, (from) => templatesFor(env.DB, from));
	} catch (err) {
		const id = await upsertTransaction(env.DB, rawEmailId, receivedAt, {
			needs_review: 1,
			review_reasons: JSON.stringify(['could not read this email']),
			parse_path: 'fallback'
		});
		await setStatus(env.DB, rawEmailId, 'failed');
		return { status: 'failed', rawEmailId, transactionId: id };
	}

	const { mime, body, result } = parsed;
	await env.DB.prepare(
		'UPDATE raw_emails SET message_id = ?, subject = ?, from_address = ?, email_date = ? WHERE id = ?'
	)
		.bind(mime.messageId, mime.subject, mime.fromAddress, mime.date, rawEmailId)
		.run();

	// Alerts with no amount at all (login/OTP/marketing) are kept but not booked.
	if (findAmountCandidates(body).length === 0) {
		await setStatus(env.DB, rawEmailId, 'no_amount');
		return { status: 'no_amount', rawEmailId };
	}

	const reasons = [...result.review_reasons];
	// An ATM alert names no shop. Give it one, so it is filed as cash and shows a name in lists.
	if (!result.counterparty && result.direction !== 'credit' && isAtmWithdrawal(`${mime.subject}\n${body}`)) result.counterparty = 'ATM withdrawal';

	// Account (own accounts are created on first sight; the owner can rename them).
	let accountId: number | null = null;
	let accountKind: string | null = null;
	if (result.account_last4) {
		const stored = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'banks'`).first<{ value: string }>();
		const bank = bankOf(mime.fromAddress, parseBanks(stored?.value ?? null)) ?? 'other';
		// The subquery in RETURNING reads the table as it was before this INSERT, so on a new
		// account's first alert kind is NULL. Fine: only 'credit' is tested for below.
		const acc = await env.DB.prepare(
			`INSERT INTO accounts (last4, institution) VALUES (?, ?)
			 ON CONFLICT (user_id, institution, last4) DO UPDATE SET last4 = excluded.last4
			 RETURNING id, (SELECT r.kind FROM accounts r WHERE r.id = COALESCE(accounts.linked_to, accounts.id)) AS kind`
		)
			.bind(result.account_last4, bank)
			.first<{ id: number; kind: string | null }>();
		accountId = acc?.id ?? null;
		accountKind = acc?.kind ?? null;
	}

	// Possible duplicate: same body under a different Gmail id (e.g. re-forwarded).
	// Flag for review, never drop.
	const dup = await env.DB.prepare(
		`SELECT t.id FROM raw_emails r JOIN transactions t ON t.raw_email_id = r.id
		 WHERE r.body_sha256 = ? AND r.id != ? LIMIT 1`
	)
		.bind(bodySha, rawEmailId)
		.first<{ id: number }>();
	if (dup) reasons.push('looks like a duplicate of an earlier email');

	// Rules: write parsed_* only.
	let categoryId: number | null = null;
	let ruleId: number | null = null;
	let ignored = 0;
	let direction = result.direction;
	// Which way the money moved, kept even when the row turns into a transfer.
	const flow = result.direction === 'debit' ? 'out' : result.direction === 'credit' || result.direction === 'refund' ? 'in' : null;
	if (result.counterparty) {
		const rules = await env.DB.prepare(
			`SELECT r.id, r.pattern, r.action, r.category_id, c.kind FROM rules r LEFT JOIN categories c ON c.id = r.category_id ORDER BY r.action = 'category', r.id`
		).all<RuleRow>();
		const cp = result.counterparty.toLowerCase();
		// A spending category is never put on money coming in, or the other way round.
		const hit = rules.results.find((r) => cp.includes(r.pattern.toLowerCase()) && (r.action !== 'category' || categoryFits(r.kind, direction)));
		if (hit) {
			ruleId = hit.id;
			if (hit.action === 'category') categoryId = hit.category_id;
			if (hit.action === 'ignore') ignored = 1;
			if (hit.action === 'mark_transfer') direction = 'transfer';
		}
		// Paying a credit card bill is not new spending: the purchases were counted already.
		if (!hit && direction === 'debit' && isCardPayment(result.counterparty)) direction = 'transfer';
		// No rule of the owner's: fall back to the built-in list of known shops.
		const known = hit ? null : direction === 'debit' ? builtinCategory(result.counterparty) : direction === 'credit' ? builtinIncomeCategory(result.counterparty) : null;
		if (known) {
			const cat = await env.DB.prepare('SELECT id FROM categories WHERE name = ?').bind(known).first<{ id: number }>();
			categoryId = cat?.id ?? null;
		}
	}

	// Money arriving on a credit card is the bill being paid, not income.
	if (accountKind === 'credit' && direction === 'credit') direction = 'transfer';

	const needsReview = result.needs_review || !!dup ? 1 : 0;
	const excerpt = findAmountCandidates(body)
		.map((c) => c.line)
		.join(' | ')
		.slice(0, 200);

	const transactionId = await upsertTransaction(env.DB, rawEmailId, receivedAt, {
		account_id: accountId,
		parsed_direction: direction,
		flow,
		parsed_amount_minor: result.amount_minor,
		parsed_currency: result.currency,
		parsed_counterparty: result.counterparty,
		parsed_occurred_at: result.occurred_at,
		parsed_category_id: categoryId,
		category_source: categoryId ? 'rule' : null,
		rule_id: ruleId,
		ignored,
		needs_review: needsReview,
		review_reasons: reasons.length ? JSON.stringify(reasons) : null,
		possible_dup_of: dup?.id ?? null,
		parse_path: result.parse_path,
		excerpt
	});

	if (categoryId && direction === 'credit') await netPaidBack(env.DB);

	const status = needsReview ? 'review' : 'parsed';
	await setStatus(env.DB, rawEmailId, status);
	return { status, rawEmailId, transactionId };
}

class IngestError extends Error {
	constructor(
		public status: number,
		message: string
	) {
		super(message);
	}
}

async function setStatus(db: D1Database, id: number, status: string) {
	await db.prepare('UPDATE raw_emails SET parse_status = ? WHERE id = ?').bind(status, id).run();
}

type TxFields = Partial<Record<string, string | number | null>>;

/**
 * One transaction per raw email. A re-parse updates ONLY parser-owned columns,
 * so the owner's user_* corrections survive.
 */
async function upsertTransaction(db: D1Database, rawEmailId: number, receivedAt: string, f: TxFields): Promise<number> {
	const cols = Object.keys(f);
	const placeholders = cols.map(() => '?').join(', ');
	// Reading an email again never un-hides a row or moves it off the account it is on.
	const keep: Record<string, string> = {
		ignored: 'GREATEST(transactions.ignored, excluded.ignored)',
		account_id: 'COALESCE(transactions.account_id, excluded.account_id)'
	};
	const updates = cols.map((c) => `${c} = ${keep[c] ?? `excluded.${c}`}`).join(', ');
	const row = await db
		.prepare(
			`INSERT INTO transactions (raw_email_id, received_at, ${cols.join(', ')})
			 VALUES (?, ?, ${placeholders})
			 ON CONFLICT (raw_email_id) DO UPDATE SET ${updates}
			 RETURNING id`
		)
		.bind(rawEmailId, receivedAt, ...cols.map((c) => f[c] ?? null))
		.first<{ id: number }>();
	if (!row) throw new IngestError(500, 'transaction write failed');
	return row.id;
}
