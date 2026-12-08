import { ALLOWED_CURRENCIES } from './currency';
import type { AmountCandidate } from './candidates';
import type { Extraction } from './extract';
import type { Direction, Hints } from './hints';

export interface GatedResult {
	direction: Direction | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	account_last4: string | null;
	/** UTC ISO timestamp. */
	occurred_at: string;
	needs_review: boolean;
	review_reasons: string[];
	parse_path: 'ai' | 'fallback' | 'layout' | 'template';
}

const SGT_OFFSET_MIN = 8 * 60;

/** Parses "YYYY-MM-DD[ HH:mm]" written in Singapore time into a UTC ISO string. */
export function parseSgt(value: string): string | null {
	const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
	if (!m) return null;
	const [, y, mo, d, h = '12', mi = '00'] = m;
	const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi) - SGT_OFFSET_MIN * 60_000;
	const date = new Date(utc);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const MAX_DRIFT_MS = 3 * 86_400_000;

/**
 * Parses the extractor's time and accepts it only within 3 days of the email's
 * own date. DBS alerts omit the year ("18 Nov 20:21 SGT"), so a wrong year
 * guess is repaired by trying the email's year (and the years either side,
 * for alerts around New Year) before giving up.
 */
export function nearAnchor(value: string, anchorIso: string): string | null {
	const parsed = parseSgt(value);
	if (!parsed) return null;
	const anchor = Date.parse(anchorIso);
	if (Math.abs(Date.parse(parsed) - anchor) <= MAX_DRIFT_MS) return parsed;
	const m = value.trim().match(/^\d{4}(-\d{2}-\d{2}.*)$/);
	if (!m) return null;
	const year = new Date(anchor + 8 * 3_600_000).getUTCFullYear();
	for (const y of [year, year - 1, year + 1]) {
		const retry = parseSgt(`${y}${m[1]}`);
		if (retry && Math.abs(Date.parse(retry) - anchor) <= MAX_DRIFT_MS) return retry;
	}
	return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WRITTEN_TIME = /\b(\d{1,2})[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?(?:[ -](\d{4}))?,?\s+(?:at\s+)?(\d{1,2})[:.](\d{2})(?::\d{2})?\s*((?:a\.?m|p\.?m)(?![a-z]))?/gi;

/**
 * The transaction's date and time exactly as the bank wrote it, for example
 * "Date & Time: 12 Nov 21:22 (SGT)" or "12 Nov 2026 9:22 PM". Read straight
 * from the text, so it does not depend on the extractor. Alerts often leave
 * the year out: a transaction is never after its own email, so the year is the
 * latest one that keeps it on or before the email's date.
 */
export function writtenTime(body: string, anchorIso: string): string | null {
	const anchor = Date.parse(anchorIso);
	const anchorYear = new Date(anchor + SGT_OFFSET_MIN * 60_000).getUTCFullYear();
	const labelled = body.search(/date\s*(?:&|and)?\s*time\s*:/i);
	// Prefer the time on the "Date & Time" line; otherwise the first one in the email.
	for (const text of labelled >= 0 ? [body.slice(labelled, labelled + 80), body] : [body]) {
		for (const m of text.matchAll(WRITTEN_TIME)) {
			const day = Number(m[1]);
			const month = MONTHS.indexOf(m[2].toLowerCase());
			let hour = Number(m[4]);
			const minute = Number(m[5]);
			const half = m[6]?.toLowerCase().replace('.', '');
			if (half === 'pm' && hour < 12) hour += 12;
			if (half === 'am' && hour === 12) hour = 0;
			if (day < 1 || day > 31 || hour > 23 || minute > 59) continue;
			// The year after first: an alert sent seconds before midnight on New Year's Eve can carry a time just after it.
			for (const year of m[3] ? [Number(m[3])] : [anchorYear + 1, anchorYear, anchorYear - 1]) {
				const at = Date.UTC(year, month, day, hour, minute) - SGT_OFFSET_MIN * 60_000;
				// A day's grace for clocks; nothing older than about a year.
				if (at <= anchor + 86_400_000 && at >= anchor - 400 * 86_400_000) return new Date(at).toISOString();
			}
		}
	}
	return null;
}

function appearsIn(needle: string, hay: string): boolean {
	const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
	return norm(hay).includes(norm(needle));
}

const BANK_NAMES = /^(dbs|posb|dbs bank|trust|trust bank|ocbc|uob|standard chartered)$/i;

/**
 * Deterministic gates. Every value from the extractor must be
 * provable from the email text, otherwise it is dropped and the row goes to review.
 */
export function applyGates(
	body: string,
	candidates: AmountCandidate[],
	extraction: Extraction | null,
	hints: Hints,
	emailDateIso: string | null,
	receivedAtIso: string
): GatedResult {
	const reasons: string[] = [];
	const anchorIso = emailDateIso ?? receivedAtIso;
	const distinct = new Set(candidates.map((c) => `${c.minor}:${c.currency}`));

	if (!extraction) {
		reasons.push('extractor unavailable');
		const first = candidates[0];
		if (!first) reasons.push('no amount found');
		if (distinct.size > 1) reasons.push('several different amounts');
		return {
			direction: hints.direction,
			amount_minor: first?.minor ?? null,
			currency: first?.currency ?? null,
			counterparty: null,
			account_last4: null,
			occurred_at: writtenTime(body, anchorIso) ?? anchorIso,
			needs_review: true,
			review_reasons: reasons,
			parse_path: 'fallback'
		};
	}

	// Amount: must be a candidate the parser actually found.
	let pick: AmountCandidate | null = null;
	if (extraction.amount_choice !== null && candidates[extraction.amount_choice]) {
		pick = candidates[extraction.amount_choice];
	} else {
		reasons.push('amount not picked from the email');
	}
	if (pick && !ALLOWED_CURRENCIES.has(pick.currency)) {
		reasons.push(`currency ${pick.currency} not allowed`);
		pick = null;
	}
	if (pick && distinct.size > 1 && pick !== candidates[0]) {
		reasons.push('picked amount is not the first amount in the email');
	} else if (distinct.size > 1) {
		reasons.push('several different amounts');
	}

	// Counterparty: must literally appear, and must not be the bank itself.
	let counterparty = extraction.counterparty;
	if (counterparty && (!appearsIn(counterparty, body) || BANK_NAMES.test(counterparty))) {
		reasons.push('counterparty not found in email');
		counterparty = null;
	}

	// Last 4: digits only, must appear in the body as four digits of their own, not inside a longer number.
	let last4 = extraction.account_last4;
	if (last4 && (!/^\d{4}$/.test(last4) || !new RegExp(`(?<!\\d)${last4}(?!\\d)`).test(body))) {
		reasons.push('account digits not found in email');
		last4 = null;
	}

	// Time: what the bank wrote in the email wins. Failing that, the extractor's
	// reading if it sits near the email's own date, and failing that the time
	// the email was sent, which is within moments of the transaction. A time is
	// never a reason to ask the owner to check.
	const occurredAt =
		writtenTime(body, anchorIso) ?? (extraction.occurred_at ? nearAnchor(extraction.occurred_at, anchorIso) : null) ?? anchorIso;

	// Direction: the extractor decides, the keyword hint only cross-checks.
	const direction = extraction.direction;
	if (!direction) reasons.push('spend or income unclear');
	else if (hints.direction && hints.direction !== direction) reasons.push('direction disagrees with keywords');

	if (extraction.confidence < 0.7) reasons.push('low confidence');

	return {
		direction,
		amount_minor: pick?.minor ?? null,
		currency: pick?.currency ?? null,
		counterparty,
		account_last4: last4,
		occurred_at: occurredAt,
		needs_review: reasons.length > 0 || !pick || !direction,
		review_reasons: reasons,
		parse_path: 'ai'
	};
}
