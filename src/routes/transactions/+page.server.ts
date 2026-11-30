import { listAccounts, listCategories, searchLedger, SEARCH_LIMIT } from '$lib/server/ledger';
import { readSearch } from '$lib/server/search';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, platform }) => {
	const db = platform!.env.DB;
	const s = readSearch(url);
	const [rows, categories, accounts] = await Promise.all([searchLedger(db, s.search), listCategories(db), listAccounts(db)]);
	return {
		month: s.month,
		scope: s.scope,
		flow: s.search.flow,
		q: s.search.q,
		cat: s.search.categoryId === null ? '' : String(s.search.categoryId),
		acc: s.search.accountId === null ? '' : String(s.search.accountId),
		min: s.min,
		max: s.max,
		from: s.from,
		to: s.to,
		filtered: s.filtered,
		capped: rows.length >= SEARCH_LIMIT,
		rows,
		categories,
		accounts
	};
};
