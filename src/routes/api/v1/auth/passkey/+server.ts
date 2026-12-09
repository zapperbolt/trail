import { answer, refuse } from '$lib/server/api';
import { appOrigins, newChallenge, passkeySignIn } from '$lib/server/passkey';
import { clearFailures, createSession, isLockedOut, recordFailure, placeOf } from '$lib/server/session';
import { ensureSeeded } from '$lib/server/tenant';
import type { RequestHandler } from './$types';

/**
 * Signing in on the phone with a passkey: the same checks as the website's /login/passkey, with
 * the Android app's own origin allowed too (see appOrigins), and a token in place of a cookie.
 * Anyone can ask for a challenge; no list of passkeys goes out.
 */
export const GET: RequestHandler = async ({ platform, url }) => {
	const env = platform!.env;
	if (!env.SESSION_SECRET) return refuse(503, 'App is not configured yet.');
	const any = await env.DB.prepare('SELECT 1 AS one FROM passkeys LIMIT 1').first<{ one: number }>();
	if (!any) return refuse(404, 'No passkey has been added.');
	return answer({ challenge: await newChallenge(env.SESSION_SECRET), rpId: url.hostname });
};

export const POST: RequestHandler = async ({ request, platform, url, getClientAddress }) => {
	const env = platform!.env;
	if (!env.SESSION_SECRET) return refuse(503, 'App is not configured yet.');
	const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
	if (await isLockedOut(env.DB, ip)) return refuse(429, 'Too many attempts. Try again in 15 minutes.');
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const key = await passkeySignIn(env.DB, env.SESSION_SECRET, body, appOrigins(url.origin, env.ANDROID_CERT_SHA256), url.hostname);
	if (!key) {
		await recordFailure(env.DB, ip);
		return refuse(401, 'That did not work. Sign in with an emailed code.');
	}
	await clearFailures(env.DB, ip);
	await ensureSeeded(env, key.user_id);
	return answer({ token: await createSession(env.SESSION_SECRET, key.user_id, Date.now(), key.session_epoch ?? 0) });
};
