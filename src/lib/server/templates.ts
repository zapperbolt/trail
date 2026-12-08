// Shared alert patterns (email_templates): learned when someone confirms an alert, or
// when the AI model's reading of one passes every gate, and
// used to read later alerts in that format for everyone. See parse/template.ts.
// Wording is written there only once two different people have taught it; until then
// only its hash is kept (email_template_sightings), so one person's name next to a
// payee never reaches the shared table.
// Relative imports only: ingest.ts is bundled from worker/index.ts.
import { sha256Hex } from './crypto';
import { findAmountCandidates, parseBankEmail, type ParsedEmail } from './parse';
import { learnTemplate, readTemplates, type Confirmed, type Template } from './parse/template';

/** A pattern is written, and used, once this many different people have taught it. */
export const ACTIVE_FROM = 2;

/** The patterns in use for a sender. */
export async function templatesFor(db: D1Database, fromAddress: string): Promise<Template[]> {
	const rows = await db
		.prepare(
			`SELECT id, sender, subject, direction, payee_before, payee_after, last4_before
			 FROM email_templates WHERE sender = ? AND disabled = 0 AND seen >= ? ORDER BY id`
		)
		.bind(fromAddress.toLowerCase(), ACTIVE_FROM)
		.all<Template>();
	return rows.results;
}

