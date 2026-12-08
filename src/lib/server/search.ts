import { toMinor } from './parse/currency';
import { currentMonth, monthRange, type Flow, type Search } from './ledger';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Start of a Singapore calendar day, as a UTC instant. */
const sgtDayStart = (day: string, addDays = 0) =>
	new Date(Date.parse(`${day}T00:00:00Z`) - 8 * 3_600_000 + addDays * 86_400_000).toISOString();

export interface SearchParams {
	month: string;
	/** 'month' follows the month switcher; 'range' and 'all' ignore it. */
	scope: 'month' | 'range' | 'all';
	from: string;
	to: string;
	min: string;
	max: string;
	search: Search;
	/** True when anything beyond month and flow is set. */
	filtered: boolean;
}

/**
 * Reads the Activity filters from the URL. With no dates, a text search looks
 * at all time; otherwise the list follows the month switcher.
 */
export function readSearch(url: URL): SearchParams {
	const p = url.searchParams;
	const m = p.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonth();
	const f = p.get('f');
	const flow: Flow = f === 'in' || f === 'out' ? f : 'all';
	const q = (p.get('q') ?? '').trim().slice(0, 80);
	// A day that is not on the calendar (2026-13-01) is dropped, like one in the wrong shape.
	const day = (v: string | null) => (v && DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : '');
	const from = day(p.get('from'));
	const to = day(p.get('to'));
	const cat = p.get('cat') ?? '';
	const acc = p.get('acc') ?? '';
	const min = (p.get('min') ?? '').trim();
	const max = (p.get('max') ?? '').trim();

	let start: string | null;
	let end: string | null;
	let scope: SearchParams['scope'];
	if (from || to) {
		scope = 'range';
		start = from ? sgtDayStart(from) : null;
		end = to ? sgtDayStart(to, 1) : null;
	} else if (q) {
		scope = 'all';
		start = end = null;
	} else {
		scope = 'month';
		({ start, end } = monthRange(month));
	}

	const categoryId = cat === 'none' ? 'none' : /^\d+$/.test(cat) ? Number(cat) : null;
	const accountId = /^\d+$/.test(acc) ? Number(acc) : null;
	const minMinor = min ? toMinor(min, 'SGD') : null;
	const maxMinor = max ? toMinor(max, 'SGD') : null;

	return {
		month,
		scope,
		from,
		to,
		min: minMinor === null ? '' : min,
		max: maxMinor === null ? '' : max,
		search: { start, end, flow, q, categoryId, accountId, minMinor, maxMinor },
		filtered: !!(q || from || to || categoryId !== null || accountId !== null || minMinor !== null || maxMinor !== null)
	};
}
