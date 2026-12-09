import { answer, readFields, refuse } from '$lib/server/api';
import { codeAskAllowed, isLockedOut, placeOf } from '$lib/server/session';
import { cleanEmail, requestCode, validEmail } from '$lib/server/tenant';
import type { RequestHandler } from './$types';

/** Step one of signing in from the phone: email a code. The same rules and limits as the web's sign-in page. */
export const POST: RequestHandler = async ({ request, platform, getClientAddress }) => {
	const env = platform?.env;
	if (!env?.SESSION_SECRET) return refuse(503, 'App is not configured yet.');
	const ip = await placeOf(env.SESSION_SECRET, getClientAddress());
	if ((await isLockedOut(env.DB, ip)) || !(await codeAskAllowed(env.DB, ip))) return refuse(429, 'Too many attempts. Try again in 15 minutes.');
	const email = cleanEmail((await readFields(request, 'email')).email);
	if (!validEmail(email)) return refuse(400, 'Enter your email address.');
	// The answer is the same whether or not the address has an account.
	const out = await requestCode(env, env.SESSION_SECRET, email, env.SEND_MAIL);
	if (out === 'wait') return refuse(429, 'Too many codes asked for. Try again in 15 minutes.');
	if (out === 'failed') return refuse(502, 'The code could not be emailed. Ask whoever runs this Trail to check your address is verified.');
	return answer({ sent: true });
};