interface ConfirmedRow {
	parse_path: string | null;
	direction: 'debit' | 'credit' | 'transfer' | 'refund' | null;
	parsed_direction: string | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	raw_ref: string | null;
	body_sha256: string;
	received_at: string;
	last4: string | null;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * True when a save shows the owner looked at what an alert teaches: the row was waiting
 * in "To check", or the owner changed which way the money went, the amount or the payee.
 * A save that only files a category or a note confirms nothing about the reading.
 */
export function ownerChecked(
	before: { needs_review: number; direction: string | null; amount_minor: number | null; counterparty: string | null } | null,
	saved: { direction: string; amount_minor: number; counterparty: string | null }
): boolean {
	if (!before) return false;
	return (
		!!before.needs_review ||
		before.direction !== saved.direction ||
		before.amount_minor !== saved.amount_minor ||
		squash(before.counterparty ?? '') !== squash(saved.counterparty ?? '')
	);
}

/**
 * Called after the owner saves a transaction they checked (see ownerChecked). Switches off any pattern this alert
 * shows to have misread it, then learns the pattern the alert teaches. Never changes
 * the transaction. 'skipped' when the alert teaches nothing or is no longer kept.
 */
export async function learnFromRow(env: { DB: D1Database; RAW: KVNamespace }, transactionId: number): Promise<'learned' | 'disabled' | 'skipped'> {
	const row = await env.DB.prepare(
		`SELECT t.parse_path, t.parsed_direction,
		        COALESCE(t.user_direction, t.parsed_direction) AS direction,
		        COALESCE(t.user_amount_minor, t.parsed_amount_minor) AS amount_minor,
		        COALESCE(t.user_currency, t.parsed_currency) AS currency,
		        COALESCE(t.user_counterparty, t.parsed_counterparty) AS counterparty,
		        r.raw_ref, r.body_sha256, r.received_at, a.last4
		 FROM transactions t JOIN raw_emails r ON r.id = t.raw_email_id LEFT JOIN accounts a ON a.id = t.account_id
		 WHERE t.id = ?`
	)
		.bind(transactionId)
		.first<ConfirmedRow>();
	// The fixed reader already knows its layouts; statements are not emails.
	if (!row?.raw_ref || row.parse_path === 'layout' || row.parse_path === 'statement') return 'skipped';
	const raw = await env.RAW.get(row.raw_ref);
	if (!raw) return 'skipped';
	const { mime, body } = await parseBankEmail(raw, null, row.received_at);

	let disabled = false;
	if (row.parse_path === 'template') {
		for (const t of await templatesFor(env.DB, mime.fromAddress)) {
			const read = readTemplates([t], mime.subject, body, findAmountCandidates(body));
			if (read && misread(read, row, body)) {
				await env.DB.prepare('UPDATE email_templates SET disabled = 1 WHERE id = ?').bind(t.id).run();
				disabled = true;
			}
		}
	}

	// The app files money in as a refund, or back as plain money in, by its category.
	// That says nothing about the alert, so a refund is taught only when the alert was read as one.
	const filed = (row.direction === 'refund') !== (row.parsed_direction === 'refund');
	const taught = await teach(
		env.DB,
		{
			fromAddress: mime.fromAddress,
			subject: mime.subject,
			body,
			direction: filed ? null : row.direction,
			amount_minor: row.amount_minor,
			currency: row.currency,
			counterparty: row.counterparty,
			last4: row.last4
		},
		row.body_sha256
	);
	return disabled ? 'disabled' : taught ? 'learned' : 'skipped';
}

/**
 * Called when an alert has just been booked from the AI model's reading with nothing
 * left to check: the reading passed every gate and the alert is not a likely duplicate.
 * It teaches the same way a confirmed row does, so a format the model reads well stops
 * needing the model once two different people have had it read. Never changes the
 * transaction, and never switches a pattern off: only an owner's correction does that.
 */
export async function learnFromRead(db: D1Database, parsed: ParsedEmail, bodySha256: string): Promise<boolean> {
	const { mime, body, result } = parsed;
	if (result.parse_path !== 'ai' || result.needs_review) return false;
	return teach(
		db,
		{
			fromAddress: mime.fromAddress,
			subject: mime.subject,
			body,
			direction: result.direction,
			amount_minor: result.amount_minor,
			currency: result.currency,
			counterparty: result.counterparty,
			last4: result.account_last4
		},
		bodySha256
	);
}

/** Counts this person towards the pattern an alert teaches. True when the alert teaches one. */
async function teach(db: D1Database, confirmed: Confirmed, bodySha256: string): Promise<boolean> {
	const t = learnTemplate(confirmed);
	if (t) {
		const wording = [t.sender, t.subject, t.direction, t.payee_before, t.payee_after, t.last4_before];
		const known = await db.prepare(
			`SELECT id FROM email_templates
			 WHERE sender = ? AND subject = ? AND direction = ? AND payee_before = ? AND payee_after = ? AND last4_before = ?`
		)
			.bind(...wording)
			.first<{ id: number }>();
		// A pattern already written stays as it is: a switched-off one stays off.
		if (!known) {
			// Only the hash is kept until someone else teaches the same wording. The first
			// person's row is left as it was, so teaching it again never counts as a second.
			const key = await sha256Hex(JSON.stringify(wording));
			const first = await db.prepare(
				`INSERT INTO email_template_sightings (wording_sha256) VALUES (?)
				 ON CONFLICT (wording_sha256) DO UPDATE SET wording_sha256 = excluded.wording_sha256
				 RETURNING (user_id <> app_user()) AS other`
			)
				.bind(key)
				.first<{ other: boolean }>();
			if (first?.other) {
				await db.prepare(
					`INSERT INTO email_templates (sender, subject, direction, payee_before, payee_after, last4_before, seen, last_body)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT (sender, subject, direction, payee_before, payee_after, last4_before) DO NOTHING`
				)
					.bind(...wording, ACTIVE_FROM, bodySha256)
					.run();
				await db.prepare('DELETE FROM email_template_sightings WHERE wording_sha256 = ?').bind(key).run();
			}
		}
	}
	return !!t;
}

/**
 * True when the owner's values show the pattern read the alert wrongly: money the other
 * way, or a different payee that is in the email. A transfer is the owner's own filing,
 * as is a refund against plain money in,
 * and a payee renamed to words not in the email is the owner's choice of name.
 */
function misread(read: { direction: string | null; counterparty: string | null }, row: ConfirmedRow, body: string): boolean {
	// Money in is filed as a refund or not by its category, so those two do not disagree.
	const way = (d: string | null) => (d === 'refund' ? 'credit' : d);
	if (row.direction && row.direction !== 'transfer' && way(row.direction) !== way(read.direction)) return true;
	const mine = row.counterparty ? squash(row.counterparty) : '';
	const theirs = squash(read.counterparty ?? '');
	// A shorter or longer form of the name that was read is the owner's choice of name too.
	return !!mine && !theirs.includes(mine) && !mine.includes(theirs) && squash(body).includes(mine);
}
