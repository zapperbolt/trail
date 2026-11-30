// Pure calculations behind budgets, insights, recurring charges and match
// suggestions. No database access here, so everything is unit-tested.
import { money } from '../format';
import { monthRange, shiftMonth } from './ledger';

const DAY = 86_400_000;
const SGT = 8 * 3_600_000;

// ---- Month progress, forecast and safe-to-spend ----

export interface MonthProgress {
	daysInMonth: number;
	/** Days counted so far, including today. 0 for a future month. */
	elapsed: number;
	/** Days left, including today. 0 for a past month. */
	remaining: number;
	state: 'past' | 'current' | 'future';
}

export function monthProgress(month: string, now = new Date()): MonthProgress {
	// Worked from the month's own bounds, so it follows whatever day the month starts on.
	const range = monthRange(month);
	const start = Date.parse(range.start);
	const end = Date.parse(range.end);
	const daysInMonth = Math.round((end - start) / DAY);
	if (now.getTime() >= end) return { daysInMonth, elapsed: daysInMonth, remaining: 0, state: 'past' };
	if (now.getTime() < start) return { daysInMonth, elapsed: 0, remaining: daysInMonth, state: 'future' };
	const day = Math.floor((now.getTime() - start) / DAY) + 1;
	return { daysInMonth, elapsed: day, remaining: daysInMonth - day + 1, state: 'current' };
}

/** Month-end spend if the rest of the month goes like the days so far. */
export function forecastSpend(spent: number, p: MonthProgress): number {
	if (p.state !== 'current' || p.elapsed === 0) return spent;
	return Math.round((spent / p.elapsed) * p.daysInMonth);
}

/** What can be spent per day, today included, and still land on the budget. */
export function safeToSpend(budget: number, spent: number, p: MonthProgress): number | null {
	if (p.state !== 'current' || p.remaining === 0) return null;
	return Math.max(0, Math.floor((budget - spent) / p.remaining));
}

export type BudgetLevel = 'ok' | 'half' | 'warn' | 'over';

/** Alert levels at 50%, 80% and 100% of a budget. */
export function budgetLevel(spent: number, budget: number): { pct: number; level: BudgetLevel } {
	const pct = budget > 0 ? Math.round((spent / budget) * 100) : 0;
	const level: BudgetLevel = pct >= 100 ? 'over' : pct >= 80 ? 'warn' : pct >= 50 ? 'half' : 'ok';
	return { pct, level };
}

// ---- Merchant names ----

