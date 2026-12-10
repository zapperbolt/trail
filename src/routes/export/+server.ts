import { searchLedger } from '$lib/server/ledger';
import { toCsv } from '$lib/server/insights';
import { readSearch } from '$lib/server/search';
import { exponentOf } from '$lib/server/parse/currency';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const TYPE: Record<string, string> = { debit: 'Spent', credit: 'Received', refund: 'Refund', transfer: 'Transfer' };
const MOST = 20_000;

/** CSV of the Activity list with the same filters. */
export const GET: RequestHandler = async ({ url, platform }) => {
	const s = readSearch(url);
	const rows = await searchLedger(platform!.env.DB, s.search, MOST + 1);
	// A file cut short would look complete, so it is not handed over.
	if (rows.length > MOST) throw error(400, 'That is more than 20,000 rows. Choose a shorter period and export again.');
	const body = toCsv(
		['Date (Singapore)', 'Type', 'Amount', 'Currency', 'Name', 'Category', 'Account', 'Note', 'In totals'],
		rows.map((r) => {
			const exp = exponentOf(r.currency ?? 'SGD');
			const signed = r.amount_minor === null ? null : (r.direction === 'debit' || (r.direction === 'transfer' && r.flow === 'out') ? -r.amount_minor : r.amount_minor) / 10 ** exp;
			return [
				new Date(Date.parse(r.occurred_at) + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' '),
				TYPE[r.direction ?? ''] ?? '',
				signed === null ? null : signed.toFixed(exp),
				r.currency,
				r.counterparty,
				r.category_name,
				r.account_label,
				r.note,
				// As Home counts it: not hidden, not a move between accounts, not a copy still to check.
				r.ignored || r.direction === 'transfer' || (r.possible_dup_of !== null && !r.confirmed_at) ? 'no' : 'yes'
			];
		})
	);
	const name = s.scope === 'month' ? `trail-${s.month}.csv` : 'trail-export.csv';
	return new Response(body, {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="${name}"`
		}
	});
};
