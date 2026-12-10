import { afterEach, describe, expect, it } from 'vitest';
import { totals } from './balances';
import {
	accountActivity,
	createTransfer,
	dailySpend,
	listAllAccounts,
	listCategories,
	monthSummary,
	monthlyTrend,
	setAccountBalance,
	setAccountKind,
	setCategoryType,
	addCategory
} from './ledger';
import { closeTestDbs } from './pgtest';
import { testDb } from './testdb';

afterEach(closeTestDbs);

// Every value below is made up.
const NOV = { start: '2026-10-31T16:00:00.000Z', end: '2026-11-30T16:00:00.000Z' };

async function setup() {
	const DB = await testDb();
	// Ids 1 and 2, given by the identity column (an explicit id would leave the sequence behind).
	await DB.prepare(`INSERT INTO accounts (last4, institution) VALUES ('1111', 'dbs'), ('2222', 'trust')`).run();
	const cat = async (name: string) => (await listCategories(DB)).find((c) => c.name === name)!.id;
	/** A row from the parser, then the same "file it" step ingest runs for money in. */
	const tx = async (direction: string, amount: number, category: string | null, at = '2026-11-10T04:00:00.000Z', account = 1) => {
		await DB.prepare(
			`INSERT INTO transactions (source, received_at, account_id, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at, parsed_category_id)
			 VALUES ('manual', ?1, ?2, ?3, ?4, ?5, 'SGD', 'X', ?1, ?6)`
		)
			.bind(at, account, direction, direction === 'debit' ? 'out' : 'in', amount, category === null ? null : await cat(category))
			.run();
		const { netPaidBack } = await import('./ledger');
		await netPaidBack(DB);
	};
	return { DB, cat, tx };
}

describe('money in', () => {
	it('counts only earned money as income; allowance is other money in; cashback lowers spending', async () => {
		const t = await setup();
		await t.tx('debit', 10_000, 'Food & drink');
		await t.tx('credit', 300_000, 'Salary');
		await t.tx('credit', 50_000, 'Allowance');
		await t.tx('credit', 1500, 'Cashback');
		await t.tx('credit', 2500, null); // not sorted yet
		expect(await monthSummary(t.DB, '2026-11')).toEqual([
			{ currency: 'SGD', income: 300_000, otherIn: 52_500, spend: 8500, refunds: 1500 }
		]);
		const nov = (await monthlyTrend(t.DB, '2026-11', 1))[0];
		expect(nov).toMatchObject({ income: 300_000, otherIn: 52_500, spend: 8500 });
	});

	it('moves money in and out of the "lowers spending" type when a category changes', async () => {
		const t = await setup();
		await t.tx('credit', 50_000, 'Allowance');
		const allowance = await t.cat('Allowance');
		await setCategoryType(t.DB, allowance, 'offset');
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ otherIn: 0, refunds: 50_000 }]);
		await setCategoryType(t.DB, allowance, 'earned');
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 50_000, otherIn: 0, refunds: 0 }]);
		expect((await listCategories(t.DB)).find((c) => c.id === allowance)).toMatchObject({ kind: 'income', money_in: 'earned' });
	});

	it('leaves a refund the owner chose by hand when its category changes or goes, and undoes only those Trail made', async () => {
		const t = await setup();
		const cashback = await t.cat('Cashback');
		const insert = (direction: string, name: string) =>
			t.DB.prepare(
				`INSERT INTO transactions (source, received_at, account_id, parsed_direction, user_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at, user_category_id)
				 VALUES ('manual', '2026-11-10T04:00:00.000Z', 1, 'credit', ?, 'in', 1000, 'SGD', ?, '2026-11-10T04:00:00.000Z', ?)`
			)
				.bind(direction, name, cashback)
				.run();
		await insert('refund', 'CHOSE REFUND');
		await insert('credit', 'CHOSE MONEY IN');
		const { netPaidBack } = await import('./ledger');
		await netPaidBack(t.DB);
		const direction = async () =>
			Object.fromEntries((await t.DB.prepare('SELECT parsed_counterparty AS n, user_direction AS d FROM transactions ORDER BY id').all<{ n: string; d: string }>()).results.map((r) => [r.n, r.d]));
		expect(await direction()).toEqual({ 'CHOSE REFUND': 'refund', 'CHOSE MONEY IN': 'refund' });
		await setCategoryType(t.DB, cashback, 'other');
		expect(await direction()).toEqual({ 'CHOSE REFUND': 'refund', 'CHOSE MONEY IN': 'credit' });
		// The same when the category is deleted.
		await setCategoryType(t.DB, cashback, 'offset');
		const { deleteCategory } = await import('./ledger');
		await deleteCategory(t.DB, cashback);
		expect(await direction()).toEqual({ 'CHOSE REFUND': 'refund', 'CHOSE MONEY IN': 'credit' });
	});

	it('adds a category of each type', async () => {
		const t = await setup();
		await addCategory(t.DB, 'Tutoring', 'earned');
		await addCategory(t.DB, 'Rebates', 'offset');
		const cats = await listCategories(t.DB);
		expect(cats.find((c) => c.name === 'Tutoring')).toMatchObject({ kind: 'income', money_in: 'earned' });
		expect(cats.find((c) => c.name === 'Rebates')).toMatchObject({ kind: 'income', money_in: 'offset' });
	});
});