/** Folds "GRAB*A-7XK2 12345" and "Grab* a-9PQ1" style names onto one key. */
export function merchantKey(name: string | null): string {
	if (!name) return '';
	return name
		.toLowerCase()
		.replace(/[^a-z0-9 ]+/g, ' ')
		.replace(/\b[a-z]*\d[a-z0-9]*\b/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

// ---- Recurring charges ----

export interface Charge {
	id: number;
	counterparty: string | null;
	amount_minor: number;
	occurred_at: string;
}

export type Cadence = 'weekly' | 'monthly' | 'yearly';

export interface Recurring {
	key: string;
	name: string;
	cadence: Cadence;
	/** Latest charge. */
	amount: number;
	/** Monthly equivalent of the latest charge. */
	monthly: number;
	count: number;
	last: string;
	next: string;
	lastId: number;
	/** Set when the latest charge is clearly above the earlier ones. */
	hike: { from: number; to: number; pct: number } | null;
	/** Set on one the owner added by hand. */
	manualId?: number;
}

const CADENCES: { cadence: Cadence; days: number; tolerance: number; minCharges: number; perMonth: number }[] = [
	{ cadence: 'weekly', days: 7, tolerance: 1.5, minCharges: 4, perMonth: 52 / 12 },
	{ cadence: 'monthly', days: 30.4, tolerance: 4, minCharges: 3, perMonth: 1 },
	{ cadence: 'yearly', days: 365, tolerance: 10, minCharges: 2, perMonth: 1 / 12 }
];

function median(xs: number[]): number {
	const s = [...xs].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Finds charges that repeat on a steady rhythm for a steady amount: same
 * merchant, evenly spaced, and most amounts within 25% of the usual one.
 * A series that has stopped (no charge for 1.5 cycles) is left out.
 */
export function detectRecurring(charges: Charge[], now = new Date()): Recurring[] {
	const groups = new Map<string, Charge[]>();
	for (const c of charges) {
		const key = merchantKey(c.counterparty);
		if (!key) continue;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key)!.push(c);
	}

	const out: Recurring[] = [];
	for (const [key, list] of groups) {
		list.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
		if (list.length < 2) continue;
		const gaps: number[] = [];
		for (let i = 1; i < list.length; i++) {
			gaps.push((Date.parse(list[i].occurred_at) - Date.parse(list[i - 1].occurred_at)) / DAY);
		}
		const typical = median(gaps);
		const fit = CADENCES.find((c) => Math.abs(typical - c.days) <= c.tolerance);
		if (!fit || list.length < fit.minCharges) continue;

		const steadyGaps = gaps.filter((g) => Math.abs(g - fit.days) <= fit.tolerance * 1.5).length;
		if (steadyGaps / gaps.length < 0.6) continue;

		const amounts = list.map((c) => c.amount_minor);
		const usual = median(amounts);
		const steadyAmounts = amounts.filter((a) => Math.abs(a - usual) <= usual * 0.25).length;
		if (steadyAmounts / amounts.length < 0.6) continue;

		const latest = list[list.length - 1];
		const sinceLast = (now.getTime() - Date.parse(latest.occurred_at)) / DAY;
		if (sinceLast > fit.days * 1.5) continue;

		// A price rise only means something when the earlier charges were flat;
		// a utility bill that moves every month is not a hike.
		const earlier = amounts.slice(0, -1);
		const before = median(earlier);
		const wasFlat = earlier.every((a) => Math.abs(a - before) <= before * 0.03);
		const rise = latest.amount_minor - before;
		const hike =
			wasFlat && rise >= 50 && rise >= before * 0.05
				? { from: Math.round(before), to: latest.amount_minor, pct: Math.round((rise / before) * 100) }
				: null;

		out.push({
			key,
			name: latest.counterparty ?? key,
			cadence: fit.cadence,
			amount: latest.amount_minor,
			monthly: Math.round(latest.amount_minor * fit.perMonth),
			count: list.length,
			last: latest.occurred_at,
			next: new Date(Date.parse(latest.occurred_at) + Math.round(typical) * DAY).toISOString(),
			lastId: latest.id,
			hike
		});
	}
	return out.sort((a, b) => b.monthly - a.monthly);
}

/**
 * Repeating charges expected within `days` from now, soonest first. A charge
 * that is a little late still counts as due, since its date is an estimate.
 */
export function upcoming(recurring: Recurring[], now = new Date(), days = 30): (Recurring & { inDays: number })[] {
	const today = Math.floor((now.getTime() + SGT) / DAY);
	return recurring
		.map((r) => ({ ...r, inDays: Math.max(0, Math.floor((Date.parse(r.next) + SGT) / DAY) - today) }))
		.filter((r) => r.inDays <= days)
		.sort((a, b) => a.inDays - b.inDays || b.amount - a.amount);
}

/** The first day on or after `today` that a charge anchored on `anchor` falls on. Both "YYYY-MM-DD". */
export function nextOccurrence(anchor: string, cadence: Cadence, today: string): string {
	const [y, m, d] = anchor.split('-').map(Number);
	const at = (n: number) => {
		if (cadence === 'weekly') return new Date(Date.UTC(y, m - 1, d + 7 * n));
		const months = cadence === 'monthly' ? n : 12 * n;
		// The 31st in a short month is charged on its last day.
		const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
		return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)));
	};
	const gap = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / DAY;
	let n = Math.max(0, Math.floor(gap / (cadence === 'weekly' ? 7 : cadence === 'monthly' ? 31 : 366)));
	while (at(n).toISOString().slice(0, 10) < today) n++;
	return at(n).toISOString().slice(0, 10);
}

/**
 * Adds charges the owner filed under a "Subscriptions" category, even when
 * there are too few of them for a rhythm to show. One charge is taken as
 * monthly; with more, the usual gap between them decides.
 */
export function withMarked(
	detected: Recurring[],
	charges: { id: number; counterparty: string | null; amount_minor: number; occurred_at: string; marked?: number }[],
	now = new Date()
): Recurring[] {
	const today = new Date(now.getTime() + SGT).toISOString().slice(0, 10);
	const groups = new Map<string, typeof charges>();
	for (const c of charges) {
		const key = c.marked ? merchantKey(c.counterparty) : '';
		if (!key) continue;
		groups.set(key, [...(groups.get(key) ?? []), c]);
	}
	const have = new Set(detected.map((d) => d.key));
	const extra: Recurring[] = [];
	for (const [key, list] of groups) {
		if (have.has(key)) continue;
		const sorted = [...list].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
		const last = sorted[sorted.length - 1];
		const gaps = sorted.slice(1).map((c, i) => (Date.parse(c.occurred_at) - Date.parse(sorted[i].occurred_at)) / DAY);
		const gap = gaps.length ? median(gaps) : 30;
		const cadence: Cadence = gap < 10 ? 'weekly' : gap > 300 ? 'yearly' : 'monthly';
		const lastDay = new Date(Date.parse(last.occurred_at) + SGT).toISOString().slice(0, 10);
		extra.push({
			key,
			name: last.counterparty ?? 'Subscription',
			cadence,
			amount: last.amount_minor,
			monthly: Math.round(last.amount_minor * CADENCES.find((c) => c.cadence === cadence)!.perMonth),
			count: sorted.length,
			last: last.occurred_at,
			next: `${nextOccurrence(lastDay, cadence, today)}T04:00:00.000Z`,
			lastId: last.id,
			hike: null
		});
	}
	return [...detected, ...extra];
}

