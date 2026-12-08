import { error, json } from '@sveltejs/kit';
import { b64url, newChallenge, readClientData, useChallenge, validPublicKey } from '$lib/server/passkey';
import type { RequestHandler } from './$types';

// Only reachable while unlocked (hooks.server.ts), which is what vouches for a new passkey.
const MAX_KEYS = 10;

export const GET: RequestHandler = async ({ platform, url }) => {
	return json({ challenge: await newChallenge(platform!.env.SESSION_SECRET), rpId: url.hostname, userId: b64url.encode(crypto.getRandomValues(new Uint8Array(16))) });
};

export const POST: RequestHandler = async ({ request, platform, url, locals }) => {
	const env = platform!.env;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const text = (k: string) => (typeof body?.[k] === 'string' ? (body[k] as string) : '');
	const client = readClientData(text('clientDataJSON'), 'webauthn.create', url.origin);
	if (!client || !(await useChallenge(env.CONTROL, env.SESSION_SECRET, client.challenge))) throw error(400, 'That took too long. Try again.');
	if (body?.alg !== -7 || !(await validPublicKey(text('publicKey')))) throw error(400, 'This device offers a kind of passkey Trail cannot use.');
	const id = text('id');
	if (!/^[\w-]{10,400}$/.test(id)) throw error(400, 'Bad passkey.');
	const count = await env.CONTROL.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').bind(locals.user!.id).first<{ n: number }>();
	if ((count?.n ?? 0) >= MAX_KEYS) throw error(400, 'Remove a passkey before adding another.');
	// DO NOTHING: an id that is already someone's can never be taken over.
	await env.CONTROL.prepare('INSERT INTO passkeys (id, public_key, counter, name, user_id) VALUES (?, ?, 0, ?, ?) ON CONFLICT DO NOTHING')
		.bind(id, text('publicKey'), text('name').trim().slice(0, 40) || 'This device', locals.user!.id)
		.run();
	return json({ ok: true });
};
