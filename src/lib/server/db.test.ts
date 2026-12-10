import { afterEach, describe, expect, it, vi } from 'vitest';
import { ingestEmail, sweepStuck } from './ingest';
import {
	accountActivity,
	addAccount,
	addCategory,
	addGoal,
	addSplit,
	addToGoal,
	chargesBetween,
	dailySpend,
	hideRecurring,
	lastAlertAge,
	listBudgets,
	listGoals,
	listHiddenRecurring,
	monthlyTrend,
	setBudget,
	topMerchants,
	deleteAccount,
	addRule,
	categoryTotals,
	paidBackFor,
	spendsBefore,
	confirmTransfer,
	createManual,
	fileByName,
	getRow,
	incomeByCategory,
	linkAccount,
	listAccounts,
	listAllAccounts,
	listCategories,
	matchCandidates,
	monthSummary,
	saveCorrection,
	createTransfer,
	searchLedger,
	setAccountBalance,
	setAccountKind,
	setSetting,
	uncategorised
} from './ledger';
import { totals } from './balances';
import { applyBuiltinCategories, exportAll, markCardPayments, runScheduled, wipeStep } from './maintenance';
import { parseStatement } from './statement';
import { importRows, statusOf } from './statement-import';
import { closeTestDbs } from './pgtest';
import { testDb, testKv } from './testdb';

afterEach(closeTestDbs);

// Every value below is made up.
const email = (o: { from?: string; id: string; amount: string; to: string; card?: string; received?: boolean }) =>
	[
		`From: Bank Alerts <${o.from ?? 'ibanking.alert@dbs.com'}>`,
		'To: owner@example.com',
		'Subject: Card Transaction Alert',
		'Date: Wed, 18 Nov 2026 12:31:00 +0800',
		`Message-ID: <${o.id}@bank>`,
		'Content-Type: text/plain; charset=utf-8',
		'',
		'Date & Time: 18 NOV 12:30 (SGT)',
		`Amount: SGD${o.amount}`,
		...(o.received
			? ['You have received a payment.', `From: ${o.to}`, `To: Your DBS/POSB account ending ${o.card ?? '4321'}`]
			: [`From: DBS/POSB card ending ${o.card ?? '4321'}`, `To: ${o.to}`]),
		''
	].join('\r\n');

const ANY: Parameters<typeof searchLedger>[1] = { start: null, end: null, flow: 'all', q: '', categoryId: null, accountId: null, minMinor: null, maxMinor: null };
const NOV = { start: '2026-10-31T16:00:00.000Z', end: '2026-11-30T16:00:00.000Z' };

// These alerts use a layout the parser reads itself, so the model is never asked.
const AI = { run: async () => Promise.reject(new Error('the AI model was asked')) };

async function setup() {
	const env = { DB: await testDb(), RAW: testKv(), AI };
	const ingest = async (o: Parameters<typeof email>[0]) => {
		const out = await ingestEmail(env, { gmailId: o.id, raw: email(o) });
		if (!('transactionId' in out)) throw new Error(`not booked: ${out.status}`);
		return (await getRow(env.DB, out.transactionId))!;
	};
	const tx = (account: number, direction: string, flow: string | null, amount: number, name: string, at: string) =>
		env.DB.prepare(
			`INSERT INTO transactions (source, received_at, account_id, parsed_direction, flow, parsed_amount_minor, parsed_currency, parsed_counterparty, parsed_occurred_at)
			 VALUES ('manual', ?6, ?1, ?2, ?3, ?4, 'SGD', ?5, ?6)`
		)
			.bind(account, direction, flow, amount, name, at)
			.run();
	return { ...env, ingest, tx };
}

