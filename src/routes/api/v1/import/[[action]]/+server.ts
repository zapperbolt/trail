import { isActionFailure, isHttpError, isRedirect, type RequestHandler } from '@sveltejs/kit';
import { answer, refuse } from '$lib/server/api';
import { readScreen } from '$lib/server/api-read';
import { readForm } from '$lib/server/api-write';
import { actions, load } from '../../../../import/+page.server';

/** The web's own limit is 8 MB; a little room for the form around the file. */
const MAX_UPLOAD = 8_500_000;

/**
 * Statement import for the phone, through the web's Import page:
 *   GET  ?id=…    the rows read from an uploaded statement, each marked new, matched or imported
 *   POST          the PDF itself as the body (content-type application/pdf) → { id }
 *   POST confirm  { id, row: [indexes] } → { done: how many were added }
 *   POST cancel   { id }
 * The page answers by redirecting to /import?id=… or ?done=…; this turns that into JSON.
 */
export const GET: RequestHandler = (event) => (event.params.action ? refuse(404, 'Not found.') : readScreen(load as never, event));

export const POST: RequestHandler = async (event) => {
	const name = event.params.action ?? 'upload';
	if (name !== 'upload' && name !== 'confirm' && name !== 'cancel') return refuse(404, 'Not found.');
	let request: Request;
	if (name === 'upload') {
		// Not a form: SvelteKit refuses a form posted without an Origin header, and a phone sends none.
		if (Number(event.request.headers.get('content-length') ?? 0) > MAX_UPLOAD) return refuse(413, 'That file is too large.');
		if (!event.request.headers.get('content-type')?.startsWith('application/pdf')) return refuse(400, 'Choose a statement PDF.');
		const pdf = await event.request.arrayBuffer();
		if (pdf.byteLength > MAX_UPLOAD) return refuse(413, 'That file is too large.');
		// Into the form the web's Import page reads, so its own checks still apply.
		const form = new FormData();
		form.append('file', new File([pdf], 'statement.pdf', { type: 'application/pdf' }));
		request = new Request(event.url, { method: 'POST', body: form });
	} else {
		const form = await readForm(event.request);
		if (form instanceof Response) return form;
		request = new Request(event.url, { method: 'POST', body: form });
	}
	try {
		const out = await actions[name]({ ...event, request } as never);
		if (isActionFailure(out)) return refuse(out.status, (out.data as unknown as { error?: string } | undefined)?.error ?? 'That did not work. Try again.');
		return answer({ ok: true });
	} catch (err) {
		if (isRedirect(err)) {
			const to = new URL(err.location, event.url).searchParams;
			return answer({ ok: true, ...(to.get('id') ? { id: to.get('id') } : {}), ...(to.has('done') ? { done: Number(to.get('done')) || 0 } : {}) });
		}
		if (isHttpError(err)) return refuse(err.status, err.body.message);
		throw err;
	}
};