/**
 * Adds the owner's own subscriptions to the ones worked out from charges. One
 * added by hand replaces a detected one of the same name.
 */
export function withManual(
	detected: Recurring[],
	manual: { id: number; name: string; amount_minor: number; cadence: Cadence; anchor_date: string }[],
	now = new Date()
): Recurring[] {
	const today = new Date(now.getTime() + SGT).toISOString().slice(0, 10);
	const own = manual.map((m): Recurring => {
		const next = nextOccurrence(m.anchor_date, m.cadence, today);
		return {
			key: `manual:${m.id}`,
			name: m.name,
			cadence: m.cadence,
			amount: m.amount_minor,
			monthly: Math.round(m.amount_minor * CADENCES.find((c) => c.cadence === m.cadence)!.perMonth),
			count: 0,
			last: '',
			// Noon in Singapore on the day.
			next: `${next}T04:00:00.000Z`,
			lastId: 0,
			hike: null,
			manualId: m.id
		};
	});
	// "Netflix" added by hand stands in for a detected "NETFLIX.COM SINGAPORE".
	const names = manual.map((m) => merchantKey(m.name)).filter(Boolean);
	const same = (a: string, b: string) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
	return [...own, ...detected.filter((d) => !names.some((n) => same(d.key, n)))];
}

/**
 * What a goal needs each month to be reached by its date. Null when it has no
 * date or is already reached. The month the date falls in counts as one.
 */
