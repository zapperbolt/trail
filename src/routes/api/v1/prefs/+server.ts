import { answer } from '$lib/server/api';
import { load } from '../../../+layout.server';
import type { RequestHandler } from './$types';

/**
 * What every web page gets from the shared layout: this person's colours, light or dark,
 * whether amounts are hidden, the pay day and the "to check" count. The app styles itself from it.
 */
export const GET: RequestHandler = async (event) => {
	const { theme, mode, hideAmounts, payRule, reviewCount } = (await load(event as never)) as {
		theme: { p1: string; p2: string };
		mode: string;
		hideAmounts: boolean;
		payRule: unknown;
		reviewCount: number;
	};
	return answer({ theme, mode, hideAmounts, payRule, reviewCount });
};
