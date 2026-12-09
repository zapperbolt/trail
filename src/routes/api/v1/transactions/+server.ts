import { readScreen } from '$lib/server/api-read';
import { load } from '../../../transactions/+page.server';
import type { RequestHandler } from './$types';

/**
 * Activity for the phone: the web Activity page's own load, with the same filters from the URL
 * (m, q, f, cat, acc, min, max, from, to), plus the month's name and the "to check" count.
 */
export const GET: RequestHandler = (event) => readScreen(load as never, event);