export function goalPace(target: number, saved: number, targetDate: string | null, now = new Date()): { months: number; monthly: number } | null {
	const left = target - saved;
	if (!targetDate || left <= 0) return null;
	const today = new Date(now.getTime() + SGT).toISOString().slice(0, 10);
	const months = Math.max(1, (Number(targetDate.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(targetDate.slice(5, 7)) - Number(today.slice(5, 7)) + (targetDate.slice(8) >= today.slice(8) ? 1 : 0));
	return { months, monthly: Math.ceil(left / months) };
}

/**
 * What the owner had at the end of each of the last `days` days, oldest first,
 * worked back from what they have now and each day's money in less money out.
 */
export function balanceSeries(totalNow: number, nets: { day: string; net: number }[], now = new Date(), days = 30): { day: string; balance: number }[] {
	const byDay = new Map(nets.map((n) => [n.day, n.net]));
	const out: { day: string; balance: number }[] = [];
	let balance = totalNow;
	for (let i = 0; i < days; i++) {
		const day = new Date(now.getTime() + SGT - i * DAY).toISOString().slice(0, 10);
		out.push({ day, balance });
		balance -= byDay.get(day) ?? 0;
	}
	return out.reverse();
}

// ---- Today ----

/**
 * Today against a daily allowance: what is left of the budget this morning,
 * spread over the days that remain. `left` goes negative once today is over.
 */
export function dayAllowance(budget: number, spentThisMonth: number, spentToday: number, p: MonthProgress) {
	if (p.state !== 'current' || p.remaining === 0) return null;
	const allowance = Math.max(0, Math.floor((budget - (spentThisMonth - spentToday)) / p.remaining));
	return { allowance, left: allowance - spentToday };
}

/** Average spend per day on the days of this month before today. */
export function usualDay(spentThisMonth: number, spentToday: number, p: MonthProgress): number | null {
	if (p.state !== 'current' || p.elapsed < 4) return null;
	return Math.round((spentThisMonth - spentToday) / (p.elapsed - 1));
}

/** Start and end instants of the Singapore day containing `now`. */
export function todayRange(now = new Date()): { start: string; end: string } {
	const start = Math.floor((now.getTime() + SGT) / DAY) * DAY - SGT;
	return { start: new Date(start).toISOString(), end: new Date(start + DAY).toISOString() };
}

// ---- Match suggestions ----

export interface MatchRow {
	id: number;
	direction: string | null;
	amount_minor: number | null;
	currency: string | null;
	counterparty: string | null;
	occurred_at: string;
	account_id: number | null;
	transfer_group_id: number | null;
	refund_of_id: number | null;
}

export interface Pair {
	kind: 'transfer' | 'refund' | 'double';
	a: number;
	b: number;
}

const pairKey = (kind: string, a: number, b: number) => `${kind}:${Math.min(a, b)}:${Math.max(a, b)}`;

/** Lookup for pairs the owner already said no to. */
export function dismissedSet(rows: { kind: string; a_id: number; b_id: number }[]): Set<string> {
	return new Set(rows.map((r) => pairKey(r.kind, r.a_id, r.b_id)));
}

/**
 * The same charge twice: same merchant, amount and currency within five
 * minutes. Two real purchases can look like this, so it is only a suggestion.
 */
export function findDoubleCharges(rows: MatchRow[], dismissed = new Set<string>()): Pair[] {
	const debits = rows
		.filter((r) => r.direction === 'debit' && r.amount_minor !== null && merchantKey(r.counterparty))
		.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
	const out: Pair[] = [];
	const used = new Set<number>();
	for (let i = 0; i < debits.length; i++) {
		const a = debits[i];
		if (used.has(a.id)) continue;
		for (let j = i + 1; j < debits.length; j++) {
			const b = debits[j];
			if (Date.parse(b.occurred_at) - Date.parse(a.occurred_at) > 5 * 60_000) break;
			if (used.has(b.id)) continue;
			if (
				a.amount_minor === b.amount_minor &&
				a.currency === b.currency &&
				merchantKey(a.counterparty) === merchantKey(b.counterparty) &&
				!dismissed.has(pairKey('double', a.id, b.id))
			) {
				out.push({ kind: 'double', a: a.id, b: b.id });
				used.add(a.id).add(b.id);
				break;
			}
		}
	}
	return out;
}

/**
 * Money leaving one of your accounts and the same amount arriving within a
 * day looks like a move between your own accounts. `a` is the money out.
 */
export function suggestTransfers(rows: MatchRow[], dismissed = new Set<string>()): Pair[] {
	const open = rows.filter((r) => r.amount_minor !== null && r.transfer_group_id === null);
	const outs = open.filter((r) => r.direction === 'debit');
	const ins = open.filter((r) => r.direction === 'credit');
	const taken = new Set<number>();
	const pairs: Pair[] = [];
	for (const o of outs) {
		let best: MatchRow | null = null;
		let bestGap = Infinity;
		for (const i of ins) {
			if (taken.has(i.id) || i.amount_minor !== o.amount_minor || i.currency !== o.currency) continue;
			// Two alerts about the same account are not a move between accounts.
			if (o.account_id !== null && o.account_id === i.account_id) continue;
			if (dismissed.has(pairKey('transfer', o.id, i.id))) continue;
			const gap = Math.abs(Date.parse(i.occurred_at) - Date.parse(o.occurred_at));
			if (gap <= DAY && gap < bestGap) {
				best = i;
				bestGap = gap;
			}
		}
		if (best) {
			taken.add(best.id);
			pairs.push({ kind: 'transfer', a: o.id, b: best.id });
		}
	}
	return pairs;
}

/**
 * Money back from a merchant you paid in the last 90 days. `a` is the original
 * spend, `b` the money back. An exact amount wins over a part refund.
 */
export function suggestRefunds(rows: MatchRow[], dismissed = new Set<string>()): Pair[] {
	const debits = rows.filter((r) => r.direction === 'debit' && r.amount_minor !== null);
	const backs = rows.filter(
		(r) => (r.direction === 'refund' || r.direction === 'credit') && r.amount_minor !== null && r.refund_of_id === null
	);
	const pairs: Pair[] = [];
	for (const back of backs) {
		const key = merchantKey(back.counterparty);
		if (!key) continue;
		const when = Date.parse(back.occurred_at);
		const candidates = debits.filter((d) => {
			const gap = when - Date.parse(d.occurred_at);
			return (
				merchantKey(d.counterparty) === key &&
				d.currency === back.currency &&
				d.amount_minor! >= back.amount_minor! &&
				gap > 0 &&
				gap <= 90 * DAY &&
				!dismissed.has(pairKey('refund', d.id, back.id))
			);
		});
		if (!candidates.length) continue;
		candidates.sort((x, y) => {
			const exact = Number(y.amount_minor === back.amount_minor) - Number(x.amount_minor === back.amount_minor);
			return exact || y.occurred_at.localeCompare(x.occurred_at);
		});
		pairs.push({ kind: 'refund', a: candidates[0].id, b: back.id });
	}
	return pairs;
}

// ---- Plain-language insights ----

interface CategoryTotal {
	name: string;
	total: number;
}

export interface Leak {
	name: string;
	count: number;
	total: number;
}

/** Merchants with four or more buys of S$20 or less: small spends that add up. */
export function findLeaks(charges: Charge[]): Leak[] {
	const groups = new Map<string, Leak>();
	for (const c of charges) {
		if (c.amount_minor > 2000) continue;
		const key = merchantKey(c.counterparty);
		if (!key) continue;
		// Show "GRAB" rather than "GRAB*A-82XK": drop the per-charge reference.
		const g = groups.get(key) ?? { name: c.counterparty!.replace(/[*#].*$/, '').trim() || c.counterparty!, count: 0, total: 0 };
		g.count++;
		g.total += c.amount_minor;
		groups.set(key, g);
	}
	return [...groups.values()].filter((g) => g.count >= 4).sort((a, b) => b.total - a.total);
}

export interface InsightInput {
	/** Spend so far this month and at the same day last month (SGD minor). */
	spend: number;
	prevSpend: number;
	categories: CategoryTotal[];
	prevCategories: CategoryTotal[];
	leaks: Leak[];
	recurring: Recurring[];
	doubles: number;
}

export interface Insight {
	tone: 'up' | 'down' | 'note';
	text: string;
}

const sgd = (minor: number) => money(minor, 'SGD');

export function buildInsights(i: InsightInput): Insight[] {
	const out: Insight[] = [];

	if (i.prevSpend > 0 && i.spend > 0) {
		const pct = Math.round(((i.spend - i.prevSpend) / i.prevSpend) * 100);
		if (Math.abs(pct) >= 5) {
			out.push({
				tone: pct > 0 ? 'up' : 'down',
				text: `Spending is ${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% on the same point last month (${sgd(i.spend)} against ${sgd(i.prevSpend)}).`
			});
		}
	}

	const prev = new Map(i.prevCategories.map((c) => [c.name, c.total]));
	const moves = i.categories
		.map((c) => ({ name: c.name, now: c.total, before: prev.get(c.name) ?? 0 }))
		.filter((c) => c.before > 0 && Math.abs(c.now - c.before) >= 2000 && Math.abs(c.now - c.before) / c.before >= 0.2)
		.sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before))
		.slice(0, 3);
	for (const c of moves) {
		const pct = Math.round(((c.now - c.before) / c.before) * 100);
		out.push({
			tone: pct > 0 ? 'up' : 'down',
			text: `${c.name} is ${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% (${sgd(c.now)} against ${sgd(c.before)}).`
		});
	}

	for (const h of i.recurring.filter((r) => r.hike)) {
		out.push({ tone: 'up', text: `${h.name} went up from ${sgd(h.hike!.from)} to ${sgd(h.hike!.to)}.` });
	}

	for (const l of i.leaks.slice(0, 2)) {
		out.push({ tone: 'note', text: `${l.count} small buys at ${l.name} add up to ${sgd(l.total)}.` });
	}

	if (i.recurring.length) {
		const monthly = i.recurring.reduce((s, r) => s + r.monthly, 0);
		out.push({
			tone: 'note',
			text: `${i.recurring.length} repeating ${i.recurring.length === 1 ? 'charge costs' : 'charges cost'} about ${sgd(monthly)} a month.`
		});
	}

	if (i.doubles > 0) {
		out.push({
			tone: 'up',
			text: `${i.doubles} possible double ${i.doubles === 1 ? 'charge' : 'charges'} to look at.`
		});
	}

	return out;
}

// ---- CSV ----

/** One CSV cell. Text that a spreadsheet would run as a formula is defused. */
export function csvCell(value: string | number | null): string {
	if (value === null) return '';
	let s = String(value);
	// Plain numbers such as "-12.50" are safe; other text starting with a
	// formula character is not.
	if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: (string | number | null)[][]): string {
	return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---- Comparing with last month ----

/**
 * This month so far against last month up to the same point, so a half-done
 * month is not compared with a whole one. Past months compare in full.
 */
export function comparisonRanges(month: string, now = new Date()) {
	const cur = monthRange(month);
	const prev = monthRange(shiftMonth(month, -1));
	if (monthProgress(month, now).state !== 'current') return { cur, prev };
	const offset = now.getTime() - Date.parse(cur.start);
	const prevEnd = new Date(Math.min(Date.parse(prev.start) + offset, Date.parse(prev.end))).toISOString();
	return { cur, prev: { start: prev.start, end: prevEnd } };
}
