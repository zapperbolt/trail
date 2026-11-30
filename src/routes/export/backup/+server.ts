import { exportAll } from '$lib/server/maintenance';
import type { RequestHandler } from './$types';

/** Full JSON backup of the ledger, downloaded from Settings. */
export const GET: RequestHandler = async ({ platform }) => {
	const body = await exportAll(platform!.env.DB);
	return new Response(body, {
		headers: {
			'content-type': 'application/json',
			'content-disposition': `attachment; filename="trail-backup-${new Date().toISOString().slice(0, 10)}.json"`
		}
	});
};
