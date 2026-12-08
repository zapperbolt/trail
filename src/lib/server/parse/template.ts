// Alert formats learned from alerts the owner confirmed, or that the AI model read
// with nothing left to check, so the next alert in the same format is read without it.
//
// A pattern keeps only the bank's own wording: a few words right before and after
// the payee, and right before the account's last four digits, with every digit as
// '#'. Names, amounts and account digits are never kept. A pattern is learned only
// when it reads its own alert back exactly as the owner confirmed it, and a new
// alert is read only when every part of a pattern fits. The result still goes
// through the gates, so every value must appear in the email.
import { findAmountCandidates, type AmountCandidate } from './candidates';
import type { Extraction } from './extract';
import type { Direction } from './hints';

export interface Template {
	id?: number;
	/** The bank's sending address, lower case. */
	sender: string;
	/** The subject with digits as '#'. */
	subject: string;
	direction: 'debit' | 'credit' | 'refund';
	payee_before: string;
	/** '' when the payee ends its line. */
	payee_after: string;
	/** '' when the format shows no account digits. */
	last4_before: string;
}

export interface Confirmed {
	fromAddress: string;
	subject: string;
	body: string;
	direction: Direction | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	last4: string | null;
}

const WORDS_BEFORE = 4;
const WORDS_AFTER = 3;
const WORDS_BEFORE_LAST4 = 3;
const MAX_PAYEE = 100;
// A label alone on its line, with the payee on the next one: "Paid to:".
const LABEL_LINE = /^[A-Za-z][A-Za-z0-9 &\/'-]{0,30}:$/;

/** Every run of digits (with the commas and points inside it) as '#', and spaces collapsed. */
export const shape = (s: string) =>
	s
		.replace(/\d(?:[\d,.]*\d)?/g, '#')
		.replace(/\s+/g, ' ')
		.trim();

/** One space between words, no blank lines: how both learning and reading see an email. */
function normalise(body: string): string {
	return body
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.replace(/[ \t ]+/g, ' ').trim())
		.filter(Boolean)
		.join('\n');
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const words = (s: string) => s.trim().split(' ').filter(Boolean);
const lettersIn = (s: string) => (s.match(/[A-Za-z]/g) ?? []).length;

// A month or a weekday changes from alert to alert, so it is kept as any one word.
const DATE_WORD =
	/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;
// The owner's side as banks write it: "account ending 1234", "card ending 1234", "A/C ending 1234".
const OWN_ENDING = /\b(?:account|card|a\/c)\s+ending\s+(\d{4})(?!\d)/gi;

/**
 * The word after "ending" is a shop's registration or a phone number, not wording:
 * "(UEN ending 12AB)" is kept as "(UEN ending *)". A month or weekday name is kept as "*" too.
 */
const codes = (s: string) => s.replace(/(\bending )[A-Za-z0-9#]+/gi, '$1*').replace(DATE_WORD, '*');

/**
 * A regular expression for stored wording: '#' is any number, '*' one word of letters
 * and digits, a space any run of spaces.
 */
function pattern(wording: string): string {
	const body = wording
		.split(' ')
		.map((w) =>
			w
				.split('#')
				.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '[A-Za-z0-9]+'))
				.join('\\d(?:[\\d,.]*\\d)?')
		)
		.join('\\s+');
	// Whole words only: "to" must not match the end of "into".
	return `${/^[\w#*]/.test(wording) ? '(?<![\\w])' : ''}${body}${/[\w#*]$/.test(wording) ? '(?![\\w])' : ''}`;
}

function onlyAmount(candidates: AmountCandidate[]): AmountCandidate | null {
	return candidates.length > 0 && new Set(candidates.map((c) => `${c.minor}:${c.currency}`)).size === 1 ? candidates[0] : null;
}

/** Every place `needle` sits in `text`, ignoring case. */
function placesOf(text: string, needle: string): number[] {
	const out: number[] = [];
	const hay = text.toLowerCase();
	const n = needle.toLowerCase();
	for (let i = hay.indexOf(n); i >= 0; i = hay.indexOf(n, i + 1)) out.push(i);
	return out;
}

/**
 * The pattern a confirmed alert teaches, or null when it teaches nothing safe: the
 * confirmed payee or amount is not in the email as written, the payee or the amount is
 * not the only one, the wording around the payee is too thin, or the pattern does not
 * read the alert back exactly as confirmed.
 */
export function learnTemplate(c: Confirmed): Template | null {
	// A transfer can come from the owner's own rules, not from what the email says.
	if (c.direction !== 'debit' && c.direction !== 'credit' && c.direction !== 'refund') return null;
	const payee = c.counterparty?.replace(/\s+/g, ' ').trim();
	if (!payee || !c.fromAddress) return null;
	const text = normalise(c.body);
	const amount = onlyAmount(findAmountCandidates(text));
	if (!amount || amount.minor !== c.amount_minor || amount.currency !== c.currency) return null;
	const at = placesOf(text, payee);
	if (at.length !== 1) return null;
	const start = at[0];
	const end = start + payee.length;
	const lineStart = text.lastIndexOf('\n', start) + 1;
	const lineEndRaw = text.indexOf('\n', end);
	const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;

	// Wording before the payee, never reaching back past the amount on the same line.
	const amountEnd = amount.index + amount.raw.length;
	const from = amountEnd <= start && amountEnd > lineStart ? Math.max(lineStart, amount.index) : lineStart;
	let before = words(text.slice(from, start)).slice(-WORDS_BEFORE).join(' ');
	if (!before) {
		const prevEnd = lineStart - 1;
		const prev = prevEnd > 0 ? text.slice(text.lastIndexOf('\n', prevEnd - 1) + 1, prevEnd) : '';
		if (!LABEL_LINE.test(prev)) return null;
		before = prev;
	}
	const after = words(text.slice(end, lineEnd)).slice(0, WORDS_AFTER).join(' ');
	if (lettersIn(before) < 2 || /@/.test(before + after)) return null;

	// Wording before the account's last four digits, never reaching back past the payee.
	// The digits are the confirmed account's when the email shows them, otherwise the one
	// account the email itself names: a row with no account must not teach a pattern that
	// reads everyone's alerts without one.
	const shown = new Set([...text.matchAll(OWN_ENDING)].map((m) => m[1]));
	const placesOfDigits = (d: string) => [...text.matchAll(new RegExp(`(?<!\\d)${d}(?!\\d)`, 'g'))].map((m) => m.index!);
	const own =
		c.last4 && /^\d{4}$/.test(c.last4) && placesOfDigits(c.last4).length === 1 ? c.last4 : shown.size === 1 ? [...shown][0] : null;
	let last4Before = '';
	if (own) {
		const digits = placesOfDigits(own);
		if (digits.length === 1) {
			const d = digits[0];
			const dLineStart = text.lastIndexOf('\n', d) + 1;
			const segStart = end <= d && end > dLineStart ? end : dLineStart;
			const w = words(text.slice(segStart, d)).slice(-WORDS_BEFORE_LAST4).join(' ');
			if (lettersIn(w) >= 2 && !/@/.test(w)) last4Before = w;
		}
	}

	// The email names an account this pattern would not read: leave the format to the AI.
	if (!last4Before && shown.size > 0) return null;

	const t: Template = {
		sender: c.fromAddress.toLowerCase(),
		subject: shape(c.subject),
		direction: c.direction,
		payee_before: codes(shape(before)),
		payee_after: codes(shape(after)),
		last4_before: shape(last4Before)
	};
	// It must read its own alert back exactly as the owner confirmed it.
	const back = readTemplates([t], c.subject, c.body, findAmountCandidates(c.body));
	if (!back || squash(back.counterparty ?? '') !== squash(payee)) return null;
	if (back.account_last4 !== (t.last4_before ? own : null)) return null;
	return t;
}

function readOne(t: Template, subject: string, text: string): Extraction | null {
	if (shape(subject).toLowerCase() !== t.subject.toLowerCase()) return null;
	const tail = t.payee_after ? `\\s*${pattern(t.payee_after)}` : '[ \\t]*(?=\\n|$)';
	const found = [...text.matchAll(new RegExp(`${pattern(t.payee_before)}\\s*(\\S[^\\n]*?)${tail}`, 'gi'))];
	if (found.length !== 1) return null;
	const payee = found[0][1].trim();
	// A payee is a name: not an account, not an address, not the next label.
	if (!payee || payee.length > MAX_PAYEE || /\bending\b/i.test(payee) || /@/.test(payee) || /^[\w &]{1,20}:/.test(payee)) return null;
	let last4: string | null = null;
	if (t.last4_before) {
		const digits = new Set([...text.matchAll(new RegExp(`${pattern(t.last4_before)}\\s*(\\d{4})(?!\\d)`, 'gi'))].map((m) => m[1]));
		if (digits.size !== 1) return null;
		last4 = [...digits][0];
	}
	return { direction: t.direction, amount_choice: 0, counterparty: payee, account_last4: last4, occurred_at: null, confidence: 0.9 };
}

/**
 * Reads an alert with the patterns learned for its sender. Null, leaving it to the AI
 * model, unless the alert has one amount and every pattern that fits reads it the same way.
 */
export function readTemplates(templates: Template[], subject: string, body: string, candidates: AmountCandidate[]): Extraction | null {
	if (templates.length === 0 || !onlyAmount(candidates)) return null;
	const text = normalise(body);
	const reads = templates.map((t) => readOne(t, subject, text)).filter((r): r is Extraction => r !== null);
	if (reads.length === 0) return null;
	const key = (r: Extraction) => `${r.direction}|${squash(r.counterparty ?? '')}|${r.account_last4}`;
	return reads.every((r) => key(r) === key(reads[0])) ? reads[0] : null;
}
