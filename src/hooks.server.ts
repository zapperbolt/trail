import { redirect, type Handle } from '@sveltejs/kit';
import { SESSION_COOKIE, SESSION_DAYS, startSession, verifySession } from '$lib/server/session';
import { DEFAULT_RULE } from '$lib/payday';
import { readPayRule, withPayRule } from '$lib/server/period';
import { tenantEnv, userById } from '$lib/server/tenant';

// Only signing in is reachable without a session. Bank alerts arrive by
// email, so there is no public HTTP write route.
const PUBLIC = [/^\/login\/?$/, /^\/login\/passkey\/?$/, /^\/privacy\/?$/];

export const handle: Handle = async ({ event, resolve }) => {
	const env = event.platform?.env;
	const session = env ? await verifySession(env.SESSION_SECRET, event.cookies.get(SESSION_COOKIE)) : null;
	// The account must still exist: removing a person signs them out everywhere.
	const user = session && env ? await userById(env.DB, session.userId).catch(() => null) : null;
	event.locals.authed = !!user;
	event.locals.user = user ? { id: user.id, email: user.email, admin: !!user.is_admin } : null;

	const isPublic = PUBLIC.some((re) => re.test(event.url.pathname));
	if (!isPublic && !user) throw redirect(303, '/login');

	if (user && env && event.platform) {
		// From here on every page sees only this person's database and storage.
		event.platform = { ...event.platform, env: tenantEnv(env, user) };
		// Renew about weekly, so someone who keeps using the app is never signed out.
		const age = SESSION_DAYS * 86_400 - (session!.exp - Date.now() / 1000);
		if (age > 7 * 86_400) await startSession(event.cookies, env.SESSION_SECRET, user.id);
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
