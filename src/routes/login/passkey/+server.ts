import { error, json } from '@sveltejs/kit';
import { newChallenge, readClientData, useChallenge, verifyAssertion, type StoredPasskey } from '$lib/server/passkey';
import { clearFailures, isLockedOut, recordFailure, startSession } from '$lib/server/session';
import { ensureSeeded } from '$lib/server/tenant';
import type { RequestHandler } from './$types';

/**
 * What the browser needs to ask the device for a sign-in. No list of passkeys goes out:
 * anyone can call this, and the device finds its own passkey for this site.
 */
export const GET: RequestHandler = async ({ platform, url }) => {
	const env = platform!.env;
	const any = await env.DB.prepare('SELECT 1 AS one FROM passkeys LIMIT 1').first<{ one: number }>();
	if (!any) throw error(404, 'No passkey has been added.');
	if (!env.SESSION_SECRET) throw error(503, 'App is not configured yet.');
	return json({ challenge: await newChallenge(env.SESSION_SECRET), rpId: url.hostname });
};

/** Checks the device's answer and, when it holds, starts a session exactly as the passcode does. */
export const POST: RequestHandler = async ({ request, platform, url, cookies, getClientAddress }) => {
	const env = platform!.env;
	if (!env.SESSION_SECRET) throw error(503, 'App is not configured yet.');
	const ip = getClientAddress();
	if (await isLockedOut(env.DB, ip)) throw error(429, 'Too many attempts. Try again in 15 minutes.');

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const text = (k: string) => (typeof body?.[k] === 'string' ? (body[k] as string) : '');
	const key = await env.DB.prepare('SELECT p.id, p.public_key, p.counter, p.user_id, u.session_epoch FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?')
		.bind(text('id'))
		.first<StoredPasskey & { user_id: number; session_epoch: number }>();
	const client = readClientData(text('clientDataJSON'), 'webauthn.get', url.origin);
	const counter =
		key && client && (await useChallenge(env.DB, env.SESSION_SECRET, client.challenge))
			? await verifyAssertion(key, { clientDataJSON: text('clientDataJSON'), authenticatorData: text('authenticatorData'), signature: text('signature') }, url.hostname)
			: null;
	if (!key || counter === null) {
		await recordFailure(env.DB, ip);
		throw error(401, 'That did not work. Use your passcode.');
	}
	await env.DB.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(counter, key.id).run();
	await clearFailures(env.DB, ip);
	await ensureSeeded(env, key.user_id);
	await startSession(cookies, env.SESSION_SECRET, key.user_id, key.session_epoch);
	return json({ ok: true });
};
