import { json } from '@sveltejs/kit';
import { readScreen } from '$lib/server/api-read';
import { load as accounts } from '../../../../accounts/+page.server';
import { load as add } from '../../../../add/+page.server';
import { load as budgets } from '../../../../budgets/+page.server';
import { load as calendar } from '../../../../calendar/+page.server';
import { load as insights } from '../../../../insights/+page.server';
import { load as review } from '../../../../review/+page.server';
import { load as settings } from '../../../../settings/+page.server';
import { load as subscriptions } from '../../../../subscriptions/+page.server';
import { load as layout } from '../../../../+layout.server';
import type { RequestHandler } from './$types';

// Only these, by name: nothing else under /api can be reached through this route.
// On the web, Settings shows the look and the pay day from the shared layout; the app gets them here.
const settingsAndPrefs = async (event: never) => {
	const [page, shared] = (await Promise.all([settings(event), layout(event)])) as [object, { mode: string; hideAmounts: boolean; payRule: unknown }];
	return { ...page, mode: shared.mode, hideAmounts: shared.hideAmounts, payRule: shared.payRule };
};

const SCREENS: Record<string, (event: never) => unknown> = { accounts, add, budgets, calendar, insights, review, settings: settingsAndPrefs, subscriptions };

/** One screen for the phone, read with the same query string its web page takes (m, d and so on). */
export const GET: RequestHandler = (event) => {
	const load = Object.hasOwn(SCREENS, event.params.screen) ? SCREENS[event.params.screen] : null;
	if (!load) return json({ error: 'Not found.' }, { status: 404 });
	return readScreen(load, event);
};
