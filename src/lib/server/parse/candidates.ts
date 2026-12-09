import { ALLOWED_CURRENCIES, CURRENCY_PATTERN, normaliseCurrency, toMinor } from './currency';

export interface AmountCandidate {
	/** Exact substring matched in the body, e.g. "SGD 1,234.50". */
	raw: string;
	currency: string;
	minor: number;
	/** The full line the amount sits on (helps the LLM and the review UI). */
	line: string;
	index: number;
}

// Words directly after an amount that make it a limit/descriptor rather than a
// payment. Ported from the reference parser (index.ts:99). No "k": "5k" is already refused by
// the letter check after it, and "k" as a word here blocked "SGD 5.00 K-BOX".
const AMOUNT_BLOCK = 'million|billion|thousand|hundred|per|month|limit|transaction limit|annual|daily|weekly';

const CURRENCY_FIRST = new RegExp(
	`(?<![A-Za-z0-9])(?<currency>${CURRENCY_PATTERN})\\s*(?<amount>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![,.]\\d)(?![ \\t\\u00A0]*(?:${AMOUNT_BLOCK})\\b)(?![A-Za-z0-9])(?!\\.\\d)`,
	'gi'
);
const AMOUNT_FIRST = new RegExp(
	`(?<![A-Za-z0-9.,])(?<amount>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![,.]\\d)[ \\t\\u00A0]*(?<currency>${CURRENCY_PATTERN})(?![ \\t\\u00A0]*(?:${AMOUNT_BLOCK})\\b)(?![A-Za-z0-9])(?![ \\t\\u00A0]*\\d)`,
	'gi'
);
// The last check above: in "Card ending 1234 SGD 5.00" the currency starts its own amount,
// so the number in front of it (a card number, a reference) is not an amount.

/** A currency code written right beside a bare "$" ("USD $5.00", "$5.00 USD") says which dollar it is. */
function codeBeside(text: string, start: number, end: number): string | null {
	const before = text.slice(Math.max(0, start - 5), start).match(/(?<![A-Za-z])([A-Z]{3}) ?$/)?.[1];
	const after = text.slice(end, end + 5).match(/^ ?([A-Z]{3})(?![A-Za-z])/)?.[1];
	return [before, after].find((c) => c && ALLOWED_CURRENCIES.has(c)) ?? null;
}

/** Every currency+amount pair in the text, readable or not; `minor` is null when the number cannot be turned into an amount. */
function scan(text: string): (Omit<AmountCandidate, 'minor' | 'line'> & { minor: number | null })[] {
	const out: (Omit<AmountCandidate, 'minor' | 'line'> & { minor: number | null })[] = [];
	const seen = new Set<number>();
	// Where a currency-first amount sits, so its number is not read again with the currency that follows it.
	const taken: [number, number][] = [];
	for (const re of [CURRENCY_FIRST, AMOUNT_FIRST]) {
		re.lastIndex = 0;
		for (const m of text.matchAll(re)) {
			const g = m.groups!;
			const index = m.index ?? 0;
			if (seen.has(index)) continue;
			if (re === AMOUNT_FIRST && taken.some(([a, b]) => index >= a && index < b)) continue;
			const currency = (re === CURRENCY_FIRST && g.currency === '$' ? codeBeside(text, index, index + m[0].length) : null) ?? normaliseCurrency(g.currency);
			if (re === CURRENCY_FIRST) taken.push([index, index + m[0].length]);
			seen.add(index);
			out.push({ raw: m[0], currency, minor: toMinor(g.amount, currency), index });
		}
	}
	return out;
}

/** True when the text has an amount with a currency that could not be read, such as "SGD 9.999". */
export function hasUnreadAmount(text: string): boolean {
	return scan(text).some((c) => c.minor === null);
}

/**
 * Returns EVERY currency+amount pair found in the text, in document order.
 * The reference parser kept only the first match (index.ts:115), which can be a
 * balance or an FX line. Here the parser only proposes candidates; the extractor
 * picks one and the gates check that pick.
 */
export function findAmountCandidates(text: string): AmountCandidate[] {
	const out: AmountCandidate[] = [];
	for (const { raw, currency, minor, index } of scan(text)) {
		if (minor === null) continue;
		const lineStart = text.lastIndexOf('\n', index) + 1;
		const lineEndRaw = text.indexOf('\n', index);
		const line = text.slice(lineStart, lineEndRaw === -1 ? undefined : lineEndRaw).trim();
		out.push({ raw, currency, minor, line, index });
	}
	return out.sort((a, b) => a.index - b.index);
}
