import { fail } from '@sveltejs/kit';
import { budgetLevel, forecastSpend, goalPace, monthProgress, safeToSpend } from '$lib/server/insights';
import { addGoal, addToGoal, deleteGoal, listGoals } from '$lib/server/ledger';
import {
	categoryTotals,
	currentMonth,
	listBudgets,
	listCategories,
	monthRange,
	overallBudget,
	setBudget,
	setOverallBudget,
	spendBetween
} from '$lib/server/ledger';
import { toMinor } from '$lib/server/parse/currency';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, platform }) => {
	const db = platform!.env.DB;
	const m = url.searchParams.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonth();
	const { start, end } = monthRange(month);
	const [categories, budgets, totals, overall, spent] = await Promise.all([
		listCategories(db),
		listBudgets(db),
		categoryTotals(db, start, end),
		overallBudget(db),
		spendBetween(db, start, end)
	]);
	const progress = monthProgress(month);
	const budgetBy = new Map(budgets.map((b) => [b.category_id, b.amount_minor]));
	const spentBy = new Map(totals.filter((t) => t.currency === 'SGD').map((t) => [t.id, t.total]));
	const rows = categories
		.filter((c) => c.kind !== 'income')
		.map((c) => {
			const budget = budgetBy.get(c.id) ?? null;
			const used = spentBy.get(c.id) ?? 0;
			return { id: c.id, name: c.name, budget, spent: used, level: budget ? budgetLevel(used, budget) : null };
		})
		.sort((a, b) => Number(b.budget !== null) - Number(a.budget !== null) || b.spent - a.spent);
	const goals = (await listGoals(platform!.env.DB)).map((g) => ({ ...g, pace: goalPace(g.target_minor, g.saved_minor, g.target_date) }));
	return {
		goals,
		month,
		state: progress.state,
		remainingDays: progress.remaining,
		spent,
		overall,
		level: overall ? budgetLevel(spent, overall) : null,
		safe: overall ? safeToSpend(overall, spent, progress) : null,
		forecast: forecastSpend(spent, progress),
		rows,
		allocated: budgets.reduce((s, b) => s + b.amount_minor, 0)
	};
};

/** Blank clears the budget; anything else must be a positive SGD amount. */
function readAmount(raw: FormDataEntryValue | null): { error: string } | { value: number | null } {
	const s = String(raw ?? '').trim();
	if (!s) return { value: null };
	const minor = toMinor(s, 'SGD');
	return minor === null ? { error: 'Enter a positive amount, like 1500 or 1500.00.' } : { value: minor };
}

export const actions: Actions = {
	addGoal: async ({ request, platform }) => {
		const f = await request.formData();
		const name = String(f.get('name') ?? '').trim().slice(0, 60);
		const target = toMinor(String(f.get('target') ?? ''), 'SGD');
		const date = String(f.get('date') ?? '');
		if (!name) return fail(400, { goalError: 'Give the goal a name.' });
		if (target === null) return fail(400, { goalError: 'Enter how much, like 2000.' });
		if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) return fail(400, { goalError: 'Choose a date, or leave it empty.' });
		await addGoal(platform!.env.DB, name, target, date || null);
		return { ok: true };
	},
	saveToGoal: async ({ request, platform }) => {
		const f = await request.formData();
		const id = Number(f.get('id'));
		const amount = toMinor(String(f.get('amount') ?? ''), 'SGD');
		if (!Number.isInteger(id) || amount === null) return fail(400, { goalError: 'Enter an amount, like 50.', goalId: id });
		await addToGoal(platform!.env.DB, id, f.get('way') === 'out' ? -amount : amount);
		return { ok: true };
	},
	deleteGoal: async ({ request, platform }) => {
		const id = Number((await request.formData()).get('id'));
		if (Number.isInteger(id)) await deleteGoal(platform!.env.DB, id);
		return { ok: true };
	},
	setOverall: async ({ request, platform }) => {
		const a = readAmount((await request.formData()).get('amount'));
		if ('error' in a) return fail(400, { error: a.error, errorFor: 0 });
		await setOverallBudget(platform!.env.DB, a.value);
		return { ok: true };
	},
	setCategory: async ({ request, platform }) => {
		const f = await request.formData();
		const id = Number(f.get('category_id'));
		if (!Number.isInteger(id)) return fail(400, { error: 'Pick a category.', errorFor: 0 });
		const a = readAmount(f.get('amount'));
		if ('error' in a) return fail(400, { error: a.error, errorFor: id });
		await setBudget(platform!.env.DB, id, a.value);
		return { ok: true };
	}
};
