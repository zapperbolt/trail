import { afterEach, describe, expect, it } from 'vitest';
import { cleanRule, DEFAULT_RULE, hasHolidays, isWorkingDay, monthDays, monthLabel, monthOf, type PayRule } from '../payday';
import { monthProgress } from './insights';
import { currentMonth, dailySpend, monthRange, monthSummary, monthlyTrend, setSetting } from './ledger';
import { payRule, readPayRule, withPayRule } from './period';
import { closeTestDbs } from './pgtest';
import { testDb } from './testdb';

afterEach(closeTestDbs);

// Every value below is made up. Times are Singapore time unless they end in Z.
const at = (sgt: string) => new Date(`${sgt}+08:00`);

describe('public holidays', () => {
	// A pay day moved off a holiday goes wrong quietly once a year has no list, so the build says so first.
	it("lists next year's Singapore public holidays (add them to src/lib/payday.ts when MOM publishes them)", () =>
		expect(hasHolidays(new Date().getUTCFullYear() + 1)).toBe(true));
});
const on = (day: number, shift: PayRule['shift'] = 'none'): PayRule => ({ kind: 'day', day, shift });
const FIRST: PayRule = { kind: 'first', day: 1, shift: 'none' };
const LAST: PayRule = { kind: 'last', day: 1, shift: 'none' };
const starts = (rule: PayRule, months: string[]) => months.map((m) => monthDays(m, rule).first);

