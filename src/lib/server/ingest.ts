import { bankOf, parseBanks, quotedBank } from './banks';
import { isCardPayment } from './cards';
import { netPaidBack } from './ledger';
import { sha256Hex } from './crypto';
import { builtinCategory, builtinIncomeCategory, categoryFits, isAtmWithdrawal } from './merchants';
import { findAmountCandidates, parseBankEmail, type ParsedEmail } from './parse';
import { hasUnreadAmount } from './parse/candidates';
import type { AiRunner } from './parse/extract';
import { learnFromRead, templatesFor } from './templates';

export interface IngestEnv {
	DB: D1Database;
	RAW: KVNamespace;
	AI: AiRunner | null;
}

export interface IngestInput {
	gmailId: string;
	raw: string;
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
 * Store first, then parse. Meant to throw only when the email could
 * not be stored, so the email handler bounces it and the sender sees it failed.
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
		// Already handled: say so. Re-parse
		// only rows that never finished.
		if (!input.reparse && existing.parse_status !== 'stored' && existing.parse_status !== 'failed') {
			return { status: 'duplicate', rawEmailId: existing.id };
		}
		rawEmailId = existing.id;
	}

	// 2. Raw body in KV. A failure here must surface, so the email bounces.
	const rawRef = `raw:${rawEmailId}`;
	await env.RAW.put(rawRef, input.raw);
	await env.DB.prepare('UPDATE raw_emails SET raw_ref = ? WHERE id = ?').bind(rawRef, rawEmailId).run();

	// 3. Parse. Nothing below may lose the email.
	let parsed;
	try {
		parsed = await parseBankEmail(input.raw, env.AI, receivedAt, (from) => templatesFor(env.DB, from));
	} catch (err) {
		return unread(env.DB, rawEmailId, receivedAt);
	}
	// 4. Book it. The email is stored by now, so a failure here must not bounce it: bounced,
	//    it would sit unread for good. It becomes a row to check instead. (If even that
	//    cannot be written the database is down, and the bounce is the right answer.)
	try {
		return await book(env, rawEmailId, receivedAt, parsed);
	} catch (err) {
		console.error('[ingest] booking failed', { kind: err instanceof Error ? err.name : typeof err });
		return unread(env.DB, rawEmailId, receivedAt);
	}
}

/** How long an email's body is kept once nothing more is needed from it. */
const RETAIN_MS = 90 * 86_400_000;

/**
 * Emails stored over an hour ago that never got as far as a row: the Worker stopped
 * between storing and reading them. Each becomes a row to check, as a failed read does.
 * Run by the nightly job, for one person; a few at a time. Returns how many.
 */
export async function sweepStuck(db: D1Database, now = new Date()): Promise<number> {
	const stuck = await db
		.prepare(
			`SELECT r.id, r.received_at FROM raw_emails r
			 WHERE r.parse_status = 'stored' AND r.received_at < ?
			   AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.raw_email_id = r.id)
			 ORDER BY r.id LIMIT 40`
		)
		.bind(new Date(now.getTime() - 3_600_000).toISOString())
		.all<{ id: number; received_at: string }>();
	for (const r of stuck.results) await unread(db, r.id, r.received_at);
	return stuck.results.length;
}

/** The row for an email that is stored but could not be read or booked: the owner checks it by hand. */
async function unread(db: D1Database, rawEmailId: number, receivedAt: string): Promise<IngestOutcome> {
	const id = await upsertTransaction(db, rawEmailId, receivedAt, {
		needs_review: 1,
		review_reasons: JSON.stringify(['could not read this email']),
		parse_path: 'fallback'
	});
	await setStatus(db, rawEmailId, 'failed');
	return { status: 'failed', rawEmailId, transactionId: id };
}

