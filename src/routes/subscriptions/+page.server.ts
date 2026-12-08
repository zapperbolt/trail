import { fail } from '@sveltejs/kit';
import { detectRecurring, merchantKey, upcoming, withManual, withMarked } from '$lib/server/insights';
import { toMinor } from '$lib/server/parse/currency';
import {
	addManualRecurring,
	chargesBetween,
	deleteManualRecurring,
	hideRecurring,
	listHiddenRecurring,
	listManualRecurring,
	unhideRecurring
} from '$lib/server/ledger';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform }) => {
	const db = platform!.env.DB;
	const now = new Date();
	const [history, hidden, manual] = await Promise.all([
		chargesBetween(db, new Date(now.getTime() - 400 * 86_400_000).toISOString(), now.toISOString()),
		listHiddenRecurring(db),
		listManualRecurring(db)
	]);
	const hiddenKeys = new Set(hidden.map((h) => h.key));
	const all = withManual(withMarked(detectRecurring(history, now), history, now).filter((r) => !hiddenKeys.has(r.key)), manual, now);
	// Every repeating charge has a next date, so "upcoming" over a long window
	// is the whole list in the order it will be charged.
	const items = upcoming(all, now, 400);
	const monthly = all.reduce((s, r) => s + r.monthly, 0);
	return {
		items,
		hidden,
		monthly,
		yearly: monthly * 12,
		// A weekly charge lands several times in 30 days; the others at most once.
		next30: items
			.filter((r) => r.inDays <= 30)
			.reduce((s, r) => s + r.amount * (r.cadence === 'weekly' ? Math.floor((30 - r.inDays) / 7) + 1 : 1), 0),
		hikes: all.filter((r) => r.hike).length,
		today: new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)
	};
};

export const actions: Actions = {
	add: async ({ request, platform }) => {
		const f = await request.formData();
		const name = String(f.get('name') ?? '').trim().slice(0, 60);
		const amount = toMinor(String(f.get('amount') ?? ''), 'SGD');
		const cadence = String(f.get('cadence') ?? '');
		const date = String(f.get('date') ?? '');
		if (!name) return fail(400, { addError: 'Give it a name.' });
		if (amount === null) return fail(400, { addError: 'Enter an amount, like 12.50.' });
		if (cadence !== 'weekly' && cadence !== 'monthly' && cadence !== 'yearly') return fail(400, { addError: 'Choose how often.' });
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return fail(400, { addError: 'Choose a date.' });
		await addManualRecurring(platform!.env.DB, { name, amount_minor: amount, cadence, anchor_date: date });
		return { ok: true };
	},
	remove: async ({ request, platform }) => {
		const id = Number((await request.formData()).get('id'));
		if (Number.isInteger(id)) await deleteManualRecurring(platform!.env.DB, id);
		return { ok: true };
	},
	hide: async ({ request, platform }) => {
		const f = await request.formData();
		const name = String(f.get('name') ?? '').slice(0, 120);
		// The key of the one shown. Two spellings taken as one are kept under the shorter name,
		// which the name shown may not give. Anything that is not a shop name falls back to the name.
		const sent = String(f.get('key') ?? '');
		const key = sent && merchantKey(sent) === sent ? sent : merchantKey(name);
		if (key) await hideRecurring(platform!.env.DB, key, name);
		return { ok: true };
	},
	unhide: async ({ request, platform }) => {
		const key = String((await request.formData()).get('key') ?? '');
		if (key) await unhideRecurring(platform!.env.DB, key);
		return { ok: true };
	}
};
