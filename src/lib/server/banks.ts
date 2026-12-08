// Which senders count as a bank. Singapore's main banks are built in; the owner
// can add more in Settings (stored as JSON under the settings key "banks").
// Relative imports only: the email worker bundles this file.

export interface Bank {
	/** Short name shown on accounts, e.g. "OCBC". */
	name: string;
	/** The domain its alerts are sent from, e.g. "ocbc.com". */
	domain: string;
}

/**
 * `domains` are the bank's own domains: mail from them (or a subdomain) is accepted.
 * `gmail` is what to put in the From box of a Gmail forwarding filter. It is the exact
 * alert address where the bank publishes one (DBS, UOB); otherwise the bank's domain,
 * which also catches its other mail. Keys match what bankKey() gives the name, so an
 * account made when the bank was added by hand keeps its bank.
 */
export const BUILTIN_BANKS: { key: string; name: string; domains: string[]; gmail: string }[] = [
	{ key: 'dbs', name: 'DBS / POSB', domains: ['dbs.com', 'dbs.com.sg', 'posb.com.sg'], gmail: 'ibanking.alert@dbs.com' },
	{ key: 'uob', name: 'UOB', domains: ['uobgroup.com', 'uob.com.sg'], gmail: 'unialerts@uobgroup.com' },
	{ key: 'ocbc', name: 'OCBC', domains: ['ocbc.com', 'ocbc.com.sg'], gmail: 'ocbc.com' },
	{ key: 'citi', name: 'Citi', domains: ['citibank.com.sg', 'citi.com', 'citibank.com'], gmail: 'citibank.com.sg' },
	{ key: 'hsbc', name: 'HSBC', domains: ['hsbc.com.sg', 'hsbc.com'], gmail: 'hsbc.com.sg' },
	{ key: 'standard', name: 'Standard Chartered', domains: ['sc.com'], gmail: 'sc.com' },
	{ key: 'maybank', name: 'Maybank', domains: ['maybank.com.sg', 'maybank2u.com.sg', 'maybank.com'], gmail: 'maybank.com.sg' },
	{ key: 'cimb', name: 'CIMB', domains: ['cimb.com.sg', 'cimb.com'], gmail: 'cimb.com.sg' },
	{ key: 'boc', name: 'Bank of China', domains: ['bankofchina.com'], gmail: 'bankofchina.com' },
	{ key: 'amex', name: 'American Express', domains: ['americanexpress.com', 'aexp.com'], gmail: 'aexp.com' },
	{ key: 'trust', name: 'Trust', domains: ['trustbank.sg', 'trust.sg'], gmail: 'trustbank.sg' },
	{ key: 'gxs', name: 'GXS', domains: ['gxs.com.sg'], gmail: 'gxs.com.sg' },
	{ key: 'maribank', name: 'MariBank', domains: ['maribank.sg', 'maribank.com.sg'], gmail: 'maribank.sg' }
];

/** Anyone can send from these, so they can never stand for a bank. */
const PUBLIC_MAIL = /^(gmail|googlemail|outlook|hotmail|live|yahoo|ymail|icloud|me|proton|protonmail|aol|gmx|zoho|qq|163)\./;

/** Tidies what the owner typed ("alerts@OCBC.com" → "ocbc.com"). Null when it cannot be a bank's domain. */
export function cleanDomain(input: string): string | null {
	const d = input.trim().toLowerCase().replace(/^.*@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
	if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) || d.length > 80 || PUBLIC_MAIL.test(d)) return null;
	return d;
}

export function parseBanks(json: string | null): Bank[] {
	if (!json) return [];
	try {
		const v: unknown = JSON.parse(json);
		if (!Array.isArray(v)) return [];
		return v
			.filter((b): b is Bank => !!b && typeof b.name === 'string' && typeof b.domain === 'string' && cleanDomain(b.domain) === b.domain)
			.slice(0, 20);
	} catch {
		return [];
	}
}

/** The short key stored on an account ("OCBC Bank" → "ocbc"). */
export function bankKey(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]?.slice(0, 12) || 'other';
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** The bank an address belongs to, as an account key, or null when it is not a bank. */
export function bankOf(address: string, extra: Bank[]): string | null {
	const host = address.trim().toLowerCase().split('@')[1] ?? '';
	if (!host) return null;
	for (const b of BUILTIN_BANKS) if (b.domains.some((d) => under(host, d))) return b.key;
	for (const b of extra) if (under(host, b.domain)) return bankKey(b.name);
	return null;
}

/** The bank whose address an email forwarded by hand quotes, as an account key, or null. */
export function quotedBank(text: string, extra: Bank[]): string | null {
	for (const m of text.toLowerCase().matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
		const key = bankOf(m[0], extra);
		if (key) return key;
	}
	return null;
}

/** True when an email forwarded by hand quotes an address at one of the banks. */
export function quotesBank(raw: string, extra: Bank[]): boolean {
	const text = raw.toLowerCase();
	const domains = [...BUILTIN_BANKS.flatMap((b) => b.domains), ...extra.map((b) => b.domain)];
	// The domain must end there: "dbs.com.elsewhere.example" is someone else's.
	return domains.some((d) => new RegExp(`@(?:[\\w-]+\\.)*${d.replace(/[.-]/g, '\\$&')}(?![\\w-]|\\.[\\w-])`).test(text));
}
