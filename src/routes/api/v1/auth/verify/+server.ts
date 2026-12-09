import { answer, readFields, refuse } from '$lib/server/api';
import { clearFailures, createSession, isLockedOut, recordFailure, placeOf } from '$lib/server/session';
import { checkCode } from '$lib/server/tenant';
import type { RequestHandler } from './$types';

/**
 * Step two: the code is traded for a token. It is the same signed token the web keeps in its
 * cookie, so "sign out everywhere" and removing a person end it too. The phone sends it back
 * in an Authorization header (see hooks.server.ts).
 */
export const POST: RequestHandler = async ({ request, platform, getClientAddress }) => {
	const env = platform?.env;
	if (!env?.SESSION_SECRET) return refuse(503, 'App is not configured yet.');
	const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
	if (await isLockedOut(env.DB, ip)) return refuse(429, 'Too many attempts. Try again in 15 minutes.');
	const { email, code } = await readFields(request, 'email', 'code');
	const user = await checkCode(env, env.SESSION_SECRET, email, code);
	if (!user) {
		await recordFailure(env.DB, ip);
		return refuse(401, 'That code is wrong or has run out. Check it, or ask for a new one. After many wrong codes, wait an hour.');
	}
	await clearFailures(env.DB, ip);
	return answer({ token: await createSession(env.SESSION_SECRET, user.id, Date.now(), user.session_epoch ?? 0) });
};
