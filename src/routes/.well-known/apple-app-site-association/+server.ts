import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * Tells iPhones which app may use this site's passkeys (Associated Domains, "webcredentials").
 * APPLE_APP_ID is "TEAMID.bundle.id"; with it unset there is no app, and this is not found.
 */
export const GET: RequestHandler = ({ platform }) => {
	const id = platform?.env.APPLE_APP_ID?.trim();
	if (!id || !/^[A-Z0-9]{10}\.[\w.-]+$/.test(id)) throw error(404);
	return json({ webcredentials: { apps: [id] } }, { headers: { 'cache-control': 'public, max-age=3600' } });
};
