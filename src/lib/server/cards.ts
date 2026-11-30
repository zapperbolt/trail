// Spots a payment of a credit card bill. The card's purchases were already
// counted when they happened, so the bill payment is a move between the
// owner's own accounts, not more spending. Relative imports only:
// maintenance.ts bundles this file.

const BANKS = 'dbs|posb|uob|ocbc|citi|citibank|hsbc|scb|standard chartered|stanchart|maybank|cimb|amex|american express|trust|boc|bank of china';

const PATTERNS = [
	// "CREDIT CARD PAYMENT", "CC BILL PAYMENT", "CARD REPAYMENT"
	/\b(credit card|cc|card) (bill )?(re)?payment\b/,
	/\bpayment (to|for) (your |my )?(credit )?card\b/,
	// "DBS CARDS", "UOB CARD CENTRE", "CITIBANK CREDIT CARDS"
	new RegExp(`^(${BANKS}) (bank )?(credit )?cards?( centre| center| services| payment)?$`),
	/\bcards? cent(re|er)\b/,
	// How a DBS statement prints a card bill: "DBSC-4119110012345678 : I-BANK"
	/^dbsc \d{6,}/
];

/** True when the name on a payment is a credit card bill being paid. */
export function isCardPayment(...texts: (string | null | undefined)[]): boolean {
	return texts.some((t) => {
		if (!t) return false;
		const name = t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
		return PATTERNS.some((p) => p.test(name));
	});
}
