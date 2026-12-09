import { json, redirect, type Handle } from '@sveltejs/kit';
import { createSession, SESSION_COOKIE, SESSION_DAYS, startSession, verifySession } from '$lib/server/session';
import { DEFAULT_RULE } from '$lib/payday';
import { readPayRule, withPayRule } from '$lib/server/period';
import { withDatabase } from '$lib/server/database';
import { tenantEnv, userById } from '$lib/server/tenant';

// Only signing in is reachable without a session. Bank alerts arrive by
// email, so there is no public HTTP write route.
const PUBLIC = [
	/^\/login\/?$/,
	/^\/login\/passkey\/?$/,
	/^\/privacy\/?$/,
	/^\/api\/v1\/auth\/(code|verify|passkey)\/?$/,
	// Which apps may use this site's passkeys: Apple and Google fetch these, signed out.
	/^\/\.well-known\/(apple-app-site-association|assetlinks\.json)$/
];

// The phone app's routes. They take the same signed token as the cookie holds, but only from an
// Authorization header: a browser never attaches one on its own, so no other site can ride on it.
// Pages take only the cookie.
const API = /^\/api\//;
/** A fresh token for the phone, sent with an answer once the one it holds is over a week old. */
const TOKEN_HEADER = 'x-trail-token';

function bearer(header: string | null): string | undefined {
	return header?.match(/^Bearer ([\d.a-f]+)$/i)?.[1];
}

const apiError = (status: number, error: string, headers: Record<string, string> = {}) => json({ error }, { status, headers: { 'cache-control': 'no-store', ...headers } });

export const handle: Handle = async ({ event, resolve }) => {
	const isApi = API.test(event.url.pathname);
	const env = event.platform?.env ? withDatabase(event.platform.env) : undefined;
	const token = isApi ? bearer(event.request.headers.get('authorization')) : event.cookies.get(SESSION_COOKIE);
	const session = env ? await verifySession(env.SESSION_SECRET, token) : null;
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
		const said = "Trail can't reach its database right now. Try again in a minute.";
		if (isApi) return apiError(503, said, { 'retry-after': '60' });
		return new Response(said, {
			status: 503,
			headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' }
		});
	}
	event.locals.authed = !!user;
	event.locals.user = user ? { id: user.id, email: user.email, admin: !!user.is_admin } : null;

	const isPublic = PUBLIC.some((re) => re.test(event.url.pathname));
	// An app cannot follow a redirect to a sign-in page: it is told plainly, and shows its own.
	if (!isPublic && !user) {
		if (isApi) return apiError(401, 'Sign in again.');
		throw redirect(303, '/login');
	}

	// Signed out, pages (sign-in) see the directory; signed in, only this person's database and storage.
	if (env && event.platform) event.platform = { ...event.platform, env: user ? tenantEnv(env, user) : env };
	let renewed: string | null = null;
	if (user && env) {
		// Renew about weekly, so someone who keeps using the app is never signed out.
		const age = SESSION_DAYS * 86_400 - (session!.exp - Date.now() / 1000);
		if (age > 7 * 86_400) {
			if (isApi) renewed = await createSession(env.SESSION_SECRET, user.id, Date.now(), user.session_epoch ?? 0);
			else await startSession(event.cookies, env.SESSION_SECRET, user.id, user.session_epoch ?? 0);
		}
	}

	// Months start on this person's own pay day, for everything this request works out.
	const rule = user && event.platform ? await readPayRule(event.platform.env.DB) : DEFAULT_RULE;
	const response = await withPayRule(rule, () => resolve(event));
	// Bank data: never let a shared cache or the browser's back/forward cache keep pages.
	if (!isPublic) response.headers.set('cache-control', 'private, no-store');
	if (renewed) response.headers.set(TOKEN_HEADER, renewed);
	// same-origin, not no-referrer: under no-referrer browsers send "Origin: null" on a plain form
	// post, which the cross-site check then refuses. Nothing is sent to other sites either way.
	response.headers.set('referrer-policy', 'same-origin');
	response.headers.set('x-content-type-options', 'nosniff');
	return response;
};
