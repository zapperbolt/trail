import PostalMime from 'postal-mime';
import { answer, refuse } from '$lib/server/api';
import { emailFor } from '$lib/server/ledger';
import { parseMime } from '$lib/server/parse/mime';
import type { RequestHandler } from './$types';

/**
 * The bank's email behind a transaction, for the phone: its headers and its words. The phone
 * shows text only; an email that only has a formatted version is turned into its text one, so
 * no bank HTML is ever drawn in the app. Reached through this person's connection only.
 */
export const GET: RequestHandler = async ({ params, platform }) => {
	const id = Number(params.id);
	if (!Number.isInteger(id)) return refuse(404, 'Not found.');
	const email = await emailFor(platform!.env.DB, id);
	const raw = email?.raw_ref ? await platform!.env.RAW.get(email.raw_ref) : null;
	if (!email || !raw) return refuse(404, 'The original email is no longer kept.');
	let text = '';
	try {
		const parsed = await PostalMime.parse(raw);
		text = parsed.text?.trim() || (await parseMime(raw)).sources[0] || '';
	} catch {
		/* the headers alone */
	}
	return answer({
		id,
		subject: email.subject,
		from: email.from_address,
		date: email.email_date ?? email.received_at,
		purgeAfter: email.purge_after,
		text: text.slice(0, 20_000)
	});
};
