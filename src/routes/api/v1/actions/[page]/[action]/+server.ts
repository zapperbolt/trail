import type { RequestHandler } from '@sveltejs/kit';
import { runAction, type AnyAction } from '$lib/server/api-write';
import { actions as accounts } from '../../../../../accounts/+page.server';
import { actions as add } from '../../../../../add/+page.server';
import { actions as budgets } from '../../../../../budgets/+page.server';
import { actions as review } from '../../../../../review/+page.server';
import { actions as settings } from '../../../../../settings/+page.server';
import { actions as subscriptions } from '../../../../../subscriptions/+page.server';

/**
 * The changes the phone app may make: each is the web page's own form action, run unchanged.
 * Left out on purpose: the bank senders Trail accepts mail from, which stay on the website.
 * Statement uploads have their own route (../../import), as they send a file, not fields.
 */
const ALLOWED: Record<string, { actions: Record<string, AnyAction>; names: readonly string[] }> = {
	add: { actions: add, names: ['save'] },
	budgets: { actions: budgets, names: ['addGoal', 'saveToGoal', 'deleteGoal', 'setOverall', 'setCategory'] },
	accounts: { actions: accounts, names: ['add', 'remove', 'save', 'balance', 'addCard', 'unlink'] },
	subscriptions: { actions: subscriptions, names: ['add', 'remove', 'hide', 'unhide'] },
	// sortGuess asks the AI for categories; reread reads one stored email again with the current
	// reader. Both run unchanged, so every value still has to appear in the email itself.
	review: { actions: review, names: ['sortSave', 'sortGuess', 'reread', 'confirmMatch', 'dismissMatch'] },
	settings: {
		actions: settings,
		names: [
			'setTheme',
			'setMode',
			'toggleHide',
			'toggleDigest',
			'payDay',
			'addCategory',
			'categoryType',
			'renameCategory',
			'deleteCategory',
			'addRule',
			'deleteRule',
			'fillCategories',
			// Sign-in and people: the same checks as the web (host only where it says so, DELETE typed out).
			'changeEmail',
			'signOutEverywhere',
			'removePasskey',
			'invite',
			'uninvite',
			'removePerson',
			'deleteAccount',
			'wipe'
		]
	}
};

export const POST: RequestHandler = (event) => {
	const { page, action } = event.params as { page: string; action: string };
	// Own keys only, so names like "__proto__" or "toString" reach nothing.
	const entry = Object.hasOwn(ALLOWED, page) ? ALLOWED[page] : undefined;
	const run = entry?.names.includes(action) && Object.hasOwn(entry.actions, action) ? entry.actions[action] : undefined;
	return runAction(run, event);
};
