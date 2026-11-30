import { error, fail, redirect } from '@sveltejs/kit';
import { parseStatement, type ParsedStatement } from '$lib/server/statement';
import { importRows, statusOf } from '$lib/server/statement-import';
import type { Actions, PageServerLoad } from './$types';

const MAX_BYTES = 8_000_000;
/** A parsed statement waits here for an hour while the owner looks it over. */
const TTL = 3600;
const ID = /^[0-9a-f-]{36}$/;

async function pending(kv: KVNamespace, id: string | null): Promise<ParsedStatement | null> {
	if (!id || !ID.test(id)) return null;
	return kv.get<ParsedStatement>(`import:${id}`, 'json');
}

export const load: PageServerLoad = async ({ url, platform }) => {
	const id = url.searchParams.get('id');
	if (!id) return { preview: null, done: Number(url.searchParams.get('done') ?? '') || null };
	const statement = await pending(platform!.env.RAW, id);
	if (!statement) throw error(404, 'That upload has expired. Upload the statement again.');
	const status = await statusOf(platform!.env.DB, statement.rows);
	return {
		done: null,
		preview: {
			id,
			accounts: statement.accounts.filter((a) => a.rows > 0),
			warnings: statement.warnings,
			rows: statement.rows.map((r, i) => ({
				i,
				date: r.date,
				counterparty: r.counterparty,
				type: r.type,
				direction: r.direction,
				flow: r.flow,
				amount_minor: r.amount_minor,
				status: status[i].status,
				matchId: status[i].status === 'matched' ? status[i].id : null
			}))
		}
	};
};

export const actions: Actions = {
	upload: async ({ request, platform }) => {
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || file.size === 0) return fail(400, { error: 'Choose a statement PDF.' });
		if (file.size > MAX_BYTES) return fail(400, { error: 'That file is too large.' });
		let pages: string[];
		try {
			// Loaded only here: the PDF reader is big and nothing else needs it.
			const { extractText, getDocumentProxy } = await import('unpdf');
			const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
			pages = (await extractText(pdf, { mergePages: false })).text;
		} catch {
			return fail(400, { error: 'Could not read that file. Upload the PDF statement from DBS digibank, not a photo or scan.' });
		}
		const statement = parseStatement(pages);
		if (statement.rows.length === 0) {
			return fail(400, { error: statement.warnings[0] ?? 'No transactions were found in that statement.' });
		}
		// Only the parsed entries are kept, and only until they are imported.
		const id = crypto.randomUUID();
		await platform!.env.RAW.put(`import:${id}`, JSON.stringify(statement), { expirationTtl: TTL });
		throw redirect(303, `/import?id=${id}`);
	},
	confirm: async ({ request, platform }) => {
		const f = await request.formData();
		const id = String(f.get('id') ?? '');
		const statement = await pending(platform!.env.RAW, id);
		if (!statement) return fail(400, { error: 'That upload has expired. Upload the statement again.' });
		const picked = new Set(f.getAll('row').map((v) => Number(v)));
		const status = await statusOf(platform!.env.DB, statement.rows);
		// An entry imported before is never written twice, whatever was ticked.
		const rows = statement.rows.filter((_, i) => picked.has(i) && status[i].status !== 'imported');
		const added = await importRows(platform!.env.DB, statement, rows);
		await platform!.env.RAW.delete(`import:${id}`);
		throw redirect(303, `/import?done=${added}`);
	},
	cancel: async ({ request, platform }) => {
		const id = String((await request.formData()).get('id') ?? '');
		if (ID.test(id)) await platform!.env.RAW.delete(`import:${id}`);
		throw redirect(303, '/import');
	}
};
