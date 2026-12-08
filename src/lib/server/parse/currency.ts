// Currency tokens. Longer symbols come before
// the bare '$'. A bare '$' means SGD because both banks used here are Singaporean.
export const CURRENCY_PATTERN =
	'US\\$|HK\\$|CA\\$|NZ\\$|NT\\$|A\\$|S\\$|RM|Rp|€|£|¥|฿|₱|₫|₹|₩|CHF|\\$|SGD|MYR|USD|HKD|AUD|EUR|GBP|JPY|CNY|THB|IDR|PHP|VND|INR|KRW|TWD|CAD|NZD';

const SYMBOL_TO_CODE: Record<string, string> = {
	'US$': 'USD', 'HK$': 'HKD', 'CA$': 'CAD', 'NZ$': 'NZD', 'NT$': 'TWD',
	'A$': 'AUD', 'S$': 'SGD', RM: 'MYR', RP: 'IDR', '€': 'EUR', '£': 'GBP',
	'¥': 'JPY', '฿': 'THB', '₱': 'PHP', '₫': 'VND', '₹': 'INR', '₩': 'KRW',
	CHF: 'CHF', $: 'SGD'
};

/** ISO 4217 minor-unit exponents. Anything not listed uses 2. */
const EXPONENT: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, IDR: 0, TWD: 0 };

export const ALLOWED_CURRENCIES = new Set([
	'SGD', 'MYR', 'USD', 'HKD', 'AUD', 'EUR', 'GBP', 'JPY', 'CNY', 'THB', 'IDR',
	'PHP', 'VND', 'INR', 'KRW', 'TWD', 'CAD', 'NZD', 'CHF'
]);

export function normaliseCurrency(token: string): string {
	const upper = token.toUpperCase();
	return SYMBOL_TO_CODE[upper] ?? SYMBOL_TO_CODE[token] ?? upper;
}

export function exponentOf(currency: string): number {
	return EXPONENT[currency] ?? 2;
}

/**
 * Converts a decimal amount STRING into integer minor units without going
 * through floating point. Returns null when the string has more
 * decimals than the currency allows, or is not a positive number.
 */
export function toMinor(amount: string, currency: string): number | null {
	const clean = amount.replace(/,/g, '').trim();
	const m = clean.match(/^(\d+)(?:\.(\d+))?$/);
	if (!m) return null;
	const exp = exponentOf(currency);
	const frac = m[2] ?? '';
	// "15.000" in a currency with no cents may be fifteen thousand (a dot between thousands)
	// or fifteen: not guessed.
	if (exp === 0 && frac.length === 3) return null;
	if (frac.length > exp) {
		// Tolerate trailing zeros like "1000.00" for a 0-decimal currency.
		if (!/^0+$/.test(frac.slice(exp))) return null;
	}
	const fracPadded = (frac + '0'.repeat(exp)).slice(0, exp);
	const minor = Number(m[1] + fracPadded);
	return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}
