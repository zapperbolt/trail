import { totals } from '$lib/server/balances';
import {
	accountActivity,
	categoryBreakdown,
	chargesBetween,
	currentMonth,
	listHiddenRecurring,
	listManualRecurring,
	lastAlertAge,
	listMonth,
	monthSummary,
	overallBudget,
	spendBetween,
	incomeByCategory,
	listAllAccounts,
	monthRange
} from '$lib/server/ledger';
import {
	budgetLevel,
	comparisonRanges,
	dayAllowance,
	detectRecurring,
	withManual,
	withMarked,
	forecastSpend,
	monthProgress,
	safeToSpend,
	todayRange,
	upcoming,
	usualDay
} from '$lib/server/insights';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, platform }) => {
	const db = platform!.env.DB;
	const m = url.searchParams.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonth();
	const ranges = comparisonRanges(month);
	const now = new Date();
	const today = todayRange(now);
	const thisMonth = monthRange(currentMonth(now));
	const [summary, categories, sources, recent, ages, budget, prevSpend, spentToday, history, hidden, manual, accounts, activity] = await Promise.all([
		monthSummary(db, month),
		categoryBreakdown(db, month),
		incomeByCategory(db, month),
		listMonth(db, month),
		lastAlertAge(db),
		overallBudget(db),
		spendBetween(db, ranges.prev.start, ranges.prev.end),
		spendBetween(db, today.start, today.end),
		chargesBetween(db, new Date(now.getTime() - 400 * 86_400_000).toISOString(), now.toISOString()),
		listHiddenRecurring(db),
		listManualRecurring(db),
		listAllAccounts(db),
		accountActivity(db, thisMonth.start, thisMonth.end)
	]);
	const spent = summary.find((s) => s.currency === 'SGD')?.spend ?? 0;
	const progress = monthProgress(month, now);
	const isNow = progress.state === 'current';
	const hiddenKeys = new Set(hidden.map((h) => h.key));
	const recurring = withManual(withMarked(detectRecurring(history, now), history, now).filter((r) => !hiddenKeys.has(r.key)), manual, now);
	// Someone with nothing yet is shown how to get their alerts flowing.
	let setup: { inbox: string; link: string | null } | null = null;
	if (recent.length === 0) {
		const [any, verify] = await Promise.all([
			db.prepare('SELECT (SELECT COUNT(*) FROM transactions) + (SELECT COUNT(*) FROM raw_emails) AS n').first<{ n: number }>(),
			db.prepare(`SELECT value FROM settings WHERE key = 'gmail_verification'`).first<{ value: string }>()
		]);
		if ((any?.n ?? 0) === 0) {
			let link: string | null = null;
			try {
				link = verify ? ((JSON.parse(verify.value).text as string).match(/https:\/\/mail-settings\.google\.com\/mail\/vf-[^\s<>"]+/)?.[0] ?? null) : null;
			} catch {
				/* no link yet */
			}
			setup = { inbox: platform!.env.INBOX_ADDRESS, link };
		}
	}
	return {
		setup,
		// Today and the week ahead only make sense on the current month.
		today: isNow
			? {
					spent: spentToday,
					allowance: budget ? dayAllowance(budget, spent, spentToday, progress) : null,
					usual: usualDay(spent, spentToday, progress)
				}
			: null,
		comingUp: isNow
			? upcoming(recurring, now, 7)
					.slice(0, 4)
					.map((r) => ({ key: r.key, name: r.name, amount: r.amount, inDays: r.inDays }))
			: [],
		month,
		summary,
		// What you have right now, whichever month is shown.
		held: totals(accounts, activity),
		categories,
		sources,
		recent: recent.slice(0, 8),
		ages,
		prevSpend,
		pace: {
			state: progress.state,
			forecast: forecastSpend(spent, progress),
			budget,
			level: budget ? budgetLevel(spent, budget) : null,
			safe: budget ? safeToSpend(budget, spent, progress) : null
		}
	};
};