async function book(env: IngestEnv, rawEmailId: number, receivedAt: string, parsed: ParsedEmail): Promise<IngestOutcome> {
	const { mime, body, result } = parsed;
	// The hash is of the alert's own text, not the whole email: the same alert sent twice
	// has different headers each time.
	const bodySha = await sha256Hex(body);
	await env.DB.prepare(
		'UPDATE raw_emails SET message_id = ?, subject = ?, from_address = ?, email_date = ?, body_sha256 = ? WHERE id = ?'
	)
		.bind(mime.messageId, mime.subject, mime.fromAddress, mime.date, bodySha, rawEmailId)
		.run();

	// Alerts with no amount at all (login/OTP/marketing) are kept but not booked. One whose
	// amount is there but cannot be read ("SGD 9.999") is shown, for the owner to fill in.
	const noAmount = findAmountCandidates(body).length === 0;
	if (noAmount && !hasUnreadAmount(body)) {
		await setStatus(env.DB, rawEmailId, 'no_amount');
		// Nothing to confirm, so nothing else would ever set when its body goes: 90 days, as for the rest.
		await env.DB.prepare('UPDATE raw_emails SET purge_after = ? WHERE id = ?').bind(new Date(Date.now() + RETAIN_MS).toISOString(), rawEmailId).run();
		return { status: 'no_amount', rawEmailId };
	}

	const reasons = [...result.review_reasons];
	if (noAmount) reasons.push('the amount could not be read');
	// An ATM alert names no shop. Give it one, so it is filed as cash and shows a name in lists.
	if (!result.counterparty && result.direction !== 'credit' && isAtmWithdrawal(`${mime.subject}\n${body}`)) result.counterparty = 'ATM withdrawal';

	// Account (own accounts are created on first sight; the owner can rename them).
	let accountId: number | null = null;
	let accountKind: string | null = null;
	if (result.account_last4) {
		const stored = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'banks'`).first<{ value: string }>();
		const banks = parseBanks(stored?.value ?? null);
		// An alert forwarded by hand comes from the owner's address: the bank is the one it quotes.
		const bank = bankOf(mime.fromAddress, banks) ?? quotedBank(mime.sources.join('\n'), banks) ?? 'other';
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

	// Possible duplicate: the same alert text under a different message id (sent twice, or re-forwarded).
	// Only an earlier email counts, so reading the first copy again never marks it as a copy of its copy.
	// Flag for review, never drop.
	const dup = await env.DB.prepare(
		`SELECT t.id FROM raw_emails r JOIN transactions t ON t.raw_email_id = r.id
		 WHERE r.body_sha256 = ? AND r.id < ? LIMIT 1`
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

	let needsReview = result.needs_review || !!dup ? 1 : 0;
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

	// Two copies read at the same moment both miss each other above. Whichever finishes
	// second sees the other here, and the later email of the two is marked as the copy.
	if (!dup) {
		const other = await env.DB.prepare(
			`SELECT t.id, r.id AS raw FROM raw_emails r JOIN transactions t ON t.raw_email_id = r.id
			 WHERE r.body_sha256 = ? AND r.id <> ? ORDER BY r.id LIMIT 1`
		)
			.bind(bodySha, rawEmailId)
			.first<{ id: number; raw: number }>();
		if (other) {
			const [copy, of] = other.raw < rawEmailId ? [transactionId, other.id] : [other.id, transactionId];
			const marked = await env.DB.prepare(
				`UPDATE transactions SET possible_dup_of = ?, needs_review = 1,
				   review_reasons = (COALESCE(review_reasons, '[]')::jsonb || '["looks like a duplicate of an earlier email"]'::jsonb)::text
				 WHERE id = ? AND possible_dup_of IS NULL AND confirmed_at IS NULL RETURNING id`
			)
				.bind(of, copy)
				.first();
			if (marked && copy === transactionId) needsReview = 1;
		}
	}

	const status = needsReview ? 'review' : 'parsed';
	await setStatus(env.DB, rawEmailId, status);
	// A reading by the model with nothing left to check teaches the shared alert patterns,
	// so the format stops needing the model. Never in the way of booking.
	if (!needsReview) {
		await learnFromRead(env.DB, parsed, bodySha).catch((e) =>
			console.error('[ingest] learning a pattern failed', { kind: e instanceof Error ? e.name : typeof e })
		);
	}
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
	// Reading an email again never un-hides a row or moves it off the account it is on,
	// and never sends a row the owner has saved back to "To check" or undoes their "Uncategorised".
	const saved = (c: string) => `CASE WHEN transactions.confirmed_at IS NOT NULL THEN transactions.${c} ELSE excluded.${c} END`;
	const keep: Record<string, string> = {
		ignored: 'GREATEST(transactions.ignored, excluded.ignored)',
		account_id: 'COALESCE(transactions.account_id, excluded.account_id)',
		needs_review: saved('needs_review'),
		review_reasons: saved('review_reasons'),
		parsed_category_id: saved('parsed_category_id'),
		category_source: saved('category_source')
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
