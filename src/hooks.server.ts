import { redirect, type Handle } from '@sveltejs/kit';
import { SESSION_COOKIE, SESSION_DAYS, startSession, verifySession } from '$lib/server/session';
import { DEFAULT_RULE } from '$lib/payday';
import { readPayRule, withPayRule } from '$lib/server/period';
import { withDatabase } from '$lib/server/database';
import { tenantEnv, userById } from '$lib/server/tenant';

// Only signing in is reachable without a session. Bank alerts arrive by
// email, so there is no public HTTP write route.
const PUBLIC = [/^\/login\/?$/, /^\/login\/passkey\/?$/, /^\/privacy\/?$/];

export const handle: Handle = async ({ event, resolve }) => {
	const env = event.platform?.env ? withDatabase(event.platform.env) : undefined;
	const session = env ? await verifySession(env.SESSION_SECRET, event.cookies.get(SESSION_COOKIE)) : null;
	// The account must still exist: removing a person signs them out everywhere.
	// Only a missing account signs out; a database that can't be reached is said plainly.
	let user: Awaited<ReturnType<typeof userById>> = null;
	try {
		user = session && env ? await userById(env.DB, session.userId) : null;
		// A cookie from before "sign out everywhere" belongs to an earlier round.
		if (user && session!.epoch !== (user.session_epoch ?? 0)) user = null;
	} catch (err) {
		// The kind only: messages can carry hosts or values.
		console.error('[db] unavailable', { kind: err instanceof Error ? err.name : typeof err });
		return new Response("Trail can't reach its database right now. Try again in a minute.", {
			status: 503,
			headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' }
		});
	}
	event.locals.authed = !!user;
	event.locals.user = user ? { id: user.id, email: user.email, admin: !!user.is_admin } : null;

	const isPublic = PUBLIC.some((re) => re.test(event.url.pathname));
	if (!isPublic && !user) throw redirect(303, '/login');

	// Signed out, pages (sign-in) see the directory; signed in, only this person's database and storage.
	if (env && event.platform) event.platform = { ...event.platform, env: user ? tenantEnv(env, user) : env };
	if (user && env) {
		// Renew about weekly, so someone who keeps using the app is never signed out.
		const age = SESSION_DAYS * 86_400 - (session!.exp - Date.now() / 1000);
		if (age > 7 * 86_400) await startSession(event.cookies, env.SESSION_SECRET, user.id, user.session_epoch ?? 0);
	}

	// Months start on this person's own pay day, for everything this request works out.
	const rule = user && event.platform ? await readPayRule(event.platform.env.DB) : DEFAULT_RULE;
	const response = await withPayRule(rule, () => resolve(event));
	// Bank data: never let a shared cache or the browser's back/forward cache keep pages.
	if (!isPublic) response.headers.set('cache-control', 'private, no-store');
	// same-origin, not no-referrer: under no-referrer browsers send "Origin: null" on a plain form
	// post, which the cross-site check then refuses. Nothing is sent to other sites either way.
	response.headers.set('referrer-policy', 'same-origin');
	response.headers.set('x-content-type-options', 'nosniff');
	return response;
};
