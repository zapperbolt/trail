import type { RequestHandler } from '@sveltejs/kit';
import { refuse } from '$lib/server/api';
import { runAction, type AnyAction } from '$lib/server/api-write';
import { getRow } from '$lib/server/ledger';
import { actions } from '../../../../../transactions/[id]/+page.server';

/** What the phone may do to one transaction: the web page's own actions. */
const NAMES = ['save', 'paidBack', 'addSplit', 'deleteSplit'] as const;

export const POST: RequestHandler = async (event) => {
	const { id, action } = event.params as { id: string; action: string };
	const run = (NAMES as readonly string[]).includes(action) && Object.hasOwn(actions, action) ? (actions as Record<string, AnyAction>)[action] : undefined;
	if (!run) return refuse(404, 'Not found.');
	// Only a transaction this person can see. Row-level security already stops the change;
	// this makes the answer say so instead of "done".
	const n = Number(id);
	if (!Number.isInteger(n) || n <= 0 || !(await getRow(event.platform!.env.DB, n))) return refuse(404, 'Not found.');
	return runAction(run, event);
};
