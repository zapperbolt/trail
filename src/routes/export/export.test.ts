import { afterEach, describe, expect, it } from 'vitest';
import { closeTestDbs } from '$lib/server/pgtest';
import { testDb } from '$lib/server/testdb';
import { GET } from './+server';

afterEach(closeTestDbs);

const get = (db: D1Database) =>
	GET({ url: new URL('https://example.test/export?from=2026-11-01&to=2026-11-30'), platform: { env: { DB: db } } } as never) as Promise<Response>;

describe('CSV export', () => {
	it('shows money leaving as negative, a transfer out included', async () => {
		const db = await testDb();
		const add = (direction: string, flow: string | null, amount: number, name: string) =>
			db
				.prepare(
					`INSERT INTO transactions (source, received_at, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at)
					 VALUES ('manual', '2026-11-05T04:00:00.000Z', ?, ?, ?, 'SGD', ?, '2026-11-05T04:00:00.000Z')`
				)
				.bind(direction, flow, amount, name)
				.run();
		await add('debit', 'out', 1250, 'SPENT');
		await add('credit', 'in', 300, 'GOT');
		await add('transfer', 'out', 5000, 'MOVED OUT');
		await add('transfer', 'in', 5000, 'MOVED IN');
		await add('transfer', null, 700, 'UNKNOWN WAY');
		const amount = Object.fromEntries(
			(await (await get(db)).text())
				.trim()
				.split(/\r?\n/)
				.slice(1)
				.map((line) => line.split(','))
				.map((c) => [c[4], c[2]])
		);
		expect(amount).toEqual({ SPENT: '-12.50', GOT: '3.00', 'MOVED OUT': '-50.00', 'MOVED IN': '50.00', 'UNKNOWN WAY': '7.00' });
	});

	it('says a row is in totals only when Home counts it', async () => {
		const db = await testDb();
		const add = async (direction: string, flow: string | null, name: string, dupOf: number | null = null, confirmed: string | null = null) =>
			(await db
				.prepare(
					`INSERT INTO transactions (source, received_at, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at, possible_dup_of, confirmed_at)
					 VALUES ('manual', '2026-11-05T04:00:00.000Z', ?, ?, 100, 'SGD', ?, '2026-11-05T04:00:00.000Z', ?, ?) RETURNING id`
				)
				.bind(direction, flow, name, dupOf, confirmed)
				.first<{ id: number }>())!.id;
		const first = await add('debit', 'out', 'SPENT');
		await add('debit', 'out', 'COPY', first);
		await add('debit', 'out', 'CHECKED COPY', first, '2026-11-06T00:00:00.000Z');
		await add('transfer', 'out', 'MOVED');
		const counted = Object.fromEntries(
			(await (await get(db)).text())
				.trim()
				.split(/\r?\n/)
				.slice(1)
				.map((line) => line.split(','))
				.map((c) => [c[4], c[8]])
		);
		expect(counted).toEqual({ SPENT: 'yes', COPY: 'no', 'CHECKED COPY': 'yes', MOVED: 'no' });
	});

	it('refuses to hand over a list it would have to cut short', async () => {
		const db = await testDb();
		await db
			.prepare(
				`INSERT INTO transactions (source, received_at, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_occurred_at)
				 SELECT 'manual', '2026-11-05T04:00:00.000Z', 'debit', 'out', 100, 'SGD', '2026-11-05T04:00:00.000Z' FROM generate_series(1, 20001)`
			)
			.run();
		await expect(get(db)).rejects.toMatchObject({ status: 400 });
	});
});
