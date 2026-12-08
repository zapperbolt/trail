import { afterEach, describe, expect, it } from 'vitest';
import { budgetMail, budgetMark, lastWeek, runDigest, weeklyMail, type Mail } from './digest';
import { createManual, getSetting, setOverallBudget, setSetting } from './ledger';
import { closeTestDbs } from './pgtest';
import { testDb } from './testdb';

afterEach(closeTestDbs);

describe('emails to the owner', () => {
	it('covers the seven Singapore days before today', () => {
		// 03:00 on Monday 23 Nov in Singapore.
		expect(lastWeek(new Date('2026-11-22T19:00:00Z'))).toEqual({
			start: '2026-11-15T16:00:00.000Z',
			end: '2026-11-22T16:00:00.000Z',
			prevStart: '2026-11-08T16:00:00.000Z'
		});
	});
	it('writes the weekly summary', () => {
		const m = weeklyMail({ spent: 12_000, before: 10_000, top: [{ name: 'Food & drink', total: 7000 }], toCheck: 2, month: { spent: 40_000, budget: 150_000 }, site: 'https://example.test' });
		expect(m.subject).toBe('Trail: S$120.00 last week');
		expect(m.text).toContain('20% more than the week before (S$100.00)');
		expect(m.text).toContain('Food & drink: S$70.00');
		expect(m.text).toContain('S$400.00 of your S$1,500.00 budget');
		expect(m.text).toContain('2 transactions are waiting');
	});
	it('nudges once at 80% and once at 100% each month', () => {
		expect(budgetMark(7900, 10_000, '2026-11', null)).toBeNull();
		expect(budgetMark(8000, 10_000, '2026-11', null)).toBe(80);
		expect(budgetMark(9000, 10_000, '2026-11', '2026-11:80')).toBeNull();
		expect(budgetMark(10_500, 10_000, '2026-11', '2026-11:80')).toBe(100);
		expect(budgetMark(10_500, 10_000, '2026-11', '2026-11:100')).toBeNull();
		expect(budgetMark(8500, 10_000, '2026-12', '2026-11:100')).toBe(80);
		expect(budgetMark(8500, null, '2026-11', null)).toBeNull();
		expect(budgetMail(100, 10_500, 10_000, 'https://example.test').subject).toBe('Trail: over budget this month');
	});
	it('sends what is due, remembers it, and can be turned off', async () => {
		const db = await testDb();
		const sent: Mail[] = [];
		const send = async (m: Mail) => void sent.push(m);
		await setOverallBudget(db, 10_000);
		await createManual(db, { direction: 'debit', amount_minor: 8500, currency: 'SGD', counterparty: 'Shop', occurred_at: '2026-11-18T04:00:00.000Z', category_id: null, note: null, ignored: false });
		// A Monday: both the budget nudge and the weekly summary.
		expect(await runDigest(db, 'https://example.test', send, new Date('2026-11-22T19:00:00Z'))).toEqual(['budget alert', 'weekly summary']);
		expect(sent.map((m) => m.subject)).toEqual(["Trail: 80% of this month's budget used", 'Trail: S$85.00 last week']);
		expect(await getSetting(db, 'budget_alert')).toBe('2026-11:80');
		// The same Monday again (the job ran twice): the summary is not sent a second time.
		expect(await runDigest(db, 'https://example.test', send, new Date('2026-11-22T20:00:00Z'))).toEqual([]);
		// Tuesday: nothing new.
		expect(await runDigest(db, 'https://example.test', send, new Date('2026-11-23T19:00:00Z'))).toEqual([]);
		// A failed send is recorded, and the nudge is tried again next time.
		await setSetting(db, 'budget_alert', '');
		await runDigest(db, 'https://example.test', async () => Promise.reject(new Error('not verified')), new Date('2026-11-23T19:00:00Z'));
		expect(JSON.parse((await getSetting(db, 'digest_status'))!)).toMatchObject({ ok: false, error: 'not verified' });
		expect(await getSetting(db, 'budget_alert')).toBe('');
		await setSetting(db, 'digest', '0');
		expect(await runDigest(db, 'https://example.test', send, new Date('2026-11-29T19:00:00Z'))).toEqual([]);
	});
});
