import { readScreen } from '$lib/server/api-read';
import { load } from '../../../../transactions/[id]/+page.server';
import type { RequestHandler } from './$types';

/** One transaction for the phone: what its web page shows. */
export const GET: RequestHandler = (event) => readScreen(load as never, event);
