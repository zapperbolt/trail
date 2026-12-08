import { describe, expect, it } from 'vitest';
import {
	budgetLevel,
	buildInsights,
	csvCell,
	detectRecurring,
	dismissedSet,
	findDoubleCharges,
	findLeaks,
	forecastSpend,
	merchantKey,
	monthProgress,
	suggestRefunds,
	suggestTransfers,
	toCsv,
	todayRange,
	upcoming,
	type Charge,
	type MatchRow
} from './insights';

// 12 Nov 2026, 10:00 in Singapore.
const NOW = new Date('2026-11-12T02:00:00Z');

const row = (r: Partial<MatchRow> & { id: number }): MatchRow => ({
	direction: 'debit',
	amount_minor: 1000,
	currency: 'SGD',
	counterparty: 'Shop',
	occurred_at: '2026-11-10T04:00:00Z',
	account_id: null,
	transfer_group_id: null,
	refund_of_id: null,
	...r
});

describe('monthProgress', () => {
	it('counts today as elapsed and as remaining in the current month', () => {
		expect(monthProgress('2026-11', NOW)).toEqual({ daysInMonth: 30, elapsed: 12, remaining: 19, state: 'current' });
	});
	it('uses Singapore time at the month boundary', () => {
		// 30 Nov 23:30 UTC is already 1 Dec in Singapore.
		expect(monthProgress('2026-12', new Date('2026-11-30T23:30:00Z')).state).toBe('current');
	});
	it('handles past and future months', () => {
		expect(monthProgress('2026-10', NOW)).toMatchObject({ elapsed: 31, remaining: 0, state: 'past' });
		expect(monthProgress('2027-02', NOW)).toMatchObject({ elapsed: 0, remaining: 28, state: 'future' });
	});
});

describe('forecast', () => {
	const p = monthProgress('2026-11', NOW);
	it('projects the run rate to month end', () => {
		expect(forecastSpend(60_000, p)).toBe(150_000);
	});
	it('leaves a past month as it is', () => {
		expect(forecastSpend(60_000, monthProgress('2026-10', NOW))).toBe(60_000);
	});
});

describe('budgetLevel', () => {
	it('steps at 50, 80 and 100 percent', () => {
		expect(budgetLevel(49, 100).level).toBe('ok');
		expect(budgetLevel(50, 100).level).toBe('half');
		expect(budgetLevel(80, 100).level).toBe('warn');
		expect(budgetLevel(100, 100)).toEqual({ pct: 100, level: 'over' });
	});
});

describe('merchantKey', () => {
	it('drops reference codes so the same merchant groups together', () => {
		expect(merchantKey('GRAB*A-7XK2 12345')).toBe(merchantKey('Grab* a-9PQ1'));
		expect(merchantKey('NETFLIX.COM')).toBe('netflix com');
		expect(merchantKey(null)).toBe('');
	});
});

const monthly = (name: string, amounts: number[], startMonth = 6): Charge[] =>
	amounts.map((a, i) => ({
		id: i + 1,
		counterparty: name,
		amount_minor: a,
		occurred_at: new Date(Date.UTC(2026, startMonth + i, 5, 3)).toISOString()
	}));

describe('detectRecurring', () => {
	it('finds a monthly subscription and its next date', () => {
		const [r] = detectRecurring(monthly('Netflix', [1598, 1598, 1598, 1598, 1598]), NOW);
		expect(r).toMatchObject({ name: 'Netflix', cadence: 'monthly', amount: 1598, monthly: 1598, count: 5, hike: null });
		expect(r.next.slice(0, 10)).toBe('2026-12-06');
	});
	it('flags a price rise on the latest charge', () => {
		const [r] = detectRecurring(monthly('Spotify', [1098, 1098, 1098, 1298]), new Date('2026-10-20T00:00:00Z'));
		expect(r.hike).toEqual({ from: 1098, to: 1298, pct: 18 });
	});
	it('does not call a bill that moves every month a price rise', () => {
		const [r] = detectRecurring(monthly('SP Services', [8100, 9300, 7600, 8800, 9400]), NOW);
		expect(r).toMatchObject({ cadence: 'monthly', hike: null });
	});
	it('does not take payments to a person as a subscription when the last one is far off the others', () => {
		const at = (iso: string, amount: number, id: number): Charge => ({ id, counterparty: 'VISXXX BALASXXXXXXXXXX', amount_minor: amount, occurred_at: iso });
		const paid = [at('2026-10-09T04:00:00.000Z', 2630, 1), at('2026-11-11T16:08:00.000Z', 3400, 2), at('2026-12-06T08:48:00.000Z', 70588, 3)];
		expect(detectRecurring(paid, new Date('2026-12-08T07:00:00Z'))).toEqual([]);
		// An odd one earlier in the series still lets a steady one through.
		const [r] = detectRecurring(monthly('Netflix', [1598, 9900, 1598, 1598, 1598]), NOW);
		expect(r).toMatchObject({ amount: 1598 });
	});
	it('ignores a series that has stopped', () => {
		expect(detectRecurring(monthly('Gym', [8000, 8000, 8000], 1), NOW)).toEqual([]);
	});
	it('ignores irregular spending at the same merchant', () => {
		const charges: Charge[] = [3, 4, 11, 12, 30, 41].map((d, i) => ({
			id: i,
			counterparty: 'FairPrice',
			amount_minor: 2000 + i * 900,
			occurred_at: new Date(Date.UTC(2026, 9, d)).toISOString()
		}));
		expect(detectRecurring(charges, NOW)).toEqual([]);
	});
	it('turns a weekly charge into a monthly cost', () => {
		const weekly: Charge[] = [0, 7, 14, 21, 28].map((d, i) => ({
			id: i,
			counterparty: 'Cleaner',
			amount_minor: 6000,
			occurred_at: new Date(Date.UTC(2026, 9, 10 + d)).toISOString()
		}));
		expect(detectRecurring(weekly, NOW)[0]).toMatchObject({ cadence: 'weekly', monthly: 26_000 });
	});
});

