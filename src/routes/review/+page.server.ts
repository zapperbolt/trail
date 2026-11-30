import { fail } from '@sveltejs/kit';
import { ingestEmail } from '$lib/server/ingest';
import { dismissedSet, findDoubleCharges, suggestRefunds, suggestTransfers } from '$lib/server/insights';
import {
	confirmRefund,
	confirmTransfer,
	dismissMatch,
	getRows,
	ignoreRow,
	listDismissed,
	listReview,
	matchCandidates
} from '$lib/server/ledger';
import type { AiRunner } from '$lib/server/parse/extract';
import { guessSort, loadSort, saveSort } from '$lib/server/sort-page';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform }) => {
	const db = platform!.env.DB;
	const [rows, candidates, dismissed, sort] = await Promise.all([listReview(db), matchCandidates(db), listDismissed(db), loadSort(db)]);
	const skip = dismissedSet(dismissed);
	const pairs = [...suggestTransfers(candidates, skip), ...suggestRefunds(candidates, skip), ...findDoubleCharges(candidates, skip)];
	const byId = new Map((await getRows(db, [...new Set(pairs.flatMap((p) => [p.a, p.b]))])).map((r) => [r.id, r]));
	const matches = pairs
		.map((p) => ({ kind: p.kind, a: byId.get(p.a)!, b: byId.get(p.b)! }))
		.filter((m) => m.a && m.b);
	return { rows, matches, sort };
};

const KINDS = ['transfer', 'refund', 'double'] as const;
type Kind = (typeof KINDS)[number];

async function readPair(request: Request) {
	const f = await request.formData();
	const kind = String(f.get('kind')) as Kind;
	const a = Number(f.get('a'));
	const b = Number(f.get('b'));
	if (!KINDS.includes(kind) || !Number.isInteger(a) || !Number.isInteger(b) || a === b) return null;
	return { kind, a, b };
}

export const actions: Actions = {
	sortSave: async ({ request, platform }) => saveSort(platform!.env.DB, await request.formData()),
	sortGuess: async ({ platform }) => guessSort(platform!.env.DB, platform!.env.AI as unknown as AiRunner | undefined),
	/**
	 * Re-reads ONE stored email with the current parser. Only parser-owned
	 * columns change; the owner's corrections are kept. The page calls this
	 * once per email so each request stays small.
	 */
	reread: async ({ request, platform }) => {
		const env = platform!.env;
		const id = Number((await request.formData()).get('id'));
		if (!Number.isInteger(id)) return fail(400, { error: 'bad id' });
		const src = await env.DB.prepare(
			`SELECT r.gmail_id, r.raw_ref FROM transactions t JOIN raw_emails r ON r.id = t.raw_email_id WHERE t.id = ?`
		)
			.bind(id)
			.first<{ gmail_id: string; raw_ref: string | null }>();
		if (!src?.raw_ref) return fail(404, { error: 'original email not available' });
		const raw = await env.RAW.get(src.raw_ref);
		if (!raw) return fail(404, { error: 'original email expired' });
		const out = await ingestEmail(
			{ DB: env.DB, RAW: env.RAW, AI: env.AI as unknown as AiRunner },
			{ gmailId: src.gmail_id, raw, reparse: true }
		);
		return { reread: out.status };
	},
	/** The owner agrees with a suggested pair (never applied on its own). */
	confirmMatch: async ({ request, platform }) => {
		const db = platform!.env.DB;
		const p = await readPair(request);
		if (!p) return fail(400, { error: 'bad pair' });
		if (p.kind === 'transfer') await confirmTransfer(db, p.a, p.b);
		else if (p.kind === 'refund') await confirmRefund(db, p.a, p.b);
		else await ignoreRow(db, p.b);
		return { ok: true };
	},
	dismissMatch: async ({ request, platform }) => {
		const p = await readPair(request);
		if (!p) return fail(400, { error: 'bad pair' });
		await dismissMatch(platform!.env.DB, p.kind, p.a, p.b);
		return { ok: true };
	}
};
