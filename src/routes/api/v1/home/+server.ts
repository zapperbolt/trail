import { json } from '@sveltejs/kit';
import { monthLabel } from '$lib/payday';
import { homeData } from '$lib/server/home';
import { reviewCount } from '$lib/server/ledger';
import { payRule } from '$lib/server/period';
import type { RequestHandler } from './$types';

/** Home for the phone: what the web's Home page loads, plus the month's name and the "to check" count the web gets from its layout. */
export const GET: RequestHandler = async ({ url, platform }) => {
	const env = platform!.env;
	const [data, count] = await Promise.all([homeData(env, url.searchParams.get('m')), reviewCount(env.DB)]);
	return json({ ...data, label: monthLabel(data.month, payRule()), reviewCount: count });
};
