// What each account holds now: the balance last set for it (by hand or from a
// statement), moved by everything recorded since. Shared by Home and Accounts
// so both show the same figures.
import type { AccountActivity, AccountRow } from './ledger';

/** A bank account holds money; a credit card owes it, so spending on it adds to what is owed. */
export function estimateBalance(a: Pick<AccountRow, 'kind' | 'balance_minor'>, sinceBalance: number): number | null {
	if (a.balance_minor === null) return null;
	return a.kind === 'credit' ? a.balance_minor - sinceBalance : a.balance_minor + sinceBalance;
}

export interface Totals {
	/** Everything held less everything owed on cards. Null when no account has a balance. */
	total: number | null;
	/** The part of `total` held in savings accounts. */
	savings: number;
	/** How many accounts have a balance. */
	counted: number;
}

/** Adds up the accounts that have a balance. Cards linked to an account are part of it, so they are skipped. */
export function totals(accounts: AccountRow[], activity: AccountActivity[]): Totals {
	const since = new Map(activity.map((a) => [a.account_id, a.since_balance]));
	let total = 0;
	let savings = 0;
	let counted = 0;
	for (const a of accounts) {
		if (a.linked_to !== null) continue;
		const b = estimateBalance(a, since.get(a.id) ?? 0);
		if (b === null) continue;
		counted++;
		total += a.kind === 'credit' ? -b : b;
		if (a.is_savings) savings += b;
	}
	return { total: counted ? total : null, savings, counted };
}
