// The two emails Trail sends its owner: a summary every Monday morning and a
// nudge when the month's budget is nearly or fully used. Both go only to the
// owner's own address. Relative imports only: the cron in worker/index.ts
// bundles this file.
import { money } from '../format';
import { readPayRule, withPayRule } from './period';
import { categoryTotals, currentMonth, getSetting, monthRange, overallBudget, reviewCount, setSetting, spendBetween } from './ledger';

const SGT = 8 * 3_600_000;
const DAY = 86_400_000;

export interface Mail {
	subject: string;
	text: string;
}

export type Send = (mail: Mail) => Promise<void>;

/** The seven Singapore days ending yesterday, and the seven before them. */
export function lastWeek(now: Date): { start: string; end: string; prevStart: string } {
	const today = Math.floor((now.getTime() + SGT) / DAY) * DAY - SGT;
	return { start: new Date(today - 7 * DAY).toISOString(), end: new Date(today).toISOString(), prevStart: new Date(today - 14 * DAY).toISOString() };
}

export function weeklyMail(d: {
	spent: number;
	before: number;
	top: { name: string; total: number }[];
	toCheck: number;
	month: { spent: number; budget: number | null };
	site: string;
}): Mail {
	const lines = [`You spent ${money(d.spent, 'SGD')} last week.`];
	if (d.before > 0) {
		const pct = Math.round(((d.spent - d.before) / d.before) * 100);
		lines.push(pct === 0 ? 'About the same as the week before.' : `That is ${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than the week before (${money(d.before, 'SGD')}).`);
	}
	if (d.top.length) lines.push('', 'Where it went:', ...d.top.map((c) => `  ${c.name}: ${money(c.total, 'SGD')}`));
	lines.push('', d.month.budget ? `This month so far: ${money(d.month.spent, 'SGD')} of your ${money(d.month.budget, 'SGD')} budget.` : `This month so far: ${money(d.month.spent, 'SGD')}.`);
	if (d.toCheck) lines.push(`${d.toCheck} ${d.toCheck === 1 ? 'transaction is' : 'transactions are'} waiting in To check.`);
	lines.push('', d.site, '', 'Turn these emails off in Settings.');
	return { subject: `Trail: ${money(d.spent, 'SGD')} last week`, text: lines.join('\n') };
}

/** The budget mark (80 or 100) newly passed this month, or null. `sent` is the last mark emailed, as "YYYY-MM:80". */
export function budgetMark(spent: number, budget: number | null, month: string, sent: string | null): 80 | 100 | null {
	if (!budget) return null;
	const pct = (spent / budget) * 100;
	const mark = pct >= 100 ? 100 : pct >= 80 ? 80 : null;
	if (!mark) return null;
	const [sentMonth, sentMark] = (sent ?? '').split(':');
	return sentMonth === month && Number(sentMark) >= mark ? null : mark;
}

export function budgetMail(mark: 80 | 100, spent: number, budget: number, site: string): Mail {
	const text =
		mark === 100
			? `You have spent ${money(spent, 'SGD')} this month, past your ${money(budget, 'SGD')} budget.`
			: `You have spent ${money(spent, 'SGD')} this month, ${Math.round((spent / budget) * 100)}% of your ${money(budget, 'SGD')} budget.`;
	return { subject: mark === 100 ? 'Trail: over budget this month' : 'Trail: 80% of this month\'s budget used', text: `${text}\n\n${site}/budgets\n\nTurn these emails off in Settings.` };
}

/** Sends what is due for one person and records how it went. Their month starts on their own pay day. */
export async function runDigest(db: D1Database, site: string, send: Send, now = new Date()): Promise<string[]> {
	return withPayRule(await readPayRule(db), () => digestFor(db, site, send, now));
}

async function digestFor(db: D1Database, site: string, send: Send, now: Date): Promise<string[]> {
	if ((await getSetting(db, 'digest')) === '0') return [];
	const done: string[] = [];
	const attempt = async (what: string, mail: Mail) => {
		let error: string | null = null;
		try {
			await send(mail);
			done.push(what);
		} catch (err) {
			error = String(err instanceof Error ? err.message : err).slice(0, 200);
		}
		// Recording how it went is apart from sending: if this write fails, a sent email
		// still counts as sent, so it is not sent again tomorrow.
		await setSetting(db, 'digest_status', JSON.stringify(error === null ? { at: now.toISOString(), ok: true, what } : { at: now.toISOString(), ok: false, what, error })).catch((err) =>
			console.error('[digest] status not recorded', { kind: err instanceof Error ? err.name : typeof err })
		);
		return error === null;
	};

	const month = currentMonth(now);
	const { start, end } = monthRange(month);
	const [budget, monthSpent] = await Promise.all([overallBudget(db), spendBetween(db, start, end)]);

	const mark = budgetMark(monthSpent, budget, month, await getSetting(db, 'budget_alert'));
	if (mark && budget && (await attempt('budget alert', budgetMail(mark, monthSpent, budget, site)))) {
		await setSetting(db, 'budget_alert', `${month}:${mark}`);
	}

	// Monday morning in Singapore: the week that just ended.
	if (new Date(now.getTime() + SGT).getUTCDay() === 1) {
		const w = lastWeek(now);
		// Once a week: a job that runs twice on a Monday must not send it twice.
		if ((await getSetting(db, 'weekly_sent')) === w.end) return done;
		const [spent, before, cats, toCheck] = await Promise.all([
			spendBetween(db, w.start, w.end),
			spendBetween(db, w.prevStart, w.start),
			categoryTotals(db, w.start, w.end),
			reviewCount(db)
		]);
		const top = cats.filter((c) => c.currency === 'SGD').slice(0, 3);
		if (await attempt('weekly summary', weeklyMail({ spent, before, top, toCheck, month: { spent: monthSpent, budget }, site }))) {
			await setSetting(db, 'weekly_sent', w.end);
		}
	}
	return done;
}
