// Deterministic HINTS passed to the extractor. They never decide on
// their own. The real DBS / Trust Bank formats are still UNVERIFIED; tune
// these from real samples once fixtures exist.

export type Direction = 'debit' | 'credit' | 'transfer' | 'refund';

export interface Hints {
	bank: 'dbs' | 'trust' | 'unknown';
	direction: Direction | null;
}

function detectBank(fromAddress: string, subject: string, body: string): Hints['bank'] {
	const hay = `${fromAddress} ${subject}`.toLowerCase();
	if (/(@|\.)(dbs\.com|dbs\.com\.sg|posb\.com\.sg)\b/.test(hay) || /\bdbs\b|\bposb\b/.test(hay)) return 'dbs';
	if (/trustbank|trust bank|@trust\.sg/.test(hay) || /trust bank/i.test(body.slice(0, 500))) return 'trust';
	return 'unknown';
}

const REFUND = /\b(refund(ed)?|reversal|reversed|chargeback)\b/i;
const CREDIT =
	/\b(you(?:'ve| have)? received|received (?:a |an )?(?:paynow|transfer|payment|fund)|credited|incoming|deposit(?:ed)?|salary|interest (?:paid|credited)|cashback)\b/i;
const DEBIT =
	/\b(card transaction|purchase|spent|paid to|payment to|transfer(?:red)? to|sent to|debited|withdrawal|withdrawn|giro deduction|bill payment|charged)\b/i;

export function detectDirection(subject: string, body: string): Direction | null {
	const text = `${subject}\n${body.slice(0, 1500)}`;
	if (REFUND.test(text)) return 'refund';
	const credit = CREDIT.test(text);
	const debit = DEBIT.test(text);
	if (credit && !debit) return 'credit';
	if (debit && !credit) return 'debit';
	return null; // ambiguous or unknown: leave it to the extractor and the review queue
}

export function buildHints(fromAddress: string, subject: string, body: string): Hints {
	return { bank: detectBank(fromAddress, subject, body), direction: detectDirection(subject, body) };
}
