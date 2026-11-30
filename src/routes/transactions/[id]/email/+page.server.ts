import { error } from '@sveltejs/kit';
import { emailFor } from '$lib/server/ledger';
import PostalMime from 'postal-mime';
import { parseMime } from '$lib/server/parse/mime';
import type { PageServerLoad } from './$types';

/** The bank's email. The page frames the real email when it has one, and falls back to its text. */
export const load: PageServerLoad = async ({ params, platform }) => {
	const id = Number(params.id);
	if (!Number.isInteger(id)) throw error(404);
	const email = await emailFor(platform!.env.DB, id);
	if (!email?.raw_ref) throw error(404, 'The original email is no longer kept.');
	const raw = await platform!.env.RAW.get(email.raw_ref);
	if (!raw) throw error(404, 'The original email is no longer kept.');
	let text = '';
	let formatted = false;
	try {
		formatted = !!(await PostalMime.parse(raw)).html;
		if (!formatted) text = (await parseMime(raw)).sources[0] ?? '';
	} catch {
		/* show the headers alone */
	}
	return {
		id,
		subject: email.subject,
		from: email.from_address,
		date: email.email_date ?? email.received_at,
		purgeAfter: email.purge_after,
		formatted,
		text: text.slice(0, 20_000)
	};
};
