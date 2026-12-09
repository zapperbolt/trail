// The phone app reads each screen through the same `load` its web page uses, so the two
// can never disagree about a figure and no query is written twice.
import { isHttpError, isRedirect, json, type RequestEvent } from '@sveltejs/kit';
import { monthLabel } from '$lib/payday';
import { reviewCount } from './ledger';
import { payRule } from './period';

type Load = (event: never) => unknown;

/**
 * Runs a page's `load` for the app and answers in JSON. The event carries only what loads
 * use (url, params, platform, locals). A month, when the answer has one, comes with its name
 * under this person's pay day; every answer carries the "to check" count the web shows in its layout.
 */
export async function readScreen(load: Load, event: Pick<RequestEvent, 'url' | 'params' | 'platform' | 'locals'>): Promise<Response> {
	try {
		const data = (await load({ url: event.url, params: event.params, platform: event.platform, locals: event.locals } as never)) as Record<string, unknown>;
		const month = typeof data?.month === 'string' ? data.month : null;
		return json({ ...data, ...(month ? { label: monthLabel(month, payRule()) } : {}), reviewCount: await reviewCount(event.platform!.env.DB) });
	} catch (err) {
		if (isHttpError(err)) return json({ error: err.status === 404 ? 'Not found.' : err.body.message }, { status: err.status });
		// A page that only sends you elsewhere has nothing for the app.
		if (isRedirect(err)) return json({ error: 'Not found.' }, { status: 404 });
		throw err;
	}
}
