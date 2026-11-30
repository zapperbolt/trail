// Reads the text of a DBS/POSB consolidated statement into transactions, and
// decides which of them are already in the ledger. Pure: no database, no PDF
// library. The upload page turns the PDF into page text and calls this.
//
// The statement prints each entry as a date and type, some description lines,
// then one line holding the amount and the running balance. The PDF text has
// lost the Withdrawal/Deposit columns, so the direction comes from whether the
// balance went down or up. That also makes every row self-checking.

export interface StatementRow {
	/** Account number as printed, e.g. "123-456789-0". */
	account: string;
	/** Date the bank posted it, "YYYY-MM-DD". */
	posted: string;
	/** Date it happened, "YYYY-MM-DD". Card entries carry their own date. */
	date: string;
	/** Noon Singapore time on `date`; the statement has no time of day. */
	occurred_at: string;
	type: string;
	description: string;
	counterparty: string | null;
	flow: 'out' | 'in';
	direction: 'debit' | 'credit' | 'transfer';
	amount_minor: number;
	balance_minor: number;
}

interface StatementAccount {
	number: string;
	name: string;
	rows: number;
	out: number;
	in: number;
	/** True when the rows add up to the totals the statement itself prints. */
	checked: boolean;
}

export interface ParsedStatement {
	holder: string | null;
	accounts: StatementAccount[];
	rows: StatementRow[];
	warnings: string[];
}

const ENTRY = /^(\d{2})\/(\d{2})\/(\d{4}) (\D.*)$/;
const AMOUNTS = /^([\d,]+\.\d{2}) ([\d,]+\.\d{2})$/;
const ACCOUNT = /^(.*?) Account No\. ([\d-]+)$/;
const BROUGHT_FORWARD = /^Balance Brought Forward SGD ([\d,]+\.\d{2})$/;
const TOTALS = /^Total Balance Carried Forward in SGD: ([\d,]+\.\d{2}) ([\d,]+\.\d{2}) ([\d,]+\.\d{2})$/;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const minor = (s: string) => Math.round(Number(s.replace(/,/g, '')) * 100);
const noonSgt = (day: string) => `${day}T04:00:00.000Z`;
const nameKey = (s: string) => s.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

/** "SHOPEE SG MP SINGAPORE SGP 29SEP" → merchant and the day it happened. */
function readCardLine(line: string, posted: string): { merchant: string; date: string } {
	let merchant = line.trim();
	let date = posted;
	const d = merchant.match(/^(.*) (\d{2})([A-Z]{3})$/);
	if (d && MONTHS.includes(d[3])) {
		merchant = d[1];
		const month = MONTHS.indexOf(d[3]) + 1;
		// The card date has no year. It is on or before the posting date, so a
		// later month means it belongs to the year before (December into January).
		const year = Number(posted.slice(0, 4)) - (month > Number(posted.slice(5, 7)) ? 1 : 0);
		date = `${year}-${String(month).padStart(2, '0')}-${d[2]}`;
	}
	const country = merchant.match(/^(.*) ([A-Z]{3})$/);
	if (country) {
		merchant = country[1];
		// In front of SGP sits the city, cut short by the bank: SINGAPORE, SI, SG.
		const city = country[2] === 'SGP' ? merchant.match(/^(.*) ([A-Z]+)$/) : null;
		if (city && (city[2] === 'SG' || 'SINGAPORE'.startsWith(city[2]))) merchant = city[1];
	}
	return { merchant: merchant.trim(), date };
}

function readCounterparty(type: string, lines: string[]): string | null {
	const party = lines.map((l) => l.match(/^(?:TO|FROM): ?(.+)$/)?.[1]).find(Boolean);
	if (party) return party.trim();
	const ib = lines.map((l) => l.match(/^IB: ?(.+)$/)?.[1]).find(Boolean);
	if (ib) return ib.trim();
	if (/^ATM/i.test(type)) return 'ATM withdrawal';
	return lines[0]?.trim() || type;
}

