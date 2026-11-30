// Whose pay day the current work is for. A person's month starts on their pay
// day (see ../payday.ts), which is a per-person setting ("pay_day").
//
// It is set once per request (hooks.server.ts) or per person in the hourly job
// (digest.ts), and the month helpers in ledger.ts and insights.ts read it from
// here, so every screen agrees without each one passing it along. With nothing
// set, months are plain calendar months.
// Relative imports only: the worker bundles this file.
import { AsyncLocalStorage } from 'node:async_hooks';
import { cleanRule, DEFAULT_RULE, type PayRule } from '../payday';

const store = new AsyncLocalStorage<PayRule>();

/** The pay-day rule for the person this request or job is for. */
export const payRule = (): PayRule => store.getStore() ?? DEFAULT_RULE;

/** Runs `fn` with months starting on this rule's pay day. */
export const withPayRule = <T>(rule: unknown, fn: () => T): T => store.run(cleanRule(rule), fn);

/** Reads a person's pay-day rule from their settings. */
export async function readPayRule(db: D1Database): Promise<PayRule> {
	const r = await db
		.prepare(`SELECT value FROM settings WHERE key = 'pay_day'`)
		.first<{ value: string }>()
		.catch(() => null);
	return cleanRule(r?.value ?? null);
}