describe('findDoubleCharges', () => {
	it('pairs the same charge made twice within five minutes', () => {
		const rows = [
			row({ id: 1, occurred_at: '2026-11-10T04:00:00Z' }),
			row({ id: 2, occurred_at: '2026-11-10T04:02:00Z' }),
			row({ id: 3, occurred_at: '2026-11-10T06:00:00Z' })
		];
		expect(findDoubleCharges(rows)).toEqual([{ kind: 'double', a: 1, b: 2 }]);
	});
	it('skips a pair the owner dismissed', () => {
		const rows = [row({ id: 1 }), row({ id: 2, occurred_at: '2026-11-10T04:01:00Z' })];
		expect(findDoubleCharges(rows, dismissedSet([{ kind: 'double', a_id: 1, b_id: 2 }]))).toEqual([]);
	});
});

describe('suggestTransfers', () => {
	it('pairs money out with the same amount in within a day', () => {
		const rows = [
			row({ id: 1, amount_minor: 50_000, account_id: 1 }),
			row({ id: 2, direction: 'credit', amount_minor: 50_000, account_id: 2, occurred_at: '2026-11-10T04:05:00Z' }),
			row({ id: 3, direction: 'credit', amount_minor: 50_000, occurred_at: '2026-11-14T04:05:00Z' })
		];
		expect(suggestTransfers(rows)).toEqual([{ kind: 'transfer', a: 1, b: 2 }]);
	});
	it('does not pair two alerts from the same account', () => {
		const rows = [row({ id: 1, account_id: 1 }), row({ id: 2, direction: 'credit', account_id: 1 })];
		expect(suggestTransfers(rows)).toEqual([]);
	});
	it('leaves rows already marked as a transfer alone', () => {
		const rows = [row({ id: 1, transfer_group_id: 1 }), row({ id: 2, direction: 'credit' })];
		expect(suggestTransfers(rows)).toEqual([]);
	});
});

describe('suggestRefunds', () => {
	it('links money back to the earlier spend, preferring the exact amount', () => {
		const rows = [
			row({ id: 1, counterparty: 'Lazada', amount_minor: 9000, occurred_at: '2026-10-01T00:00:00Z' }),
			row({ id: 2, counterparty: 'Lazada', amount_minor: 4500, occurred_at: '2026-10-20T00:00:00Z' }),
			row({ id: 3, counterparty: 'LAZADA', direction: 'refund', amount_minor: 9000, occurred_at: '2026-11-01T00:00:00Z' })
		];
		expect(suggestRefunds(rows)).toEqual([{ kind: 'refund', a: 1, b: 3 }]);
	});
	it('ignores money back that is larger than any spend, or already linked', () => {
		const rows = [
			row({ id: 1, counterparty: 'Lazada', amount_minor: 1000, occurred_at: '2026-10-01T00:00:00Z' }),
			row({ id: 2, counterparty: 'Lazada', direction: 'refund', amount_minor: 5000, occurred_at: '2026-10-05T00:00:00Z' }),
			row({ id: 3, counterparty: 'Lazada', direction: 'refund', amount_minor: 1000, refund_of_id: 1, occurred_at: '2026-10-06T00:00:00Z' })
		];
		expect(suggestRefunds(rows)).toEqual([]);
	});
});

