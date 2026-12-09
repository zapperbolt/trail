import { answer, refuse } from '$lib/server/api';
import { addPasskey, appOrigins, b64url, listPasskeys, newChallenge } from '$lib/server/passkey';
import type { RequestHandler } from './$types';

/**
 * Adding a passkey from the phone. Only reachable signed in (hooks.server.ts), which is what
 * vouches for the new key, exactly as on the website's Settings.
 *   GET   what the phone needs to make one, and the ones this person has, so it is not made twice
 *   POST  { id, clientDataJSON, publicKey, alg, name }
 */
export const GET: RequestHandler = async ({ platform, url, locals }) => {
	const env = platform!.env;
	const mine = await listPasskeys(env.CONTROL, locals.user!.id);
	return answer({
		challenge: await newChallenge(env.SESSION_SECRET),
		rpId: url.hostname,
		userId: b64url.encode(crypto.getRandomValues(new Uint8Array(16))),
		exclude: mine.map((k) => k.id)
	});
};

export const POST: RequestHandler = async ({ request, platform, url, locals }) => {
	const env = platform!.env;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const problem = await addPasskey(env.CONTROL, env.SESSION_SECRET, locals.user!.id, body, appOrigins(url.origin, env.ANDROID_CERT_SHA256));
	return problem ? refuse(400, problem) : answer({ ok: true });
};
