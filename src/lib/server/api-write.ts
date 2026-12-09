import { isActionFailure, isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import { answer, refuse } from './api';

/** A page's form action, whichever page: each is typed for its own route. */
export type AnyAction = (event: never) => unknown;

/** Far more than any form on the site sends. */
const MAX_BODY = 64 * 1024;

/**
 * Runs one of a web page's own form actions for the phone app, so a change made on the phone
 * goes through exactly the checks the website uses. The phone sends the form's fields as a
 * flat JSON object: a string or number is one field, a list is the same field repeated, and
 * `true` is a ticked box ("on"; `false` leaves it out, as a form does).
 *
 * The answer is `{ ok: true, ...whatever the action returned }`, or `{ error }` with the
 * page's own message and status. A page that redirects after saving just answers ok.
 */
export async function runAction(action: AnyAction | undefined, event: Pick<RequestEvent, 'request' | 'url' | 'params' | 'platform' | 'locals' | 'cookies'>): Promise<Response> {
	if (!action) return refuse(404, 'Not found.');
	const form = await readForm(event.request);
	if (form instanceof Response) return form;
	const request = new Request(event.url, { method: 'POST', body: form });
	try {
		const out = await action({ ...event, request } as never);
		if (isActionFailure(out)) return refuse(out.status, messageOf(out.data));
		return answer({ ok: true, ...(out && typeof out === 'object' ? out : {}) });
	} catch (err) {
		if (isRedirect(err)) return answer({ ok: true });
		if (isHttpError(err)) return refuse(err.status, err.status === 404 ? 'Not found.' : err.body.message);
		throw err;
	}
}

export async function readForm(request: Request): Promise<FormData | Response> {
	const text = await request.text();
	if (text.length > MAX_BODY) return refuse(413, 'That is too much to send at once.');
	let body: unknown;
	try {
		body = JSON.parse(text || '{}');
	} catch {
		return refuse(400, 'Send the fields as JSON.');
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse(400, 'Send the fields as JSON.');
	const form = new FormData();
	for (const [key, value] of Object.entries(body)) {
		for (const v of Array.isArray(value) ? value : [value]) {
			if (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) form.append(key, String(v));
			else if (v === true) form.append(key, 'on');
			else if (v !== false && v !== null) return refuse(400, 'Send the fields as JSON.');
		}
	}
	return form;
}

/** A failed action answers with a field like `error`, `goalError` or `addError`: the first of those. */
function messageOf(data: unknown): string {
	if (data && typeof data === 'object') {
		for (const [key, value] of Object.entries(data)) if (/error$/i.test(key) && typeof value === 'string' && value) return value;
	}
	return 'That did not work. Try again.';
}
