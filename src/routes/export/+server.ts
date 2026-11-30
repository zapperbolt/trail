import { searchLedger } from '$lib/server/ledger';
import { toCsv } from '$lib/server/insights';
import { readSearch } from '$lib/server/search';
import { exponentOf } from '$lib/server/parse/currency';
import type { RequestHandler } from './$types';

const TYPE: Record<string, string> = { debit: 'Spent', credit: 'Received', refund: 'Refund', transfer: 'Transfer' };

/** CSV of the Activity list with the same filters. */
export const GET: RequestHandler = async ({ url, platform }) => {
	const s = readSearch(url);
	const rows = await searchLedger(platform!.env.DB, s.search, 20_000);
	const body = toCsv(
		['Date (Singapore)', 'Type', 'Amount', 'Currency', 'Name', 'Category', 'Account', 'Note', 'In totals'],
		rows.map((r) => {
			const exp = exponentOf(r.currency ?? 'SGD');
			const signed = r.amount_minor === null ? null : (r.direction === 'debit' ? -r.amount_minor : r.amount_minor) / 10 ** exp;
			return [
				new Date(Date.parse(r.occurred_at) + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' '),
				TYPE[r.direction ?? ''] ?? '',
				signed === null ? null : signed.toFixed(exp),
				r.currency,
				r.counterparty,
				r.category_name,
				r.account_label,
				r.note,
				r.ignored ? 'no' : 'yes'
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
