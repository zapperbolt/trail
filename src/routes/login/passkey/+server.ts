import { error, json } from '@sveltejs/kit';
import { newChallenge, passkeySignIn } from '$lib/server/passkey';
import { clearFailures, isLockedOut, recordFailure, startSession, placeOf } from '$lib/server/session';
import { ensureSeeded } from '$lib/server/tenant';
import type { RequestHandler } from './$types';

/**
 * What the browser needs to ask the device for a sign-in. No list of passkeys goes out:
 * anyone can call this, and the device finds its own passkey for this site.
 */
export const GET: RequestHandler = async ({ platform, url }) => {
	const env = platform!.env;
	const any = await env.DB.prepare('SELECT 1 AS one FROM passkeys LIMIT 1').first<{ one: number }>();
	if (!any) throw error(404, 'No passkey has been added.');
	if (!env.SESSION_SECRET) throw error(503, 'App is not configured yet.');
	return json({ challenge: await newChallenge(env.SESSION_SECRET), rpId: url.hostname });
};

/** Checks the device's answer and, when it holds, starts a session exactly as the passcode does. */
export const POST: RequestHandler = async ({ request, platform, url, cookies, getClientAddress }) => {
	const env = platform!.env;
	if (!env.SESSION_SECRET) throw error(503, 'App is not configured yet.');
	const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
	if (await isLockedOut(env.DB, ip)) throw error(429, 'Too many attempts. Try again in 15 minutes.');

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const key = await passkeySignIn(env.DB, env.SESSION_SECRET, body, [url.origin], url.hostname);
	if (!key) {
		await recordFailure(env.DB, ip);
		throw error(401, 'That did not work. Use your passcode.');
	}
	await clearFailures(env.DB, ip);
	await ensureSeeded(env, key.user_id);
	await startSession(cookies, env.SESSION_SECRET, key.user_id, key.session_epoch);
	return json({ ok: true });
};