describe('pay day', () => {
	it('is the calendar month when nothing is set', () => {
		expect(payRule()).toEqual(DEFAULT_RULE);
		expect(monthRange('2026-11')).toEqual({ start: '2026-10-31T16:00:00.000Z', end: '2026-11-30T16:00:00.000Z' });
		expect(currentMonth(at('2026-11-30T23:59:00'))).toBe('2026-11');
		expect(monthLabel('2026-11')).toBe('November 2026');
	});

	it('knows weekends and Singapore public holidays', () => {
		const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
		expect(isWorkingDay(t('2026-11-06'))).toBe(true); // Friday
		expect(isWorkingDay(t('2026-11-07'))).toBe(false); // Saturday
		expect(isWorkingDay(t('2026-11-09'))).toBe(false); // Monday, Deepavali observed
		expect(isWorkingDay(t('2026-02-17'))).toBe(false); // Chinese New Year
	});

	it('pays on a date, moved to the working day before or after a day off', () => {
		// The 10th: a Saturday in January and October 2026, a Sunday in May; 10 August is National Day observed.
		const months = ['2026-01', '2026-05', '2026-08', '2026-10', '2026-11'];
		expect(starts(on(10), months)).toEqual(['2026-01-10', '2026-05-10', '2026-08-10', '2026-10-10', '2026-11-10']);
		expect(starts(on(10, 'before'), months)).toEqual(['2026-01-09', '2026-05-08', '2026-08-07', '2026-10-09', '2026-11-10']);
		expect(starts(on(10, 'after'), months)).toEqual(['2026-01-12', '2026-05-11', '2026-08-11', '2026-10-12', '2026-11-10']);
		// A month too short for the date uses its last day.
		expect(monthDays('2027-02', on(31)).first).toBe('2027-02-28');
		// A month ends the day before the next pay day, whatever length that makes it.
		expect(monthDays('2026-07', on(10, 'before'))).toEqual({ first: '2026-07-10', last: '2026-08-06' });
	});

	it('pays on the first or last working day', () => {
		// 1 Nov 2026 is a Sunday; 30 Nov is a Monday; 31 Oct is a Saturday; 1 Jan 2027 is a holiday.
		expect(starts(FIRST, ['2026-11', '2027-01'])).toEqual(['2026-11-02', '2027-01-04']);
		expect(starts(LAST, ['2026-10', '2026-11', '2026-12'])).toEqual(['2026-10-30', '2026-11-30', '2026-12-31']);
		expect(monthLabel('2026-11', LAST)).toBe('30 Nov – 30 Dec');
		expect(monthLabel('2026-11', on(25))).toBe('25 Nov – 24 Dec');
	});

	it('puts a date in the right month, even when pay day moved', () => {
		expect(monthOf('2026-11-24', on(25))).toBe('2026-10');
		expect(monthOf('2026-11-25', on(25))).toBe('2026-11');
		expect(monthOf('2027-01-03', on(25))).toBe('2026-12');
		// The 1st moved back lands in the month before: Friday 30 October starts "November".
		expect(monthDays('2026-11', on(1, 'before')).first).toBe('2026-10-30');
		expect(monthOf('2026-10-29', on(1, 'before'))).toBe('2026-10');
		expect(monthOf('2026-10-30', on(1, 'before'))).toBe('2026-11');
		// Last working day: 30 November starts a new month, the 29th is still the old one.
		expect(monthOf('2026-11-29', LAST)).toBe('2026-10');
		expect(monthOf('2026-11-30', LAST)).toBe('2026-11');
	});

	it('drives the month bounds, progress and totals', async () => {
		const DB = await testDb();
		const tx = (amount: number, sgt: string) =>
			DB.prepare(
				`INSERT INTO transactions (source, received_at, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at)
				 VALUES ('manual', ?1, 'debit', 'out', ?2, 'SGD', 'X', ?1)`
			)
				.bind(at(sgt).toISOString(), amount)
				.run();
		await tx(100, '2026-11-24T23:00:00'); // last day of the month before
		await tx(2000, '2026-11-25T00:30:00'); // first day
		await tx(30_000, '2026-12-24T23:30:00'); // last day
		await tx(400_000, '2026-12-25T00:10:00'); // next month
		await withPayRule(on(25), async () => {
			expect(monthRange('2026-11')).toEqual({ start: '2026-11-24T16:00:00.000Z', end: '2026-12-24T16:00:00.000Z' });
			expect(currentMonth(at('2026-11-24T23:59:00'))).toBe('2026-10');
			expect(currentMonth(at('2026-11-25T00:00:00'))).toBe('2026-11');
			expect(monthProgress('2026-11', at('2026-11-25T09:00:00'))).toEqual({ daysInMonth: 30, elapsed: 1, remaining: 30, state: 'current' });
			expect(monthProgress('2026-11', at('2026-12-24T22:00:00'))).toMatchObject({ elapsed: 30, remaining: 1, state: 'current' });
			expect(monthProgress('2026-11', at('2026-12-25T00:00:00')).state).toBe('past');
			expect((await monthSummary(DB, '2026-11'))[0].spend).toBe(32_000);
			expect(await dailySpend(DB, '2026-11')).toEqual({ '2026-11-25': 2000, '2026-12-24': 30_000 });
			expect((await monthlyTrend(DB, '2026-12', 3)).map((m) => [m.month, m.spend])).toEqual([
				['2026-10', 100],
				['2026-11', 32_000],
				['2026-12', 400_000]
			]);
		});
		// Outside the block it is the calendar month again.
		expect(payRule()).toEqual(DEFAULT_RULE);
		expect((await monthSummary(DB, '2026-11'))[0].spend).toBe(2100);
	});

	it('reads the setting, and treats anything odd as the calendar month', async () => {
		const DB = await testDb();
		expect(await readPayRule(DB)).toEqual(DEFAULT_RULE);
		await setSetting(DB, 'pay_day', JSON.stringify(on(10, 'before')));
		expect(await readPayRule(DB)).toEqual(on(10, 'before'));
		for (const bad of ['x', '{"kind":"day","day":0}', '{"kind":"day","day":32}', '{"kind":"weekly"}', null, 7]) expect(cleanRule(bad)).toEqual(DEFAULT_RULE);
		expect(cleanRule({ kind: 'last', day: 9, shift: 'after' })).toEqual(LAST);
		expect(cleanRule({ kind: 'day', day: 15, shift: 'sideways' })).toEqual(on(15));
	});
});
