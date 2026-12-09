import { fail, redirect } from '@sveltejs/kit';
import { clearFailures, clearPasscodeTries, codeAskAllowed, isLockedOut, passcodeMatches, passcodeTry, passcodeUsable, recordFailure, startSession, placeOf } from '$lib/server/session';
import { checkCode, cleanEmail, ensureOwner, ensureSeeded, requestCode, userByEmail, validEmail } from '$lib/server/tenant';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (locals.authed) throw redirect(303, '/');
	// Only whether one exists: enough to decide if the Face ID button is shown.
	const n = await platform?.env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys')
		.first<{ n: number }>()
		.catch(() => null);
	return { hasPasskey: (n?.n ?? 0) > 0 };
};

export const actions: Actions = {
	/** Step one: email a code. The answer is the same whether or not the address has an account. */
	code: async ({ request, platform, getClientAddress }) => {
		const env = platform?.env;
		if (!env?.SESSION_SECRET) return fail(503, { error: 'App is not configured yet.' });
		const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
		if ((await isLockedOut(env.DB, ip)) || !(await codeAskAllowed(env.DB, ip))) return fail(429, { error: 'Too many attempts. Try again in 15 minutes.' });
		const email = cleanEmail(String((await request.formData()).get('email') ?? ''));
		if (!validEmail(email)) return fail(400, { error: 'Enter your email address.' });
		const out = await requestCode(env, env.SESSION_SECRET, email, env.SEND_MAIL);
		if (out === 'wait') return fail(429, { email, error: 'Too many codes asked for. Try again in 15 minutes.' });
		if (out === 'failed') return fail(502, { email, error: 'The code could not be emailed. Ask whoever runs this Trail to check your address is verified.' });
		return { email, sent: true };
	},
	/** Step two: the code signs you in, and makes your account the first time if you were invited. */
	verify: async ({ request, cookies, platform, getClientAddress }) => {
		const env = platform?.env;
		if (!env?.SESSION_SECRET) return fail(503, { error: 'App is not configured yet.' });
		const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
		if (await isLockedOut(env.DB, ip)) return fail(429, { error: 'Too many attempts. Try again in 15 minutes.' });
		const f = await request.formData();
		const email = cleanEmail(String(f.get('email') ?? ''));
		const isNew = !(await userByEmail(env.DB, email));
		const user = await checkCode(env, env.SESSION_SECRET, email, String(f.get('code') ?? ''));
		if (!user) {
			await recordFailure(env.DB, ip);
			return fail(401, { email, sent: true, error: 'That code is wrong or has run out. Check it, or ask for a new one. After many wrong codes, wait an hour.' });
		}
		await clearFailures(env.DB, ip);
		await startSession(cookies, env.SESSION_SECRET, user.id, user.session_epoch);
		throw redirect(303, isNew ? '/?welcome=1' : '/');
	},
	/** The host's way in if email is not working: the passcode Trail was set up with. */
	passcode: async ({ request, cookies, platform, getClientAddress }) => {
		const env = platform?.env;
		if (!env?.PASSCODE || !env.SESSION_SECRET) return fail(503, { error: 'App is not configured yet.' });
		// The passcode signs in as the host: a short one is refused outright, not checked.
		if (!passcodeUsable(env.PASSCODE)) {
			return fail(503, { usePasscode: true, error: 'The passcode is switched off because it is shorter than 12 characters. Sign in with an emailed code or a passkey.' });
		}
		const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
		// Two locks: this address, and the passcode itself whoever is trying.
		if ((await isLockedOut(env.DB, ip)) || !(await passcodeTry(env.DB))) return fail(429, { usePasscode: true, error: 'Too many attempts. Try again in 15 minutes.' });
		const passcode = String((await request.formData()).get('passcode') ?? '');
		await ensureOwner(env);
		const owner = await env.DB.prepare('SELECT id, session_epoch FROM users WHERE is_admin = 1 ORDER BY id LIMIT 1').first<{ id: number; session_epoch: number }>();
		if (!passcodeMatches(env.PASSCODE, passcode) || !owner) {
			await recordFailure(env.DB, ip);
			return fail(401, { usePasscode: true, error: owner ? 'Wrong passcode.' : 'App is not configured yet.' });
		}
		await clearFailures(env.DB, ip);
		await clearPasscodeTries(env.DB);
		await ensureSeeded(env, owner.id);
		await startSession(cookies, env.SESSION_SECRET, owner.id, owner.session_epoch);
		throw redirect(303, '/');
	}
};