describe('moving money', () => {
	it('takes money out of one account and puts it in the other, without counting as spending or income', async () => {
		const t = await setup();
		await setAccountBalance(t.DB, 1, 100_000, new Date('2026-11-01T00:00:00Z'));
		await setAccountBalance(t.DB, 2, 0, new Date('2026-11-01T00:00:00Z'));
		await setAccountKind(t.DB, 2, 'savings');
		const ids = await createTransfer(t.DB, { amount_minor: 40_000, currency: 'SGD', occurred_at: '2026-11-05T04:00:00.000Z', note: null, from: 1, to: 2 });
		expect(ids).toHaveLength(2);
		const act = await accountActivity(t.DB, NOV.start, NOV.end);
		expect(act.find((a) => a.account_id === 1)).toMatchObject({ since_balance: -40_000, month_in: 0, month_out: 0 });
		expect(act.find((a) => a.account_id === 2)).toMatchObject({ since_balance: 40_000 });
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, otherIn: 0, spend: 0 }]);
		// The total does not change; 400 of it is now savings.
		expect(totals(await listAllAccounts(t.DB), act)).toEqual({ total: 100_000, savings: 40_000, counted: 2 });
	});

	it('moves money in from outside, with only one side', async () => {
		const t = await setup();
		const ids = await createTransfer(t.DB, { amount_minor: 5000, currency: 'SGD', occurred_at: '2026-11-05T04:00:00.000Z', note: 'cash deposit', from: null, to: 2 });
		expect(ids).toHaveLength(1);
	});
});

describe('calendar', () => {
	it('lets a day go below zero, so the days add up to the month', async () => {
		const t = await setup();
		await t.tx('debit', 1200, 'Food & drink', '2026-11-12T04:00:00.000Z');
		await t.tx('credit', 1800, 'Paid back', '2026-11-12T05:00:00.000Z');
		await t.tx('debit', 5000, 'Shopping', '2026-11-13T04:00:00.000Z');
		const days = await dailySpend(t.DB, '2026-11');
		expect(days).toEqual({ '2026-11-12': -600, '2026-11-13': 5000 });
		const sum = Object.values(days).reduce((s, v) => s + v, 0);
		expect(sum).toBe((await monthSummary(t.DB, '2026-11'))[0].spend);
	});
});

describe('the Other category', () => {
	it('fits money in and out, sorts last, cannot be removed, and is not income', async () => {
		const t = await setup();
		const cats = await listCategories(t.DB);
		expect(cats.at(-1)).toMatchObject({ name: 'Other', kind: 'both' });
		expect(cats.some((c) => c.name === 'Other spend')).toBe(false);
		const { deleteCategory, renameCategory } = await import('./ledger');
		const other = cats.at(-1)!.id;
		await deleteCategory(t.DB, other);
		await renameCategory(t.DB, other, 'Misc');
		await setCategoryType(t.DB, other, 'earned');
		expect((await listCategories(t.DB)).at(-1)).toMatchObject({ name: 'Other', kind: 'both', money_in: null });
		await t.tx('credit', 100, 'Other');
		await t.tx('debit', 700, 'Other');
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, otherIn: 100, spend: 700 }]);
	});
});

describe('cards', () => {
	it('is a number under its account, with no name, and takes over an entry alerts made for it', async () => {
		const t = await setup();
		const { addCard, removeCard, renameAccount, accountChoices, getRow, saveCorrection } = await import('./ledger');
		// Alerts already made an entry for the card's number, and it was given a name.
		await t.DB.prepare(`INSERT INTO accounts (last4, institution, nickname) VALUES ('2743', 'dbs', 'Same name')`).run();
		await t.tx('debit', 900, 'Food & drink', '2026-11-10T04:00:00.000Z', 3);
		expect(await addCard(t.DB, 1, '2743')).toBe(true);
		expect(await addCard(t.DB, 1, '1111')).toBe(false); // the account's own number
		expect(await addCard(t.DB, 1, '9999')).toBe(true); // a card never seen before
		const all = await listAllAccounts(t.DB);
		expect(all.find((a) => a.id === 3)).toMatchObject({ linked_to: 1, nickname: null });
		// Only accounts can be picked; the card's payment shows under the account.
		expect((await accountChoices(t.DB)).map((a) => a.id)).toEqual([1, 2]);
		const row = (await t.DB.prepare('SELECT id FROM transactions WHERE account_id = 3').first<{ id: number }>())!;
		expect(await getRow(t.DB, row.id)).toMatchObject({ account_id: 3, root_account_id: 1 });
		// Saving the form with the same account leaves the payment on its card; a new account moves it.
		const c = { direction: 'debit' as const, amount_minor: 900, currency: 'SGD', counterparty: 'X', occurred_at: '2026-11-10T04:00:00.000Z', category_id: null, note: null, ignored: false };
		await saveCorrection(t.DB, row.id, { ...c, account_id: 1 });
		expect((await getRow(t.DB, row.id))!.account_id).toBe(3);
		await saveCorrection(t.DB, row.id, { ...c, account_id: 2 });
		expect((await getRow(t.DB, row.id))!.account_id).toBe(2);
		// An unused card is simply removed; one with payments has to stay, as its own entry.
		const fresh = all.find((a) => a.last4 === '9999')!.id;
		expect(await removeCard(t.DB, fresh)).toBe('removed');
		await t.tx('debit', 100, 'Food & drink', '2026-11-11T04:00:00.000Z', 3);
		expect(await removeCard(t.DB, 3)).toBe('kept');
		await renameAccount(t.DB, 3, null);
	});
});
