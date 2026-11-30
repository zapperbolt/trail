import { error } from '@sveltejs/kit';
import PostalMime from 'postal-mime';
import { emailFor } from '$lib/server/ledger';
import type { RequestHandler } from './$types';

/**
 * The bank's email as it was sent, for the frame on the original-email page.
 * It is served under its own strict policy: no scripts, no forms, no network
 * access except images and fonts, and `sandbox` gives it an origin of its own
 * so it can never read anything from Trail.
 */
export const GET: RequestHandler = async ({ params, platform }) => {
	const id = Number(params.id);
	if (!Number.isInteger(id)) throw error(404);
	const email = await emailFor(platform!.env.DB, id);
	const raw = email?.raw_ref ? await platform!.env.RAW.get(email.raw_ref) : null;
	if (!raw) throw error(404, 'The original email is no longer kept.');
	const html = (await PostalMime.parse(raw)).html;
	if (!html) throw error(404, 'This email has no formatted version.');
	return new Response(html, {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'content-security-policy':
				"default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; sandbox; frame-ancestors 'self'"
		}
	});
};
