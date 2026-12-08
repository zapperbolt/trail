import { afterEach, describe, expect, it } from 'vitest';
import { listHiddenRecurring } from '$lib/server/ledger';
import { closeTestDbs } from '$lib/server/pgtest';
import { testDb } from '$lib/server/testdb';
import { actions } from './+page.server';

afterEach(closeTestDbs);

const hide = (db: D1Database, fields: Record<string, string>) => {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	return actions.hide({ request: new Request('https://trail.test/subscriptions', { method: 'POST', body }), platform: { env: { DB: db } } } as never);
};

describe('hiding a subscription', () => {
	it('hides the one shown, even when it is shown under a longer spelling', async () => {
		const db = await testDb();
		// Two spellings taken as one subscription, kept under "google" and shown with the latest name.
		await hide(db, { name: 'Google GOOGLE*ONE 14M', key: 'google' });
		expect((await listHiddenRecurring(db)).map((h) => h.key)).toEqual(['google']);
	});
	it('takes no key that is not a shop name', async () => {
		const db = await testDb();
		await hide(db, { name: 'NETFLIX.COM', key: 'manual:1' });
		await hide(db, { name: 'SPOTIFY', key: '' });
		expect((await listHiddenRecurring(db)).map((h) => h.key).sort()).toEqual(['netflix com', 'spotify']);
	});
});
