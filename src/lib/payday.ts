// When a person's month starts: their pay day. Pure date work, shared by the
// server (which months a payment falls in) and the page (what a month is called).
//
// A month "YYYY-MM" runs from that calendar month's pay day up to the next
// month's pay day. With the default rule (the 1st, never moved) that is the
// plain calendar month.

export interface PayRule {
	/** A date each month, or the first or last working day of the month. */
	kind: 'day' | 'first' | 'last';
	/** For `day`: 1 to 31. A month too short for it uses its last day. */
	day: number;
	/** For `day`, when it lands on a weekend or public holiday: stay, or move to the working day before or after. */
	shift: 'none' | 'before' | 'after';
}

export const DEFAULT_RULE: PayRule = { kind: 'day', day: 1, shift: 'none' };

/** True when months are plain calendar months. */
export const isCalendar = (r: PayRule) => r.kind === 'day' && r.day === 1 && r.shift === 'none';

/** A stored or submitted rule made safe; anything unusable becomes the default. */
export function cleanRule(v: unknown): PayRule {
	let o: unknown = v;
	if (typeof v === 'string') {
		try {
			o = JSON.parse(v);
		} catch {
			return DEFAULT_RULE;
		}
	}
	if (!o || typeof o !== 'object') return DEFAULT_RULE;
	const { kind, day, shift } = o as Record<string, unknown>;
	if (kind === 'first' || kind === 'last') return { kind, day: 1, shift: 'none' };
	const n = Number(day);
	if (kind !== 'day' || !Number.isInteger(n) || n < 1 || n > 31) return DEFAULT_RULE;
	return { kind: 'day', day: n, shift: shift === 'before' || shift === 'after' ? shift : 'none' };
}

// Singapore public holidays, from the Ministry of Manpower's lists on data.gov.sg
// (2025 to 2027) and its 2024 list, including the Monday observed when one falls
// on a Sunday. For any other year only weekends count as non-working days, so add
// each new year's list here when MOM publishes it (around June of the year before).
const HOLIDAYS = new Set([
	'2024-01-01', '2024-02-10', '2024-02-11', '2024-02-12', '2024-03-29', '2024-04-10', '2024-05-01', '2024-05-22', '2024-06-17',
	'2024-08-09', '2024-10-31', '2024-12-25',
	'2025-01-01', '2025-01-29', '2025-01-30', '2025-03-31', '2025-04-18', '2025-05-01', '2025-05-03', '2025-05-12', '2025-06-07',
	'2025-08-09', '2025-10-20', '2025-12-25',
	'2026-01-01', '2026-02-17', '2026-02-18', '2026-03-21', '2026-04-03', '2026-05-01', '2026-05-27', '2026-05-31', '2026-06-01',
	'2026-08-09', '2026-08-10', '2026-11-08', '2026-11-09', '2026-12-25',
	'2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-03-10', '2027-03-26', '2027-05-01', '2027-05-17', '2027-05-20',
	'2027-08-09', '2027-10-28', '2027-12-25'
]);

/** True when the list has that year's holidays. */
export const hasHolidays = (year: number): boolean => [...HOLIDAYS].some((d) => d.startsWith(`${year}-`));

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Monday to Friday and not a public holiday. `t` is midnight UTC of the date. */
export function isWorkingDay(t: number): boolean {
	const dow = new Date(t).getUTCDay();
	return dow !== 0 && dow !== 6 && !HOLIDAYS.has(iso(t));
}

/** Pay day in a calendar month (month counts from 0 and may run past 11), as midnight UTC of that date. */
function payDay(year: number, month: number, rule: PayRule): number {
	const first = Date.UTC(year, month, 1);
	const last = Date.UTC(year, month + 1, 0);
	let t: number;
	let step = 0;
	if (rule.kind === 'first') [t, step] = [first, DAY];
	else if (rule.kind === 'last') [t, step] = [last, -DAY];
	else {
		t = Math.min(Date.UTC(year, month, rule.day), last);
		step = rule.shift === 'before' ? -DAY : rule.shift === 'after' ? DAY : 0;
	}
	while (step && !isWorkingDay(t)) t += step;
	return t;
}

const parts = (month: string) => month.split('-').map(Number) as [number, number];
const key = (year: number, month: number) => {
	const d = new Date(Date.UTC(year, month, 1));
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** First and last day of the month "YYYY-MM", as "YYYY-MM-DD". */
export function monthDays(month: string, rule: PayRule): { first: string; last: string } {
	const [y, m] = parts(month);
	return { first: iso(payDay(y, m - 1, rule)), last: iso(payDay(y, m, rule) - DAY) };
}

/** The month a date ("YYYY-MM-DD") falls in: the latest one whose pay day is on or before it. */
export function monthOf(date: string, rule: PayRule): string {
	const [y, m] = parts(date.slice(0, 7));
	const t = Date.parse(`${date}T00:00:00Z`);
	// A moved pay day can sit just outside its calendar month, so look one month either side.
	for (let i = 1; i >= -2; i--) if (payDay(y, m - 1 + i, rule) <= t) return key(y, m - 1 + i);
	return key(y, m - 3);
}

/**
 * A month's name. A calendar month is "November 2026". Any other is named by
 * its dates, "25 Nov – 24 Dec", so there is no doubt which days it covers.
 */
export function monthLabel(month: string, rule: PayRule = DEFAULT_RULE): string {
	const [y, m] = parts(month);
	if (isCalendar(rule)) return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-SG', { month: 'long', year: 'numeric', timeZone: 'UTC' });
	const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleString('en-SG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
	const { first, last } = monthDays(month, rule);
	return `${short(first)} – ${short(last)}`;
}
