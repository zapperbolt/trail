import { afterEach, expect, it } from 'vitest';
import { createManual } from '$lib/server/ledger';
import { closeTestDbs, pgTestDb } from '$lib/server/pgtest';
import { testKv } from '$lib/server/testdb';
import { tenantEnv, ensureOwner, userById, type BaseEnv } from '$lib/server/tenant';
import { load as accounts } from '../../accounts/+page.server';
import { load as add } from '../../add/+page.server';
import { load as budgets } from '../../budgets/+page.server';
import { load as calendar } from '../../calendar/+page.server';
import { load as insights } from '../../insights/+page.server';
import { load as review } from '../../review/+page.server';
import { load as settings } from '../../settings/+page.server';
import { load as subscriptions } from '../../subscriptions/+page.server';

afterEach(closeTestDbs);

/** Paths to anything JSON would lose or change: Maps, Sets, Dates, undefined, NaN. */
function lossy(v: unknown, at = ''): string[] {
	if (v instanceof Map || v instanceof Set || v instanceof Date) return [`${at}: ${v.constructor.name}`];
	if (v === undefined) return [`${at}: undefined`];
	if (typeof v === 'number' && !Number.isFinite(v)) return [`${at}: ${v}`];
	if (Array.isArray(v)) return v.flatMap((x, i) => lossy(x, `${at}[${i}]`));
	if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => (x === undefined ? [] : lossy(x, `${at}.${k}`)));
	return [];
}

it('every screen the app reads survives being sent as JSON', async () => {
	const t = await pgTestDb();
	const base: BaseEnv = { DB: t.directory, DB_FOR: t.forUser, RAW: testKv(), INBOX_ADDRESS: 'alerts-owner@example.test', OWNER_EMAIL: 'owner@example.test' };
	await ensureOwner(base);
	const user = (await userById(t.directory, 1))!;
	const env = tenantEnv(base, user);
	await createManual(env.DB, { direction: 'debit', amount_minor: 1250, currency: 'SGD', counterparty: 'Shop', occurred_at: new Date().toISOString(), category_id: null, note: null, ignored: false });
	const event = { url: new URL('https://trail.test/x'), params: {}, platform: { env }, locals: { user: { id: 1, email: user.email, admin: true }, authed: true } };
	for (const [name, load] of Object.entries({ accounts, add, budgets, calendar, insights, review, settings, subscriptions })) {
		expect(lossy(await (load as (e: never) => unknown)(event as never), name), name).toEqual([]);
	}
});
