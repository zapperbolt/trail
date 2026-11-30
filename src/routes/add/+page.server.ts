import { fail, redirect } from '@sveltejs/kit';
import { readCorrection } from '$lib/server/forms';
import { accountChoices, createManual, createTransfer, listCategories } from '$lib/server/ledger';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform, url }) => {
	const db = platform!.env.DB;
	const [categories, accounts] = await Promise.all([listCategories(db), accountChoices(db)]);
	// /add?move opens straight on Move money.
	return { categories, accounts, move: url.searchParams.has('move') };
};

export const actions: Actions = {
	save: async ({ request, platform }) => {
		const form = await request.formData();
		const parsed = readCorrection(form);
		if ('error' in parsed) return fail(400, { error: parsed.error });
		const db = platform!.env.DB;
		if (parsed.value.direction === 'transfer') {
			// Moving money: one row out of the first account and one into the second.
			const pick = (key: string) => {
				const v = String(form.get(key) ?? '');
				return /^\d+$/.test(v) ? Number(v) : null;
			};
			const from = pick('from_account');
			const to = pick('to_account');
			const known = new Set((await accountChoices(db)).map((a) => a.id));
			if ((from !== null && !known.has(from)) || (to !== null && !known.has(to))) return fail(400, { error: 'Unknown account.' });
			if (from === null && to === null) return fail(400, { error: 'Pick the account the money leaves or arrives in.' });
			if (from === to) return fail(400, { error: 'Pick two different accounts.' });
			const { amount_minor, currency, occurred_at, note } = parsed.value;
			await createTransfer(db, { amount_minor, currency, occurred_at, note, from, to });
			throw redirect(303, '/accounts');
		}
		await createManual(db, parsed.value);
		throw redirect(303, '/');
	}
};