/** Parses the text of each page of a statement, in page order. */
export function parseStatement(pages: string[]): ParsedStatement {
	const lines = pages.flatMap((p) => p.split('\n').map((l) => l.trim()));
	const warnings: string[] = [];
	const rows: StatementRow[] = [];
	const accounts: StatementAccount[] = [];

	const sn = lines.findIndex((l) => /^S\/N:/.test(l));
	const holder = sn >= 0 && lines[sn + 1] ? lines[sn + 1] : null;
	const holderKey = holder ? nameKey(holder) : '';

	let account: StatementAccount | null = null;
	let balance: number | null = null;
	let sgd = true;
	let open: { posted: string; type: string; lines: string[] } | null = null;

	for (const line of lines) {
		const acc = line.match(ACCOUNT);
		if (acc) {
			// The heading repeats on every page; only a new number starts an account.
			if (!account || account.number !== acc[2]) {
				account = { number: acc[2], name: acc[1].trim(), rows: 0, out: 0, in: 0, checked: false };
				accounts.push(account);
				balance = null;
				sgd = true;
			}
			continue;
		}
		if (!account) continue;
		if (/^CURRENCY:/.test(line)) {
			sgd = /SINGAPORE DOLLAR/.test(line);
			if (!sgd) warnings.push(`${account.name}: entries in a foreign currency were skipped.`);
			continue;
		}
		const bf = line.match(BROUGHT_FORWARD);
		if (bf) {
			if (balance === null) balance = minor(bf[1]);
			continue;
		}
		const totals = line.match(TOTALS);
		if (totals) {
			account.checked = minor(totals[1]) === account.out && minor(totals[2]) === account.in;
			if (!account.checked) warnings.push(`${account.name}: the entries read do not add up to the statement's totals.`);
			open = null;
			continue;
		}
		const entry = line.match(ENTRY);
		if (entry) {
			if (open) warnings.push(`An entry on ${open.posted} had no amount and was skipped.`);
			open = { posted: `${entry[3]}-${entry[2]}-${entry[1]}`, type: entry[4].trim(), lines: [] };
			continue;
		}
		if (!open) continue;
		if (/^Balance Carried Forward/.test(line)) {
			warnings.push(`An entry on ${open.posted} had no amount and was skipped.`);
			open = null;
			continue;
		}

		const amounts = line.match(AMOUNTS);
		const amount = amounts ? minor(amounts[1]) : 0;
		const after = amounts ? minor(amounts[2]) : 0;
		// Only a line whose numbers fit the running balance ends the entry.
		const fits: boolean = !!amounts && amount > 0 && (balance === null || after === balance - amount || after === balance + amount);
		if (!fits) {
			if (line) open.lines.push(line);
			continue;
		}

		const flow: 'out' | 'in' = balance === null ? 'out' : after < balance ? 'out' : 'in';
		balance = after;
		const isCard = /^Debit Card/i.test(open.type);
		const card = isCard && open.lines[0] ? readCardLine(open.lines[0], open.posted) : null;
		const counterparty = card ? card.merchant : readCounterparty(open.type, open.lines);
		// Money to or from your own name is a move between your accounts.
		const own = !card && !!holderKey && !!counterparty && nameKey(counterparty) === holderKey;
		const date = card?.date ?? open.posted;
		if (sgd) {
			rows.push({
				account: account.number,
				posted: open.posted,
				date,
				occurred_at: noonSgt(date),
				type: open.type,
				description: open.lines.join(' | ').slice(0, 200),
				counterparty,
				flow,
				direction: own ? 'transfer' : flow === 'out' ? 'debit' : 'credit',
				amount_minor: amount,
				balance_minor: after
			});
			account.rows++;
			if (flow === 'out') account.out += amount;
			else account.in += amount;
		}
		open = null;
	}

	if (accounts.length === 0) warnings.push('This does not look like a DBS or POSB consolidated statement.');
	return { holder, accounts, rows, warnings };
}

/** A stable key for one statement entry, so the same statement is never imported twice. */
export function rowKey(r: StatementRow): string {
	return `stmt:${r.account}:${r.posted}:${r.flow}:${r.amount_minor}:${r.balance_minor}`;
}

export interface ExistingRow {
	id: number;
	direction: string | null;
	amount_minor: number | null;
	currency: string | null;
	occurred_at: string;
	bank_ref: string | null;
}

export type RowStatus = { status: 'new' } | { status: 'imported' } | { status: 'matched'; id: number };

const DAY = 86_400_000;
const SGT = 8 * 3_600_000;

/**
 * Sorts statement entries into new, already imported from a statement, or
 * matching a transaction that came in another way (a bank alert, or one added
 * by hand): same amount, same direction, between a day before it happened and
 * a day after the bank posted it. Each existing transaction is used once.
 */
export function matchExisting(rows: StatementRow[], existing: ExistingRow[]): RowStatus[] {
	const refs = new Set(existing.map((e) => e.bank_ref).filter(Boolean));
	const others = existing.filter((e) => !e.bank_ref?.startsWith('stmt:') && e.amount_minor !== null && (e.currency ?? 'SGD') === 'SGD');
	const used = new Set<number>();
	return rows.map((r) => {
		if (refs.has(rowKey(r))) return { status: 'imported' };
		const from = Date.parse(`${r.date}T00:00:00Z`) - SGT - DAY;
		const to = Date.parse(`${r.posted}T00:00:00Z`) - SGT + 2 * DAY;
		const target = Date.parse(r.occurred_at);
		let best: ExistingRow | null = null;
		for (const e of others) {
			if (used.has(e.id) || e.amount_minor !== r.amount_minor) continue;
			const sameWay = e.direction === 'transfer' || (r.flow === 'out' ? e.direction === 'debit' : e.direction === 'credit' || e.direction === 'refund');
			const at = Date.parse(e.occurred_at);
			if (!sameWay || at < from || at >= to) continue;
			if (!best || Math.abs(at - target) < Math.abs(Date.parse(best.occurred_at) - target)) best = e;
		}
		if (!best) return { status: 'new' };
		used.add(best.id);
		return { status: 'matched', id: best.id };
	});
}