describe('insights', () => {
	it('finds small repeated spends', () => {
		const charges: Charge[] = [1, 2, 3, 4].map((i) => ({ id: i, counterparty: 'Kopitiam', amount_minor: 450, occurred_at: '' }));
		charges.push({ id: 9, counterparty: 'Kopitiam', amount_minor: 9000, occurred_at: '' });
		expect(findLeaks(charges)).toEqual([{ name: 'Kopitiam', count: 4, total: 1800 }]);
	});
	it('writes plain sentences for the changes that matter', () => {
		const lines = buildInsights({
			spend: 135_000,
			prevSpend: 100_000,
			categories: [
				{ name: 'Food & drink', total: 54_000 },
				{ name: 'Transport', total: 10_100 }
			],
			prevCategories: [
				{ name: 'Food & drink', total: 40_000 },
				{ name: 'Transport', total: 10_000 }
			],
			leaks: [],
			recurring: [],
			doubles: 1
		}).map((l) => l.text);
		expect(lines).toEqual([
			'Spending is up 35% on the same point last month (S$1,350.00 against S$1,000.00).',
			'Food & drink is up 35% (S$540.00 against S$400.00).',
			'1 possible double charge to look at.'
		]);
	});
});

describe('csv', () => {
	it('quotes commas and quotes, and defuses formulas', () => {
		expect(csvCell('a,b')).toBe('"a,b"');
		expect(csvCell('say "hi"')).toBe('"say ""hi"""');
		expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
		expect(csvCell(-12.5)).toBe('-12.5');
		expect(csvCell('-12.50')).toBe('-12.50');
		expect(csvCell('-1+1')).toBe("'-1+1");
		expect(toCsv(['a', 'b'], [['x', null]])).toBe('a,b\r\nx,\r\n');
	});
});

describe('today', () => {
	it('uses Singapore midnight as the start of the day', () => {
		expect(todayRange(NOW)).toEqual({ start: '2026-11-11T16:00:00.000Z', end: '2026-11-12T16:00:00.000Z' });
	});
});

describe('upcoming', () => {
	it('lists charges due soon, soonest first, and keeps a late one as due now', () => {
		const rec = detectRecurring(
			[...monthly('Netflix', [1598, 1598, 1598, 1598, 1598]), ...monthly('Gym', [8000, 8000, 8000, 8000, 8000]).map((c) => ({
				...c,
				id: c.id + 10,
				occurred_at: new Date(Date.parse(c.occurred_at) + 6 * 86_400_000).toISOString()
			}))],
			new Date('2026-12-06T02:00:00Z')
		);
		const due = upcoming(rec, new Date('2026-12-06T02:00:00Z'), 7);
		expect(due.map((d) => [d.name, d.inDays])).toEqual([
			['Netflix', 0],
			['Gym', 6]
		]);
		expect(upcoming(rec, new Date('2026-12-06T02:00:00Z'), 3).map((d) => d.name)).toEqual(['Netflix']);
	});
});

describe('subscriptions added by hand', () => {
	it('finds the next day a charge falls on', async () => {
		const { nextOccurrence } = await import('./insights');
		expect(nextOccurrence('2026-01-31', 'monthly', '2026-02-10')).toBe('2026-02-28');
		expect(nextOccurrence('2026-01-31', 'monthly', '2026-03-01')).toBe('2026-03-31');
		expect(nextOccurrence('2026-11-20', 'monthly', '2026-11-20')).toBe('2026-11-20');
		expect(nextOccurrence('2026-11-06', 'weekly', '2026-11-20')).toBe('2026-11-20');
		expect(nextOccurrence('2026-11-06', 'weekly', '2026-11-21')).toBe('2026-11-27');
		expect(nextOccurrence('2024-02-29', 'yearly', '2026-11-20')).toBe('2027-02-28');
		expect(nextOccurrence('2027-05-01', 'monthly', '2026-11-20')).toBe('2027-05-01');
	});
	it('lists them with the detected ones, replacing a detected one of the same name', async () => {
		const { withManual } = await import('./insights');
		const detected = [{ key: 'netflix', name: 'NETFLIX.COM', cadence: 'monthly' as const, amount: 1500, monthly: 1500, count: 4, last: '', next: '', lastId: 9, hike: null }];
		const out = withManual(
			detected,
			[
				{ id: 1, name: 'Netflix', amount_minor: 1998, cadence: 'monthly', anchor_date: '2026-11-25' },
				{ id: 2, name: 'Gym', amount_minor: 120_000, cadence: 'yearly', anchor_date: '2026-01-10' }
			],
			new Date('2026-11-20T03:00:00Z')
		);
		expect(out.map((r) => [r.name, r.amount, r.monthly, r.next, r.manualId])).toEqual([
			['Netflix', 1998, 1998, '2026-11-25T04:00:00.000Z', 1],
			['Gym', 120_000, 10_000, '2027-01-10T04:00:00.000Z', 2]
		]);
	});
});

