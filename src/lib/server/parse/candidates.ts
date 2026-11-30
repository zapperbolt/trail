import { CURRENCY_PATTERN, normaliseCurrency, toMinor } from './currency';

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
// payment. Ported from the reference parser (index.ts:99).
const AMOUNT_BLOCK =
	'million|billion|thousand|hundred|per|month|limit|transaction limit|annual|daily|weekly|k';

const CURRENCY_FIRST = new RegExp(
	`(?<![A-Za-z0-9])(?<currency>${CURRENCY_PATTERN})\\s*(?<amount>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![,.]\\d)(?![ \\t\\u00A0]*(?:${AMOUNT_BLOCK})\\b)(?![A-Za-z0-9])(?!\\.\\d)`,
	'gi'
);
const AMOUNT_FIRST = new RegExp(
	`(?<![A-Za-z0-9.,])(?<amount>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![,.]\\d)\\s*(?<currency>${CURRENCY_PATTERN})(?![ \\t\\u00A0]*(?:${AMOUNT_BLOCK})\\b)(?![A-Za-z0-9])`,
	'gi'
);

/**
 * Returns EVERY currency+amount pair found in the text, in document order.
 * The reference parser kept only the first match (index.ts:115), which can be a
 * balance or an FX line. Here the parser only proposes candidates; the extractor
 * picks one and the gates check that pick.
 */
export function findAmountCandidates(text: string): AmountCandidate[] {
	const out: AmountCandidate[] = [];
	const seen = new Set<number>();
	for (const re of [CURRENCY_FIRST, AMOUNT_FIRST]) {
		re.lastIndex = 0;
		for (const m of text.matchAll(re)) {
			const g = m.groups!;
			const index = m.index ?? 0;
			if (seen.has(index)) continue;
			const currency = normaliseCurrency(g.currency);
			const minor = toMinor(g.amount, currency);
			if (minor === null) continue;
			seen.add(index);
			const lineStart = text.lastIndexOf('\n', index) + 1;
			const lineEndRaw = text.indexOf('\n', index);
			const line = text.slice(lineStart, lineEndRaw === -1 ? undefined : lineEndRaw).trim();
			out.push({ raw: m[0], currency, minor, line, index });
		}
	}
	return out.sort((a, b) => a.index - b.index);
}