describe('ingest', () => {
	it('books an alert once, with its account and a built-in category', async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'a1', amount: '12.50', to: 'KOPITIAM BEDOK' });
		expect(row).toMatchObject({ direction: 'debit', amount_minor: 1250, currency: 'SGD', category_name: 'Food & drink', account_label: 'DBS •4321' });
		expect(row.occurred_at).toBe('2026-11-18T04:30:00.000Z');
		expect(await ingestEmail(t, { gmailId: 'a1', raw: email({ id: 'a1', amount: '12.50', to: 'KOPITIAM BEDOK' }) })).toMatchObject({ status: 'duplicate' });
		expect(await searchLedger(t.DB, ANY)).toHaveLength(1);
	});
	it("lets the owner's rule win over the built-in list", async () => {
		const t = await setup();
		const other = (await listCategories(t.DB)).find((c) => c.name === 'Other')!;
		await addRule(t.DB, 'kopitiam', 'category', other.id);
		expect((await t.ingest({ id: 'a2', amount: '5.00', to: 'KOPITIAM BEDOK' })).category_name).toBe('Other');
	});
	it('files a credit card bill payment as a transfer, not spending', async () => {
		const t = await setup();
		expect((await t.ingest({ id: 'a3', amount: '300.00', to: 'DBS CARDS' })).direction).toBe('transfer');
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, spend: 0 }]);
	});
	it('names the account after a bank added in Settings', async () => {
		const t = await setup();
		await setSetting(t.DB, 'banks', JSON.stringify([{ name: 'Kopi Bank', domain: 'kopibank.sg' }]));
		expect((await t.ingest({ id: 'a4', from: 'alerts@kopibank.sg', amount: '9.00', to: 'SHOPEE SG', card: '7777' })).account_label).toBe('KOPI •7777');
	});
	it("keeps the owner's corrections when an email is read again", async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'a5', amount: '12.50', to: 'KOPITIAM BEDOK' });
		await saveCorrection(t.DB, row.id, { direction: 'debit', amount_minor: 999, currency: 'SGD', counterparty: 'Lunch', occurred_at: row.occurred_at, category_id: null, note: null, ignored: false });
		await ingestEmail(t, { gmailId: 'a5', raw: email({ id: 'a5', amount: '12.50', to: 'KOPITIAM BEDOK' }), reparse: true });
		expect(await getRow(t.DB, row.id)).toMatchObject({ amount_minor: 999, counterparty: 'Lunch' });
	});
	it('saves an edit, and writes a move between accounts, all or nothing', async () => {
		const t = await setup();
		/** The database, with one statement broken so it fails when it runs. */
		const breaking = (match: string, nth = 1) => {
			let seen = 0;
			return new Proxy(t.DB, {
				get: (o, k) => (k === 'prepare' ? (sql: string) => o.prepare(sql.includes(match) && ++seen === nth ? sql.replace(match, `${match}_broken`) : sql) : Reflect.get(o, k))
			});
		};
		const row = await t.ingest({ id: 'a7', amount: '100.00', to: 'SHOPEE SG' });
		const edit = { direction: 'debit' as const, amount_minor: 5000, currency: 'SGD', counterparty: 'Shop', occurred_at: row.occurred_at, category_id: null, note: null, ignored: false };
		await expect(saveCorrection(breaking('DELETE FROM splits'), row.id, edit)).rejects.toThrow();
		expect(await getRow(t.DB, row.id)).toMatchObject({ amount_minor: 10000, confirmed_at: null });

		await t.DB.prepare(`INSERT INTO accounts (institution, last4) VALUES ('dbs', '1111'), ('dbs', '2222')`).run();
		const [a, b] = (await listAllAccounts(t.DB)).map((x) => x.id);
		const move = { amount_minor: 50000, currency: 'SGD', occurred_at: row.occurred_at, note: null, from: a, to: b };
		await expect(createTransfer(breaking('INSERT INTO transactions', 2), move)).rejects.toThrow();
		expect((await t.DB.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE user_direction = 'transfer'`).first<{ n: number }>())!.n).toBe(0);
		expect(await createTransfer(t.DB, move)).toHaveLength(2);
	});
	it('books an amount past 2^31 minor units, as SQLite could', async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'a6', amount: '30,000,000.00', to: 'SHOPEE SG' });
		expect(row.amount_minor).toBe(3_000_000_000);
		expect((await searchLedger(t.DB, ANY))[0].amount_minor).toBe(3_000_000_000);
	});
});

describe('nightly purge', () => {
	it('removes due bodies from KV and the database in one update, and leaves the rest', async () => {
		const t = await setup();
		const now = new Date('2026-12-08T00:00:00.000Z');
		for (let i = 1; i <= 4; i++) {
			await t.RAW.put(`raw:${i}`, 'body');
			await t.DB.prepare(
				`INSERT INTO raw_emails (gmail_id, body_sha256, received_at, raw_ref, purge_after) VALUES (?, 'h', '2026-12-01T00:00:00.000Z', ?, ?)`
			)
				.bind(`g${i}`, `raw:${i}`, i <= 3 ? '2026-12-07T00:00:00.000Z' : '2026-12-09T00:00:00.000Z')
				.run();
		}
		const updates: string[] = [];
		const prepare = t.DB.prepare.bind(t.DB);
		const DB = { ...t.DB, prepare: (sql: string) => (/^\s*UPDATE raw_emails/.test(sql) && updates.push(sql), prepare(sql)), batch: t.DB.batch.bind(t.DB) } as D1Database;
		await runScheduled({ DB, RAW: t.RAW }, now);
		expect(updates).toHaveLength(1);
		const left = await t.DB.prepare('SELECT gmail_id, raw_ref FROM raw_emails ORDER BY gmail_id').all();
		expect(left.results).toEqual([
			{ gmail_id: 'g1', raw_ref: null },
			{ gmail_id: 'g2', raw_ref: null },
			{ gmail_id: 'g3', raw_ref: null },
			{ gmail_id: 'g4', raw_ref: 'raw:4' }
		]);
		expect((await t.RAW.list({ prefix: 'raw:' })).keys.map((k) => k.name)).toEqual(['raw:4']);
	});
});

describe('accounts', () => {
	async function three() {
		const t = await setup();
		await t.DB.prepare(`INSERT INTO accounts (last4, institution) VALUES ('1111', 'dbs'), ('2222', 'dbs'), ('3333', 'dbs')`).run();
		return t;
	}
	it('shows a linked card under its account, and refuses a chain', async () => {
		const t = await three();
		await t.tx(1, 'debit', 'out', 1000, 'A', '2026-11-05T04:00:00.000Z');
		await t.tx(2, 'debit', 'out', 500, 'B', '2026-11-06T04:00:00.000Z');
		expect(await linkAccount(t.DB, 2, 1)).toBe(true);
		expect(await linkAccount(t.DB, 1, 3)).toBe(false);
		expect(await linkAccount(t.DB, 3, 2)).toBe(false);
		expect(await linkAccount(t.DB, 1, 1)).toBe(false);
		expect((await listAccounts(t.DB)).map((a) => a.id)).toEqual([1, 3]);
		expect(await searchLedger(t.DB, { ...ANY, accountId: 1 })).toHaveLength(2);
		expect((await searchLedger(t.DB, ANY)).map((r) => r.account_label)).toEqual(['DBS •1111', 'DBS •1111']);
		expect(await accountActivity(t.DB, NOV.start, NOV.end)).toMatchObject([{ account_id: 1, count: 2, month_out: 1500, month_in: 0 }]);
		await linkAccount(t.DB, 2, null);
		expect(await accountActivity(t.DB, NOV.start, NOV.end)).toHaveLength(2);
	});
	it('moves a balance by everything since it was set, transfers included', async () => {
		const t = await three();
		await t.tx(1, 'debit', 'out', 700, 'before', '2026-11-01T04:00:00.000Z');
		await setAccountBalance(t.DB, 1, 100_000, new Date('2026-11-10T00:00:00Z'));
		await t.tx(1, 'debit', 'out', 2500, 'spend', '2026-11-11T04:00:00.000Z');
		await t.tx(1, 'credit', 'in', 10_000, 'pay', '2026-11-12T04:00:00.000Z');
		await t.tx(1, 'transfer', 'out', 5000, 'DBS CARDS', '2026-11-13T04:00:00.000Z');
		await t.tx(1, 'transfer', null, 9999, 'unknown way', '2026-11-13T05:00:00.000Z');
		const [a] = await accountActivity(t.DB, NOV.start, NOV.end);
		expect(a.since_balance).toBe(-2500 + 10_000 - 5000);
		// Transfers are not income or spending.
		expect(a).toMatchObject({ month_in: 10_000, month_out: 3200 });
	});
	it('clears a card balance when it is linked, and only roots take a kind', async () => {
		const t = await three();
		await setAccountBalance(t.DB, 2, 500);
		await linkAccount(t.DB, 2, 1);
		await setAccountKind(t.DB, 2, 'credit');
		expect((await listAllAccounts(t.DB)).find((a) => a.id === 2)).toMatchObject({ balance_minor: null, kind: 'bank', linked_to: 1 });
	});
	it('takes an account added by hand, and alerts then land on it', async () => {
		const t = await setup();
		expect(await addAccount(t.DB, 'trust', '8888', 'Trust card', 'credit')).toBe(true);
		expect(await addAccount(t.DB, 'trust', '8888', null, 'bank')).toBe(false);
		const row = await t.ingest({ id: 'm1', from: 'alerts@trustbank.sg', amount: '9.00', to: 'SHOPEE SG', card: '8888' });
		expect(row.account_label).toBe('Trust card');
		const [acc] = await listAllAccounts(t.DB);
		expect(await deleteAccount(t.DB, acc.id)).toBe(false);
		await addAccount(t.DB, 'dbs', '0001', null, 'bank');
		const empty = (await listAllAccounts(t.DB)).find((a) => a.last4 === '0001')!;
		expect(await deleteAccount(t.DB, empty.id)).toBe(true);
	});
	it('counts a hand-added transaction in the balance of the account picked for it', async () => {
		const t = await three();
		await setAccountBalance(t.DB, 1, 10_000, new Date('2026-11-10T00:00:00Z'));
		const id = await createManual(t.DB, { direction: 'debit', amount_minor: 1500, currency: 'SGD', counterparty: 'Cash', occurred_at: '2026-11-12T04:00:00.000Z', category_id: null, note: null, ignored: false, account_id: 1 });
		expect((await accountActivity(t.DB, NOV.start, NOV.end))[0].since_balance).toBe(-1500);
		// Moving it to another account takes it out again; a form with no picker leaves it alone.
		const c = { direction: 'debit' as const, amount_minor: 1500, currency: 'SGD', counterparty: 'Cash', occurred_at: '2026-11-12T04:00:00.000Z', category_id: null, note: null, ignored: false };
		await saveCorrection(t.DB, id, c);
		expect((await getRow(t.DB, id))!.account_id).toBe(1);
		await saveCorrection(t.DB, id, { ...c, account_id: 3 });
		expect((await getRow(t.DB, id))!.account_id).toBe(3);
	});
	it('treats money arriving on a credit card as the bill being paid', async () => {
		const t = await setup();
		const spend = await t.ingest({ id: 'c1', amount: '20.00', to: 'SHOPEE SG', card: '9999' });
		await setAccountKind(t.DB, spend.account_id!, 'credit');
		const raw = email({ id: 'c2', amount: '20.00', to: 'SOMEONE', card: '9999', received: true });
		const out = await ingestEmail(t, { gmailId: 'c2', raw });
		const row = 'transactionId' in out ? await getRow(t.DB, out.transactionId) : null;
		expect(row?.direction).toBe('transfer');
	});
	it('does not suggest a transfer between a card and its own account', async () => {
		const t = await three();
		const now = new Date().toISOString();
		await t.tx(1, 'debit', 'out', 5000, 'A', now);
		await t.tx(2, 'credit', 'in', 5000, 'B', now);
		await linkAccount(t.DB, 2, 1);
		expect((await matchCandidates(t.DB)).map((c) => c.account_id)).toEqual([1, 1]);
	});
});

const pages = [
	'Consolidated Statement\nS/N: EN0000\nTAN WEI MING\nAccount Summary',
	`My Account Account No. 111-222333-4
Date Description Withdrawal (-) Deposit (+) Balance
CURRENCY: SINGAPORE DOLLAR
Balance Brought Forward SGD 100.00
02/01/2026 Advice Point-Of-Sale Transaction or Proceeds
NETS QR PAYMENT 600000000000001
TO: AH SENG KOPI
1.80 98.20
03/01/2026 Bill Payment
DBSC-4119110012345678 : I-BANK
50.00 48.20
08/01/2026 GIRO Salary
ACME PTE LTD
1,000.00 1,048.20
Total Balance Carried Forward in SGD: 51.80 1,000.00 1,048.20`
];

describe('statement import', () => {
	it('adds entries once, sets the balance, and spots a card bill', async () => {
		const t = await setup();
		const s = parseStatement(pages);
		expect(s.warnings).toEqual([]);
		expect(await importRows(t.DB, s, s.rows)).toBe(3);
		expect((await statusOf(t.DB, s.rows)).map((x) => x.status)).toEqual(['imported', 'imported', 'imported']);
		expect(await importRows(t.DB, s, s.rows)).toBe(0);
		const rows = await searchLedger(t.DB, ANY);
		expect(rows.map((r) => [r.counterparty, r.direction, r.category_name])).toEqual([
			['ACME PTE LTD', 'credit', 'Salary'],
			['DBSC-4119110012345678 : I-BANK', 'transfer', null],
			['AH SENG KOPI', 'debit', 'Food & drink']
		]);
		expect(await listAllAccounts(t.DB)).toMatchObject([{ last4: '3334', nickname: 'My Account', balance_minor: 104_820, balance_at: '2026-01-08T16:00:00.000Z' }]);
		// Everything in the statement is already inside its closing balance.
		expect((await accountActivity(t.DB, NOV.start, NOV.end))[0].since_balance).toBe(0);
	});
	it('leaves out an entry a bank alert already brought in', async () => {
		const t = await setup();
		await createManual(t.DB, { direction: 'debit', amount_minor: 180, currency: 'SGD', counterparty: 'Kopi', occurred_at: '2026-01-02T03:00:00.000Z', category_id: null, note: null, ignored: false });
		const s = parseStatement(pages);
		expect((await statusOf(t.DB, s.rows)).map((x) => x.status)).toEqual(['matched', 'new', 'new']);
		// Importing nothing still reads the balance off the statement.
		expect(await importRows(t.DB, s, [])).toBe(0);
		expect(await listAllAccounts(t.DB)).toMatchObject([{ balance_minor: 104_820 }]);
	});
});

describe('upkeep', () => {
	it('files by name and remembers it', async () => {
		const t = await setup();
		await t.ingest({ id: 'u1', amount: '8.00', to: 'ZZ UNKNOWN STALL' });
		expect(await uncategorised(t.DB, 'debit')).toHaveLength(1);
		const food = (await listCategories(t.DB)).find((c) => c.name === 'Food & drink')!;
		await fileByName(t.DB, 'zz unknown stall', food.id);
		expect(await uncategorised(t.DB, 'debit')).toHaveLength(0);
		expect((await t.ingest({ id: 'u2', amount: '6.00', to: 'ZZ UNKNOWN STALL' })).category_name).toBe('Food & drink');
	});
	it('keeps income and spending categories apart for the same name', async () => {
		const t = await setup();
		const cats = await listCategories(t.DB);
		const id = (n: string) => cats.find((c) => c.name === n)!.id;
		await fileByName(t.DB, 'tan wei ming', id('Paid back'));
		await fileByName(t.DB, 'tan wei ming', id('Food & drink'));
		expect((await t.ingest({ id: 'k1', amount: '8.00', to: 'TAN WEI MING' })).category_name).toBe('Food & drink');
		const raw = email({ id: 'k2', amount: '8.00', to: 'TAN WEI MING', received: true });
		const out = await ingestEmail(t, { gmailId: 'k2', raw });
		expect('transactionId' in out && (await getRow(t.DB, out.transactionId))).toMatchObject({ direction: 'refund', category_name: 'Paid back' });
		// Paid back lowers spending; it is not income.
		expect(await incomeByCategory(t.DB, '2026-11')).toEqual([]);
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, spend: 0, refunds: 800 }]);
	});
	it('ties money in to the spend it pays back, lowering that category', async () => {
		const t = await setup();
		const dinner = await t.ingest({ id: 'p1', amount: '60.00', to: 'TOAST BOX' });
		const out = await ingestEmail(t, { gmailId: 'p2', raw: email({ id: 'p2', amount: '30.00', to: 'TAN WEI MING', received: true }) });
		const back = 'transactionId' in out ? out.transactionId : 0;
		expect((await spendsBefore(t.DB, dinner.occurred_at)).map((x) => x.id)).toEqual([dinner.id]);
		await paidBackFor(t.DB, dinner.id, back);
		expect(await getRow(t.DB, back)).toMatchObject({ direction: 'refund', category_name: 'Food & drink', refund_of_id: dinner.id });
		expect(await categoryTotals(t.DB, NOV.start, NOV.end)).toMatchObject([{ name: 'Food & drink', total: 3000 }]);
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, spend: 3000 }]);
	});
	it('files ShopBack money as cashback, which lowers spending', async () => {
		const t = await setup();
		const raw = email({ id: 'k3', amount: '5.00', to: 'SHOPBACK PTE LTD', received: true });
		const out = await ingestEmail(t, { gmailId: 'k3', raw });
		expect('transactionId' in out && (await getRow(t.DB, out.transactionId))).toMatchObject({ direction: 'refund', category_name: 'Cashback' });
	});
	it('lets a new rule replace a built-in guess, and keeps "Uncategorised" when chosen', async () => {
		const t = await setup();
		const cats = await listCategories(t.DB);
		const id = (n: string) => cats.find((c) => c.name === n)!.id;
		const row = await t.ingest({ id: 'f1', amount: '9.00', to: 'GRAB RIDE' });
		expect(row.category_name).toBe('Transport');
		await addRule(t.DB, 'grab', 'category', id('Food & drink'));
		expect((await getRow(t.DB, row.id))!.category_name).toBe('Food & drink');
		await saveCorrection(t.DB, row.id, { direction: 'debit', amount_minor: 900, currency: 'SGD', counterparty: 'GRAB RIDE', occurred_at: row.occurred_at, category_id: null, note: null, ignored: false });
		expect((await getRow(t.DB, row.id))!.category_name).toBeNull();
	});
	it('applies an exclude rule even when an older category rule matches the name', async () => {
		const t = await setup();
		const food = (await listCategories(t.DB)).find((c) => c.name === 'Food & drink')!;
		await addRule(t.DB, 'zz stall', 'category', food.id);
		await addRule(t.DB, 'zz stall', 'ignore', null);
		expect((await t.ingest({ id: 'f2', amount: '9.00', to: 'ZZ STALL' })).ignored).toBe(1);
	});
	it('keeps a row left out, and on its account, when the email is read again', async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'f3', amount: '9.00', to: 'KOPITIAM' });
		await t.DB.prepare('UPDATE transactions SET ignored = 1 WHERE id = ?').bind(row.id).run();
		await ingestEmail(t, { gmailId: 'f3', raw: email({ id: 'f3', amount: '9.00', to: 'KOPITIAM' }), reparse: true });
		expect(await getRow(t.DB, row.id)).toMatchObject({ ignored: 1, account_id: row.account_id });
	});
	it('turns older card bill payments into transfers, but not confirmed ones', async () => {
		const t = await setup();
		await t.DB.prepare(`INSERT INTO accounts (last4, institution) VALUES ('1111', 'dbs')`).run();
		await t.tx(1, 'debit', 'out', 30_000, 'UOB CARD CENTRE', '2026-11-05T04:00:00.000Z');
		await t.tx(1, 'debit', 'out', 30_000, 'DBS CARDS', '2026-11-06T04:00:00.000Z');
		await t.tx(1, 'debit', 'out', 900, 'CARDS N GIFTS', '2026-11-07T04:00:00.000Z');
		await t.DB.prepare(`UPDATE transactions SET confirmed_at = 'x' WHERE parsed_counterparty = 'DBS CARDS'`).run();
		expect(await markCardPayments(t.DB)).toBe(1);
		expect((await searchLedger(t.DB, ANY)).map((r) => r.direction)).toEqual(['debit', 'debit', 'transfer']);
		expect(await markCardPayments(t.DB)).toBe(0);
	});
	it('fills built-in categories for older alerts', async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'u3', amount: '4.00', to: 'NTUC FAIRPRICE' });
		await t.DB.prepare('UPDATE transactions SET parsed_category_id = NULL, category_source = NULL WHERE id = ?').bind(row.id).run();
		expect(await applyBuiltinCategories(t.DB)).toMatchObject({ filled: 1 });
		expect((await getRow(t.DB, row.id))!.category_name).toBe('Groceries');
	});
	it('leaves a spend the owner saved as Uncategorised alone', async () => {
		const t = await setup();
		const row = await t.ingest({ id: 'u4', amount: '4.00', to: 'NTUC FAIRPRICE' });
		await t.DB.prepare(`UPDATE transactions SET parsed_category_id = NULL, category_source = NULL, confirmed_at = 'x' WHERE id = ?`).bind(row.id).run();
		expect(await applyBuiltinCategories(t.DB)).toMatchObject({ filled: 0 });
		expect((await getRow(t.DB, row.id))!.category_name).toBeNull();
	});
	it('pairs a confirmed transfer out of the totals', async () => {
		const t = await setup();
		const a = await createManual(t.DB, { direction: 'debit', amount_minor: 5000, currency: 'SGD', counterparty: 'me', occurred_at: '2026-11-05T04:00:00.000Z', category_id: null, note: null, ignored: false });
		const b = await createManual(t.DB, { direction: 'credit', amount_minor: 5000, currency: 'SGD', counterparty: 'me', occurred_at: '2026-11-05T04:01:00.000Z', category_id: null, note: null, ignored: false });
		await confirmTransfer(t.DB, a, b);
		expect(await monthSummary(t.DB, '2026-11')).toMatchObject([{ income: 0, spend: 0 }]);
	});
	it('backs up and deletes everything, linked accounts included', async () => {
		const t = await setup();
		await t.ingest({ id: 'w1', amount: '8.00', to: 'KOPITIAM', card: '1111' });
		await t.ingest({ id: 'w2', amount: '8.00', to: 'KOPITIAM', card: '2222' });
		const [x, y] = await listAllAccounts(t.DB);
		await linkAccount(t.DB, y.id, x.id);
		expect(JSON.parse(await exportAll(t.DB)).tables.transactions).toHaveLength(2);
		let done = false;
		for (let i = 0; i < 10 && !done; i++) done = (await wipeStep(t)).done;
		expect(done).toBe(true);
		expect(await searchLedger(t.DB, ANY)).toHaveLength(0);
		expect(await listAllAccounts(t.DB)).toHaveLength(0);
		expect((await listCategories(t.DB)).length).toBeGreaterThan(5);
	});
});

// Places where Postgres would quietly behave differently from SQLite.
describe('same answers on Postgres', () => {
	const spend = (db: D1Database, amount_minor: number, occurred_at: string, counterparty = 'Shop', category_id: number | null = null) =>
		createManual(db, { direction: 'debit', amount_minor, currency: 'SGD', counterparty, occurred_at, category_id, note: null, ignored: false });
	const moneyIn = (db: D1Database, amount_minor: number, category_id: number | null, occurred_at = '2026-11-10T04:00:00.000Z') =>
		createManual(db, { direction: 'credit', amount_minor, currency: 'SGD', counterparty: 'From', occurred_at, category_id, note: null, ignored: false });
	const cat = async (db: D1Database, name: string) => (await listCategories(db)).find((c) => c.name === name)!.id;

	it('goals list in the order they were added, with or without a target date, and never go below zero', async () => {
		const t = await setup();
		await addGoal(t.DB, 'A', 10_000, '2027-01-01');
		await addGoal(t.DB, 'B', 5000, null);
		const goals = await listGoals(t.DB);
		expect(goals.map((g) => [g.name, g.target_date])).toEqual([['A', '2027-01-01'], ['B', null]]);
		await addToGoal(t.DB, goals[0].id, 2500);
		await addToGoal(t.DB, goals[0].id, -9000);
		expect((await listGoals(t.DB))[0].saved_minor).toBe(0);
	});
	it('a day boundary is Singapore midnight', async () => {
		const t = await setup();
		await spend(t.DB, 500, '2026-12-01T16:30:00.000Z');
		await spend(t.DB, 300, '2026-11-30T16:30:00.000Z');
		expect(await dailySpend(t.DB, '2026-12')).toEqual({ '2026-12-01': 300, '2026-12-02': 500 });
		expect(await monthlyTrend(t.DB, '2026-12', 2)).toEqual([
			{ month: '2026-11', income: 0, otherIn: 0, spend: 0 },
			{ month: '2026-12', income: 0, otherIn: 0, spend: 800 }
		]);
	});
	it('statement import fills every column from its JSON row', async () => {
		const t = await setup();
		await addRule(t.DB, 'ah seng', 'ignore', null);
		const s = parseStatement(pages);
		expect(await importRows(t.DB, s, [s.rows[0], s.rows[2]])).toBe(2);
		const [account] = await listAllAccounts(t.DB);
		const salary = await cat(t.DB, 'Salary');
		const rule = await t.DB.prepare('SELECT id FROM rules').first<{ id: number }>();
		const stored = (
			await t.DB.prepare(
				`SELECT account_id, bank_ref, parsed_direction, flow, parsed_amount_minor, parsed_counterparty, parsed_occurred_at,
				        parsed_category_id, category_source, rule_id, ignored, excerpt
				 FROM transactions ORDER BY parsed_amount_minor`
			).all<Record<string, unknown>>()
		).results;
		expect(stored).toEqual([
			{
				account_id: account.id, bank_ref: expect.stringMatching(/^stmt:/), parsed_direction: 'debit', flow: 'out', parsed_amount_minor: 180,
				parsed_counterparty: 'AH SENG KOPI', parsed_occurred_at: s.rows[0].occurred_at, parsed_category_id: null, category_source: null,
				rule_id: rule!.id, ignored: 1, excerpt: expect.stringContaining('NETS QR PAYMENT')
			},
			{
				account_id: account.id, bank_ref: expect.stringMatching(/^stmt:/), parsed_direction: 'credit', flow: 'in', parsed_amount_minor: 100_000,
				parsed_counterparty: 'ACME PTE LTD', parsed_occurred_at: s.rows[2].occurred_at, parsed_category_id: salary, category_source: 'rule',
				rule_id: null, ignored: 0, excerpt: expect.stringContaining('Salary')
			}
		]);
	});
	it('the alert sender check ignores case', async () => {
		const t = await setup();
		await t.DB.prepare(`INSERT INTO raw_emails (gmail_id, body_sha256, received_at, from_address) VALUES ('s1', 'x', ?, 'Alerts@DBS.com')`)
			.bind(new Date().toISOString())
			.run();
		expect(await lastAlertAge(t.DB)).toEqual([{ bank: 'DBS', days: 0 }]);
	});
	it('lists alert senders by bank name', async () => {
		const t = await setup();
		const at = new Date().toISOString();
		for (const [id, from] of [['s1', 'alerts@trustbank.sg'], ['s2', 'news@example.com'], ['s3', 'ibanking.alert@dbs.com']])
			await t.DB.prepare('INSERT INTO raw_emails (gmail_id, body_sha256, received_at, from_address) VALUES (?, ?, ?, ?)').bind(id, 'x', at, from).run();
		expect((await lastAlertAge(t.DB)).map((r) => r.bank)).toEqual(['DBS', 'Other', 'Trust']);
	});
	it('leaves a row on its account when moving it would clash with the same bank reference', async () => {
		const t = await setup();
		await t.DB.prepare(`INSERT INTO accounts (last4, institution) VALUES ('1111', 'dbs'), ('2222', 'dbs')`).run();
		await t.tx(1, 'debit', 'out', 500, 'Shop', '2026-11-05T04:00:00.000Z');
		await t.tx(2, 'debit', 'out', 500, 'Shop', '2026-11-05T04:00:00.000Z');
		await t.DB.prepare(`UPDATE transactions SET bank_ref = 'ref-1'`).run();
		const onB = (await searchLedger(t.DB, ANY)).find((r) => r.account_id === 2)!;
		const c = { direction: 'debit' as const, amount_minor: 500, currency: 'SGD', counterparty: 'Shop', occurred_at: onB.occurred_at, category_id: null, note: null, ignored: false };
		await saveCorrection(t.DB, onB.id, { ...c, account_id: 1 });
		expect(await getRow(t.DB, onB.id)).toMatchObject({ account_id: 2, counterparty: 'Shop', confirmed_at: expect.any(String) });
		// With no clash it moves.
		await t.DB.prepare(`UPDATE transactions SET bank_ref = NULL WHERE id = ?`).bind(onB.id).run();
		await saveCorrection(t.DB, onB.id, { ...c, account_id: 1 });
		expect((await getRow(t.DB, onB.id))!.account_id).toBe(1);
	});
	it('only money under an earned category is income; uncategorised money in is other money in', async () => {
		const t = await setup();
		await moneyIn(t.DB, 1000, await cat(t.DB, 'Salary'));
		await moneyIn(t.DB, 200, await cat(t.DB, 'Allowance'));
		await moneyIn(t.DB, 30, null);
		// "Other" fits both ways and has no money-in type: not earned.
		await moneyIn(t.DB, 4, await cat(t.DB, 'Other'));
		expect(await monthSummary(t.DB, '2026-11')).toEqual([{ currency: 'SGD', income: 1000, otherIn: 234, spend: 0, refunds: 0 }]);
		expect((await monthlyTrend(t.DB, '2026-11', 1))[0]).toEqual({ month: '2026-11', income: 1000, otherIn: 234, spend: 0 });
		expect((await incomeByCategory(t.DB, '2026-11')).map((r) => [r.id === null ? null : r.name, r.total])).toEqual([
			['Salary', 1000],
			['Allowance', 200],
			[null, 30],
			['Other', 4]
		]);
	});
	it('category totals leave out a category whose refunds beat its spending, and count splits on their own', async () => {
		const t = await setup();
		const food = await cat(t.DB, 'Food & drink');
		const shopping = await cat(t.DB, 'Shopping');
		const id = await spend(t.DB, 1000, '2026-11-05T04:00:00.000Z', 'Shop', food);
		expect(await addSplit(t.DB, id, shopping, 300, null)).toBe(true);
		expect(await addSplit(t.DB, id, shopping, 700, null)).toBe(false); // would leave nothing in the main category
		await createManual(t.DB, { direction: 'refund', amount_minor: 500, currency: 'SGD', counterparty: 'Back', occurred_at: '2026-11-06T04:00:00.000Z', category_id: shopping, note: null, ignored: false });
		expect((await categoryTotals(t.DB, NOV.start, NOV.end)).map((r) => [r.name, r.total])).toEqual([['Food & drink', 700]]);
	});
	it('shop names that differ only in case are one shop', async () => {
		const t = await setup();
		await spend(t.DB, 500, '2026-11-05T04:00:00.000Z', 'Kopi');
		await spend(t.DB, 300, '2026-11-06T04:00:00.000Z', 'KOPI');
		await spend(t.DB, 100, '2026-11-07T04:00:00.000Z', 'Tea');
		expect(await topMerchants(t.DB, '2026-11')).toEqual([
			{ name: expect.stringMatching(/^kopi$/i), total: 800, n: 2 },
			{ name: 'Tea', total: 100, n: 1 }
		]);
	});
	it('marks charges filed under a subscriptions category, and statement entries as untimed', async () => {
		const t = await setup();
		await addCategory(t.DB, 'Subscriptions', 'spend');
		await spend(t.DB, 1500, '2026-11-05T04:00:00.000Z', 'Netflix', await cat(t.DB, 'Subscriptions'));
		await spend(t.DB, 300, '2026-11-06T04:00:00.000Z', 'Kopi');
		expect((await chargesBetween(t.DB, NOV.start, NOV.end)).map((c) => [c.counterparty, c.marked, c.timed])).toEqual([
			['Netflix', 1, 1],
			['Kopi', 0, 1]
		]);
	});
	it('names sort as SQLite sorted them: capitals first, "Other" last', async () => {
		const t = await setup();
		await addCategory(t.DB, 'apple', 'spend');
		await addCategory(t.DB, 'Zoo', 'spend');
		const names = (await listCategories(t.DB)).map((c) => c.name);
		expect(names.indexOf('Zoo')).toBeLessThan(names.indexOf('apple'));
		expect(names.at(-1)).toBe('Other');
		await setBudget(t.DB, await cat(t.DB, 'apple'), 100);
		await setBudget(t.DB, await cat(t.DB, 'Zoo'), 100);
		await setBudget(t.DB, await cat(t.DB, 'Zoo'), 200);
		expect((await listBudgets(t.DB)).map((b) => [b.name, b.amount_minor])).toEqual([['Zoo', 200], ['apple', 100]]);
		await hideRecurring(t.DB, 'b', 'bee');
		await hideRecurring(t.DB, 'a', 'Bee');
		await hideRecurring(t.DB, 'a', 'Bee');
		expect((await listHiddenRecurring(t.DB)).map((h) => h.name)).toEqual(['Bee', 'bee']);
	});
	it('a savings account counts towards savings, as the number 1, and keeps it through a balance', async () => {
		const t = await setup();
		expect(await addAccount(t.DB, 'dbs', '1111', 'Everyday', 'bank')).toBe(true);
		expect(await addAccount(t.DB, 'dbs', '2222', 'Rainy day', 'savings')).toBe(true);
		expect(await addAccount(t.DB, 'dbs', '2222', 'Again', 'savings')).toBe(false);
		const [everyday, rainy] = await listAllAccounts(t.DB);
		expect(rainy).toMatchObject({ nickname: 'Rainy day', is_savings: 1, kind: 'bank' });
		const then = new Date('2026-11-01T00:00:00.000Z');
		await setAccountBalance(t.DB, everyday.id, 10_000, then);
		await setAccountBalance(t.DB, rainy.id, 50_000, then);
		await t.tx(rainy.id, 'credit', 'in', 2500, 'Interest', '2026-11-05T04:00:00.000Z');
		const held = totals(await listAllAccounts(t.DB), await accountActivity(t.DB, NOV.start, NOV.end));
		expect(held).toEqual({ total: 62_500, savings: 52_500, counted: 2 });
		await setAccountKind(t.DB, rainy.id, 'bank');
		expect((await listAllAccounts(t.DB))[1].is_savings).toBe(0);
	});
});

describe('putting things right afterwards', () => {
	const flowOf = async (t: Awaited<ReturnType<typeof setup>>, id: number) =>
		(await t.DB.prepare('SELECT flow FROM transactions WHERE id = ?').bind(id).first<{ flow: string | null }>())!.flow;
	const ids = async (t: Awaited<ReturnType<typeof setup>>) =>
		(await t.DB.prepare('SELECT id FROM transactions ORDER BY id').all<{ id: number }>()).results.map((r) => r.id);

	it('files a confirmed refund under what the spend was for', async () => {
		const t = await setup();
		const { confirmRefund } = await import('./ledger');
		const cats = await listCategories(t.DB);
		const food = cats.find((c) => c.name === 'Food & drink')!.id;
		const salary = cats.find((c) => c.name === 'Salary')!.id;
		await t.tx(null as never, 'debit', 'out', 5000, 'SHOP', '2026-11-05T04:00:00.000Z');
		await t.tx(null as never, 'credit', 'in', 5000, 'SHOP', '2026-11-07T04:00:00.000Z');
		const [spend, back] = await ids(t);
		await t.DB.prepare('UPDATE transactions SET parsed_category_id = ? WHERE id = ?').bind(food, spend).run();
		await t.DB.prepare('UPDATE transactions SET parsed_category_id = ? WHERE id = ?').bind(salary, back).run();
		await confirmRefund(t.DB, spend, back);
		expect(await getRow(t.DB, back)).toMatchObject({ direction: 'refund', refund_of_id: spend, category_name: 'Food & drink' });
		// A row cannot refund itself, and only a spend can be refunded.
		await confirmRefund(t.DB, spend, spend);
		expect((await getRow(t.DB, spend))!.direction).toBe('debit');
	});

	it('turns money in back into money in when its spending-lowering category is removed', async () => {
		const t = await setup();
		const { deleteCategory } = await import('./ledger');
		await addCategory(t.DB, 'Shared bills', 'offset');
		const cat = (await listCategories(t.DB)).find((c) => c.name === 'Shared bills')!.id;
		await t.tx(null as never, 'credit', 'in', 2000, 'FRIEND', '2026-11-07T04:00:00.000Z');
		const [id] = await ids(t);
		await saveCorrection(t.DB, id, { direction: 'credit', amount_minor: 2000, currency: 'SGD', counterparty: 'FRIEND', occurred_at: '2026-11-07T04:00:00.000Z', category_id: cat, note: null, ignored: false });
		expect((await getRow(t.DB, id))!.direction).toBe('refund');
		await deleteCategory(t.DB, cat);
		expect(await getRow(t.DB, id)).toMatchObject({ direction: 'credit', category_id: null });
	});

	it('moves the balance the right way after the direction is corrected', async () => {
		const t = await setup();
		await t.tx(null as never, 'debit', 'out', 2000, 'FRIEND', '2026-11-07T04:00:00.000Z');
		const [id] = await ids(t);
		const c = { amount_minor: 2000, currency: 'SGD', counterparty: 'FRIEND', occurred_at: '2026-11-07T04:00:00.000Z', category_id: null, note: null, ignored: false };
		await saveCorrection(t.DB, id, { ...c, direction: 'credit' });
		expect(await flowOf(t, id)).toBe('in');
		// A transfer does not say which way, so what is known is kept.
		await saveCorrection(t.DB, id, { ...c, direction: 'transfer' });
		expect(await flowOf(t, id)).toBe('in');
		await saveCorrection(t.DB, id, { ...c, direction: 'debit' });
		expect(await flowOf(t, id)).toBe('out');
	});

	it('undoes what a rule did to unsaved rows when the rule is deleted', async () => {
		const t = await setup();
		const { deleteRule, listRules } = await import('./ledger');
		const other = (await listCategories(t.DB)).find((c) => c.name === 'Other')!.id;
		const state = async (id: number) => {
			const r = (await getRow(t.DB, id))!;
			return { direction: r.direction, ignored: r.ignored, category_name: r.category_name };
		};
		const remove = async () => deleteRule(t.DB, (await listRules(t.DB))[0].id);

		await addRule(t.DB, 'zzshop', 'category', other);
		const a = await t.ingest({ id: 'r1', amount: '5.00', to: 'ZZSHOP ONE' });
		const kept = await t.ingest({ id: 'r2', amount: '6.00', to: 'ZZSHOP TWO' });
		expect(await state(a.id)).toMatchObject({ category_name: 'Other' });
		// A row the owner has saved keeps what it has.
		await saveCorrection(t.DB, kept.id, { direction: 'debit', amount_minor: 600, currency: 'SGD', counterparty: 'ZZSHOP TWO', occurred_at: kept.occurred_at, category_id: other, note: null, ignored: false });
		await remove();
		expect(await state(a.id)).toMatchObject({ category_name: null });
		expect(await state(kept.id)).toMatchObject({ category_name: 'Other' });

		await addRule(t.DB, 'zzshop one', 'ignore', null);
		expect(await state(a.id)).toMatchObject({ ignored: 1 });
		await remove();
		expect(await state(a.id)).toMatchObject({ ignored: 0 });

		await addRule(t.DB, 'zzshop one', 'mark_transfer', null);
		expect(await state(a.id)).toMatchObject({ direction: 'transfer' });
		await remove();
		expect(await state(a.id)).toMatchObject({ direction: 'debit' });
	});
});

describe('emails that go wrong after they are stored', () => {
	it('keeps an alert as a row to check when booking it fails', async () => {
		const t = await setup();
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const DB = new Proxy(t.DB, {
			get: (o, k) =>
				k === 'prepare'
					? (sql: string) => {
							if (sql.includes('INSERT INTO accounts')) throw new Error('boom');
							return o.prepare(sql);
						}
					: Reflect.get(o, k)
		});
		const out = await ingestEmail({ ...t, DB }, { gmailId: 'f1', raw: email({ id: 'f1', amount: '12.50', to: 'KOPITIAM BEDOK' }) });
		errors.mockRestore();
		expect(out).toMatchObject({ status: 'failed' });
		if (!('transactionId' in out)) throw new Error('no row');
		expect(await getRow(t.DB, out.transactionId)).toMatchObject({ needs_review: 1 });
		expect((await t.DB.prepare('SELECT parse_status FROM raw_emails').first<{ parse_status: string }>())!.parse_status).toBe('failed');
	});

	it('flags the same alert arriving again under another message id', async () => {
		const t = await setup();
		const first = await t.ingest({ id: 'd1', amount: '12.50', to: 'KOPITIAM BEDOK' });
		const again = await t.ingest({ id: 'd2', amount: '12.50', to: 'KOPITIAM BEDOK' });
		expect(first.needs_review).toBe(0);
		expect(again).toMatchObject({ needs_review: 1, possible_dup_of: first.id });
		expect(again.review_reasons).toContain('duplicate');
		// A different alert is not one.
		expect((await t.ingest({ id: 'd3', amount: '12.60', to: 'KOPITIAM BEDOK' })).needs_review).toBe(0);
	});

	it('flags a copy read at the same moment as the first, whichever finishes first', async () => {
		for (const order of ['first ends first', 'copy ends first']) {
			const t = await setup();
			// Two copies read at once: neither sees the other's row at the first check.
			const racing = new Proxy(t.DB, {
				get: (o, k) =>
					k === 'prepare' ? (sql: string) => (sql.includes('r.id < ?') ? { bind: () => ({ first: async () => null }) } : o.prepare(sql)) : Reflect.get(o, k)
			});
			const read = (id: string) => ingestEmail({ ...t, DB: racing }, { gmailId: id, raw: email({ id, amount: '12.50', to: 'KOPITIAM BEDOK' }) });
			// Both emails are stored before either is booked; the order they finish in is what differs.
			if (order === 'first ends first') {
				await read('c1');
				await read('c2');
			} else {
				await t.DB.prepare(`INSERT INTO raw_emails (gmail_id, body_sha256, received_at) VALUES ('c1', 'x', '2026-11-20T00:00:00Z')`).run();
				await read('c2');
				await read('c1');
			}
			const rows = (await t.DB.prepare('SELECT t.id, t.possible_dup_of, t.needs_review, r.gmail_id FROM transactions t JOIN raw_emails r ON r.id = t.raw_email_id ORDER BY r.id').all<{ id: number; possible_dup_of: number | null; needs_review: number; gmail_id: string }>()).results;
			expect(rows.map((r) => r.gmail_id)).toEqual(['c1', 'c2']);
			expect(rows[0]).toMatchObject({ possible_dup_of: null, needs_review: 0 });
			expect(rows[1]).toMatchObject({ possible_dup_of: rows[0].id, needs_review: 1 });
		}
	});

	it('puts an email that was stored but never read in "To check", after an hour', async () => {
		const t = await setup();
		await t.DB.prepare(`INSERT INTO raw_emails (gmail_id, body_sha256, received_at) VALUES ('s1', 'x', '2026-11-20T00:00:00Z')`).run();
		await t.DB.prepare(`INSERT INTO raw_emails (gmail_id, body_sha256, received_at) VALUES ('s2', 'y', '2026-11-20T00:50:00Z')`).run();
		expect(await sweepStuck(t.DB, new Date('2026-11-20T01:10:00Z'))).toBe(1);
		const rows = (await t.DB.prepare('SELECT t.needs_review, t.review_reasons, r.gmail_id, r.parse_status FROM transactions t JOIN raw_emails r ON r.id = t.raw_email_id').all<{ needs_review: number; review_reasons: string; gmail_id: string; parse_status: string }>()).results;
		expect(rows).toEqual([{ needs_review: 1, review_reasons: JSON.stringify(['could not read this email']), gmail_id: 's1', parse_status: 'failed' }]);
		// Done once: the next run finds nothing.
		expect(await sweepStuck(t.DB, new Date('2026-11-20T03:00:00Z'))).toBe(1);
		expect(await sweepStuck(t.DB, new Date('2026-11-20T03:00:00Z'))).toBe(0);
	});

	it('keeps the first copy counted when it is read again after its copy arrived', async () => {
		const t = await setup();
		const first = await t.ingest({ id: 'r1', amount: '12.50', to: 'KOPITIAM BEDOK' });
		const copy = await t.ingest({ id: 'r2', amount: '12.50', to: 'KOPITIAM BEDOK' });
		await ingestEmail(t, { gmailId: 'r1', raw: email({ id: 'r1', amount: '12.50', to: 'KOPITIAM BEDOK' }), reparse: true });
		// Only the later copy is the duplicate; the first stays in totals.
		expect(await getRow(t.DB, first.id)).toMatchObject({ possible_dup_of: null, needs_review: 0 });
		expect(await getRow(t.DB, copy.id)).toMatchObject({ possible_dup_of: first.id });
	});

	it('shows an alert whose only amount cannot be read, instead of dropping it', async () => {
		const t = await setup();
		const out = await ingestEmail(t, { gmailId: 'u9', raw: email({ id: 'u9', amount: '9.999', to: 'KOPITIAM BEDOK' }) });
		expect(out).toMatchObject({ status: 'review' });
		if (!('transactionId' in out)) throw new Error('no row');
		const row = (await getRow(t.DB, out.transactionId))!;
		expect(row).toMatchObject({ needs_review: 1, amount_minor: null });
		expect(row.review_reasons).toContain('could not be read');
		// An email with no amount at all is still only kept.
		const none = email({ id: 'u10', amount: '1.00', to: 'X' }).replace('Amount: SGD1.00', 'Your password was changed.');
		expect(await ingestEmail(t, { gmailId: 'u10', raw: none })).toMatchObject({ status: 'no_amount' });
		// ...and only for 90 days, like any other email.
		const kept = await t.DB.prepare(`SELECT purge_after FROM raw_emails WHERE gmail_id = 'u10'`).first<{ purge_after: string | null }>();
		expect(Date.parse(kept!.purge_after!) - Date.now()).toBeGreaterThan(89 * 86_400_000);
	});

	it('files an alert forwarded by hand under the bank it quotes', async () => {
		const t = await setup();
		const raw = [
			'From: Owner <owner@example.com>',
			'To: alerts@example.test',
			'Subject: Fwd: PayNow transfer',
			'Date: Wed, 18 Nov 2026 13:31:00 +0800',
			'Message-ID: <h1@owner>',
			'Content-Type: text/plain; charset=utf-8',
			'',
			'---------- Forwarded message ---------',
			'From: Trust Bank <alerts@trustbank.sg>',
			'Date: Wed, 18 Nov 2026 at 12:31',
			'Subject: PayNow transfer',
			'',
			'Your PayNow transfer of SGD 23.50 from A/C ending 4321 to TAN WEI MING on 18 Nov 2026 12:30 SGT is successful.',
			''
		].join('\r\n');
		const out = await ingestEmail(t, { gmailId: 'h1', raw });
		if (!('transactionId' in out)) throw new Error('no row');
		expect((await getRow(t.DB, out.transactionId))!.account_label).toBe('TRUST •4321');
	});
});
