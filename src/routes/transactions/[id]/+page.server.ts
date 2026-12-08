import { error, fail, redirect } from '@sveltejs/kit';
import { readCorrection } from '$lib/server/forms';
import { accountChoices, addRule, addSplit, paidBackFor, spendsBefore, deleteSplit, emailFor, getRow, listCategories, listSplits, saveCorrection } from '$lib/server/ledger';
import { toMinor } from '$lib/server/parse/currency';
import { learnFromRow, ownerChecked } from '$lib/server/templates';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, platform }) => {
	const db = platform!.env.DB;
	const id = Number(params.id);
	if (!Number.isInteger(id)) throw error(404);
	const row = await getRow(db, id);
	if (!row) throw error(404, 'Not found');
	const [categories, accounts, splits, refundOf, email] = await Promise.all([
		listCategories(db),
		accountChoices(db),
		listSplits(db, id),
		row.refund_of_id ? getRow(db, row.refund_of_id) : Promise.resolve(null),
		emailFor(db, id)
	]);
	// Money in can be tied to the spend it pays back.
	const spends = (row.direction === 'credit' || row.direction === 'refund') && !row.refund_of_id ? await spendsBefore(db, row.occurred_at) : [];
	return { row, categories, accounts, spends, splits, refundOf, email: email ? { kept: !!email.raw_ref, purgeAfter: email.purge_after } : null };
};

/** The transaction a form was posted for; anything that is not a row number is not found. */
function idOf(params: { id: string }): number {
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) throw error(404, 'Not found');
	return id;
}

export const actions: Actions = {
	save: async ({ params, request, platform }) => {
		const id = idOf(params);
		const db = platform!.env.DB;
		const form = await request.formData();
		const parsed = readCorrection(form);
		if ('error' in parsed) return fail(400, { error: parsed.error });
		const before = await getRow(db, id);
		await saveCorrection(db, id, parsed.value);
		// Teach the shared alert patterns, only from a save that checked the reading. Never in the way of saving.
		if (ownerChecked(before, parsed.value)) {
			await learnFromRow({ DB: db, RAW: platform!.env.RAW }, id).catch((e) => console.error('learning a pattern failed', e));
		}
		// Remember this name's category for future emails (a rule). A two-letter name would match half the ledger.
		if (form.get('remember') === 'on' && parsed.value.counterparty && parsed.value.counterparty.trim().length >= 3 && parsed.value.category_id) {
			await addRule(db, parsed.value.counterparty, 'category', parsed.value.category_id);
		}
		// Back to where the owner came from; only ever a path inside the app.
		const back = String(form.get('back') ?? '');
		throw redirect(303, /^\/(?![\/\\])/.test(back) ? back : '/transactions');
	},
	paidBack: async ({ params, request, platform }) => {
		const id = idOf(params);
		const spend = Number((await request.formData()).get('spend'));
		if (!Number.isInteger(spend) || spend <= 0) return fail(400, { paidError: 'Choose what it was for.' });
		await paidBackFor(platform!.env.DB, spend, id);
		return { paidOk: true };
	},
	addSplit: async ({ params, request, platform }) => {
		const db = platform!.env.DB;
		const id = idOf(params);
		const row = await getRow(db, id);
		if (!row || row.amount_minor === null) return fail(404, { splitError: 'Confirm the amount first.' });
		const f = await request.formData();
		const amount = toMinor(String(f.get('amount') ?? ''), row.currency ?? 'SGD');
		if (amount === null) return fail(400, { splitError: 'Enter a positive amount, like 12.50.' });
		const cat = String(f.get('category_id') ?? '');
		const note = String(f.get('note') ?? '').trim().slice(0, 120) || null;
		const ok = await addSplit(db, id, /^\d+$/.test(cat) ? Number(cat) : null, amount, note);
		if (!ok) return fail(400, { splitError: 'The parts must add up to less than the total.' });
		return { splitOk: true };
	},
	deleteSplit: async ({ params, request, platform }) => {
		const id = idOf(params);
		const splitId = Number((await request.formData()).get('id'));
		if (Number.isInteger(splitId)) await deleteSplit(platform!.env.DB, id, splitId);
		return { splitOk: true };
	}
};