describe('balance and goals', () => {
	it('works the balance back day by day from what there is now', async () => {
		const { balanceSeries } = await import('./insights');
		const out = balanceSeries(10_000, [{ day: '2026-11-20', net: -500 }, { day: '2026-11-19', net: 2000 }], new Date('2026-11-20T03:00:00Z'), 3);
		expect(out).toEqual([
			{ day: '2026-11-18', balance: 8500 },
			{ day: '2026-11-19', balance: 10_500 },
			{ day: '2026-11-20', balance: 10_000 }
		]);
	});
	it('says what a goal needs each month', async () => {
		const { goalPace } = await import('./insights');
		const now = new Date('2026-11-20T03:00:00Z');
		expect(goalPace(200_000, 50_000, '2027-03-31', now)).toEqual({ months: 5, monthly: 30_000 });
		expect(goalPace(200_000, 50_000, '2026-11-25', now)).toEqual({ months: 1, monthly: 150_000 });
		expect(goalPace(200_000, 50_000, '2026-01-01', now)).toEqual({ months: 1, monthly: 150_000 });
		expect(goalPace(200_000, 200_000, '2027-03-31', now)).toBeNull();
		expect(goalPace(200_000, 0, null, now)).toBeNull();
	});
});

describe('charges filed under Subscriptions', () => {
	it('lists one even after a single charge, due a month later', async () => {
		const { withMarked } = await import('./insights');
		const now = new Date('2026-11-20T03:00:00Z');
		const out = withMarked(
			[],
			[
				{ id: 1, counterparty: 'GOOGLE G1AB002M', amount_minor: 279, occurred_at: '2026-10-08T04:00:00.000Z', marked: 1 },
				{ id: 2, counterparty: 'KOPITIAM', amount_minor: 500, occurred_at: '2026-10-09T04:00:00.000Z', marked: 0 }
			],
			now
		);
		expect(out).toMatchObject([{ name: 'GOOGLE G1AB002M', cadence: 'monthly', amount: 279, monthly: 279, count: 1, lastId: 1, next: '2026-12-08T04:00:00.000Z' }]);
	});
	it('reads the rhythm from the gaps, and leaves alone what was already detected', async () => {
		const { withMarked } = await import('./insights');
		const now = new Date('2026-11-20T03:00:00Z');
		const yearly = withMarked(
			[],
			[
				{ id: 1, counterparty: 'DOMAIN CO', amount_minor: 2000, occurred_at: '2025-11-01T04:00:00.000Z', marked: 1 },
				{ id: 2, counterparty: 'DOMAIN CO', amount_minor: 2400, occurred_at: '2026-11-01T04:00:00.000Z', marked: 1 }
			],
			now
		);
		expect(yearly).toMatchObject([{ cadence: 'yearly', amount: 2400, monthly: 200, count: 2, next: '2027-11-01T04:00:00.000Z' }]);
		const detected = [{ key: 'domain co', name: 'DOMAIN CO', cadence: 'monthly' as const, amount: 1, monthly: 1, count: 3, last: '', next: '', lastId: 9, hike: null }];
		expect(withMarked(detected, [{ id: 1, counterparty: 'DOMAIN CO', amount_minor: 2000, occurred_at: '2026-11-01T04:00:00.000Z', marked: 1 }], now)).toEqual(detected);
	});
	it('takes two spellings of one shop as one subscription', async () => {
		const { withMarked } = await import('./insights');
		const now = new Date('2026-12-08T07:00:00Z');
		// A statement line, then the bank alert for the next charge, worded differently.
		const out = withMarked(
			[],
			[
				{ id: 1, counterparty: 'GOOGLE G1AB002M', amount_minor: 279, occurred_at: '2026-10-08T04:00:00.000Z', marked: 1 },
				{ id: 2, counterparty: 'Google GOOGLE*ONE 14M', amount_minor: 279, occurred_at: '2026-12-07T16:27:00.000Z', marked: 1 }
			],
			now
		);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ amount: 279, count: 2, lastId: 2, name: 'Google GOOGLE*ONE 14M' });
		// One already found by its rhythm takes in the other spelling too.
		const detected = [{ key: 'google', name: 'GOOGLE', cadence: 'monthly' as const, amount: 279, monthly: 279, count: 3, last: '', next: '', lastId: 9, hike: null }];
		expect(withMarked(detected, [{ id: 2, counterparty: 'Google GOOGLE*ONE 14M', amount_minor: 279, occurred_at: '2026-12-07T16:27:00.000Z', marked: 1 }], now)).toEqual(detected);
		// A word that only begins the same is another shop.
		const two = withMarked(
			[],
			[
				{ id: 1, counterparty: 'APPLE', amount_minor: 100, occurred_at: '2026-12-01T04:00:00.000Z', marked: 1 },
				{ id: 2, counterparty: 'APPLEBEES', amount_minor: 200, occurred_at: '2026-12-02T04:00:00.000Z', marked: 1 }
			],
			now
		);
		expect(two).toHaveLength(2);
	});
});
