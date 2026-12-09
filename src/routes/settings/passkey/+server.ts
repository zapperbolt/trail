import { error, json } from '@sveltejs/kit';
import { addPasskey, b64url, newChallenge } from '$lib/server/passkey';
import type { RequestHandler } from './$types';

// Only reachable while unlocked (hooks.server.ts), which is what vouches for a new passkey.

export const GET: RequestHandler = async ({ platform, url }) => {
	return json({ challenge: await newChallenge(platform!.env.SESSION_SECRET), rpId: url.hostname, userId: b64url.encode(crypto.getRandomValues(new Uint8Array(16))) });
};

export const POST: RequestHandler = async ({ request, platform, url, locals }) => {
	const env = platform!.env;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const problem = await addPasskey(env.CONTROL, env.SESSION_SECRET, locals.user!.id, body, [url.origin]);
	if (problem) throw error(400, problem);
	return json({ ok: true });
};
