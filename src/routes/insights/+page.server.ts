import {
	buildInsights,
	comparisonRanges,
	detectRecurring,
	withManual,
	withMarked,
	dismissedSet,
	findDoubleCharges,
	findLeaks
} from '$lib/server/insights';
import {
	categoryTotals,
	chargesBetween,
	currentMonth,
	listDismissed,
	listHiddenRecurring,
	listManualRecurring,
	matchCandidates,
	monthRange,
	monthSummary,
	monthlyTrend,
	spendBetween,
	topMerchants
} from '$lib/server/ledger';
import type { PageServerLoad } from './$types';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PARTS = [
	{ label: 'Morning', hint: '5am to 11am', from: 5, to: 11 },
	{ label: 'Midday', hint: '11am to 5pm', from: 11, to: 17 },
	{ label: 'Evening', hint: '5pm to 10pm', from: 17, to: 22 },
	{ label: 'Night', hint: '10pm to 5am', from: 22, to: 29 }
];

export const load: PageServerLoad = async ({ url, platform }) => {
	const db = platform!.env.DB;
	const m = url.searchParams.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonth();
	const now = new Date();
	const { cur, prev } = comparisonRanges(month, now);
	const yearAgo = new Date(now.getTime() - 400 * 86_400_000).toISOString();

	const [summary, trend, cats, prevCats, spend, prevSpend, charges, history, merchants, candidates, dismissed, hidden, manual] = await Promise.all([
		monthSummary(db, month),
		monthlyTrend(db, month, 6),
		categoryTotals(db, cur.start, cur.end),
		categoryTotals(db, prev.start, prev.end),
		spendBetween(db, cur.start, cur.end),
		spendBetween(db, prev.start, prev.end),
		chargesBetween(db, cur.start, cur.end),
		chargesBetween(db, yearAgo, now.toISOString()),
		topMerchants(db, month),
		matchCandidates(db, 30),
		listDismissed(db),
		listHiddenRecurring(db),
		listManualRecurring(db)
	]);

	const sgdOnly = (rows: typeof cats) => rows.filter((c) => c.currency === 'SGD').map((c) => ({ id: c.id, name: c.name, total: c.total }));
	const categories = sgdOnly(cats);
	const prevCategories = sgdOnly(prevCats);
	const hiddenKeys = new Set(hidden.map((h) => h.key));
	const recurring = withManual(withMarked(detectRecurring(history, now), history, now).filter((r) => !hiddenKeys.has(r.key)), manual, now);
	const leaks = findLeaks(charges);
	const doubles = findDoubleCharges(candidates, dismissedSet(dismissed)).length;

	// When the money goes, Singapore time. A weekday's figure is its average, so a month
	// with five Mondays does not make Mondays look expensive.
	const SGT = 8 * 3_600_000;
	const range = monthRange(month);
	const until = Math.min(Date.parse(range.end), now.getTime());
	const dayCount = [0, 0, 0, 0, 0, 0, 0];
	for (let t = Date.parse(range.start); t < until; t += 86_400_000) dayCount[(new Date(t + SGT).getUTCDay() + 6) % 7]++;
	const weekdays = WEEKDAYS.map((label) => ({ label, total: 0, average: 0 }));
	// Time of day only means something where the time is real, which a statement entry's is not.
	const parts = PARTS.map((p) => ({ label: p.label, hint: p.hint, total: 0 }));
	let timed = 0;
	for (const c of charges) {
		const sgt = new Date(Date.parse(c.occurred_at) + SGT);
		weekdays[(sgt.getUTCDay() + 6) % 7].total += c.amount_minor;
		if (!c.timed) continue;
		timed++;
		const h = sgt.getUTCHours() < 5 ? sgt.getUTCHours() + 24 : sgt.getUTCHours();
		parts[PARTS.findIndex((p) => h >= p.from && h < p.to)].total += c.amount_minor;
	}
	weekdays.forEach((d, i) => (d.average = dayCount[i] ? Math.round(d.total / dayCount[i]) : 0));

	const sgd = summary.find((s) => s.currency === 'SGD');
	const prevBy = new Map(prevCategories.map((c) => [c.name, c.total]));
	return {
		month,
		income: sgd?.income ?? 0,
		otherIn: sgd?.otherIn ?? 0,
		spend,
		prevSpend,
		trend,
		categories: categories.slice(0, 8).map((c) => ({ ...c, before: prevBy.get(c.name) ?? 0 })),
		merchants,
		recurring,
		recurringMonthly: recurring.reduce((s, r) => s + r.monthly, 0),
		leaks: leaks.slice(0, 5),
		weekdays,
		// Too few timed payments would only mislead.
		parts: timed >= 8 ? parts : [],
		timed,
		lines: buildInsights({ spend, prevSpend, categories, prevCategories, leaks, recurring, doubles })
	};
};
