import { describe, expect, it } from 'vitest';
import { matchExisting, parseStatement, rowKey, type ExistingRow } from './statement';

// Same layout as a DBS/POSB consolidated statement; every value is made up.
const PAGE_1 = `Consolidated Statement
S/N: EN00000000000000
TAN WEI MING
BLK 1 EXAMPLE STREET
SGD 1,119.75
Account Summary as at 31 Jan 2026`;

const PAGE_2 = `Transaction Details as at 31 Jan 2026
Deposits
My Account Account No. 111-222333-4
Date Description Withdrawal (-) Deposit (+) Balance
CURRENCY: SINGAPORE DOLLAR
Balance Brought Forward SGD 100.00
02/01/2026 Debit Card Transaction
SHOPEE SG MP SINGAPORE SGP 30DEC
1111-2222-3333-4444
25.50 74.50
02/01/2026 Advice FAST Payment / Receipt
INCOMING PAYNOW REF 1234567
FROM: WEI MING TAN
20260102XXXXSGSGBRT1234567
OTHER
50.00 124.50
03/01/2026 Advice Point-Of-Sale Transaction or Proceeds
NETS QR PAYMENT 600000000000001
TO: AH SENG KOPI
1.80 122.70
Balance Carried Forward SGD 122.70
Transaction Details as of 31 Jan 2026
Page 2 of 4`;

const PAGE_3 = `My Account Account No. 111-222333-4
Date Description Withdrawal (-) Deposit (+) Balance
w
Balance Brought Forward SGD 122.70
08/01/2026 GIRO Salary
ACME PTE LTD
12345678
1,000.00 1,122.70
09/01/2026 ATM Transaction
12345678,EXAMPLE ST 1
60.00 1,062.70
10/01/2026 Debit Card Transaction
BUS/MRT 900000001 SI SGP 05JAN
1111-2222-3333-4444
2.95 1,059.75
11/01/2026 Advice FAST Payment / Receipt
INCOMING PAYNOW REF 7654321
FROM: LIM MEI LING
OTHER
60.00 1,119.75
31/01/2026 1,119.75
Total Balance Carried Forward in SGD: 90.25 1,110.00 1,119.75
Other Account Account No. 555-666777-8
Date Description Withdrawal (-) Deposit (+) Balance
CURRENCY: SINGAPORE DOLLAR
Balance Brought Forward SGD 0.00
31/01/2026 0.00
Total Balance Carried Forward in SGD: 0.00 0.00 0.00`;

const parsed = parseStatement([PAGE_1, PAGE_2, PAGE_3]);

describe('parseStatement', () => {
	it('reads every entry and agrees with the statement totals', () => {
		expect(parsed.warnings).toEqual([]);
		expect(parsed.holder).toBe('TAN WEI MING');
		expect(parsed.accounts).toEqual([
			{ number: '111-222333-4', name: 'My Account', rows: 7, out: 9025, in: 111_000, checked: true },
			{ number: '555-666777-8', name: 'Other Account', rows: 0, out: 0, in: 0, checked: true }
		]);
		expect(parsed.rows.map((r) => [r.counterparty, r.direction, r.amount_minor])).toEqual([
			['SHOPEE SG MP', 'debit', 2550],
			['WEI MING TAN', 'transfer', 5000],
			['AH SENG KOPI', 'debit', 180],
			['ACME PTE LTD', 'credit', 100_000],
			['ATM withdrawal', 'debit', 6000],
			['BUS/MRT 900000001', 'debit', 295],
			['LIM MEI LING', 'credit', 6000]
		]);
	});
	it('dates a card entry by when it happened, across a new year', () => {
		expect(parsed.rows[0]).toMatchObject({ posted: '2026-01-02', date: '2025-12-30', occurred_at: '2025-12-30T04:00:00.000Z' });
		expect(parsed.rows[5]).toMatchObject({ posted: '2026-01-10', date: '2026-01-05' });
		expect(parsed.rows[3]).toMatchObject({ posted: '2026-01-08', date: '2026-01-08' });
	});
	it('says so when the entries do not add up', () => {
		const broken = parseStatement([PAGE_1, PAGE_2, PAGE_3.replace('60.00 1,062.70\n', '')]);
		expect(broken.accounts[0].checked).toBe(false);
		expect(broken.warnings.length).toBeGreaterThan(0);
	});
	it('rejects text that is not a statement', () => {
		expect(parseStatement(['Hello', 'World']).warnings).toEqual(['This does not look like a DBS or POSB consolidated statement.']);
	});
});

describe('matchExisting', () => {
	const ex = (e: Partial<ExistingRow> & { id: number }): ExistingRow => ({
		direction: 'debit',
		amount_minor: 0,
		currency: 'SGD',
		occurred_at: '2026-01-01T00:00:00Z',
		bank_ref: null,
		...e
	});
	it('finds entries a bank alert already brought in', () => {
		const status = matchExisting(parsed.rows, [
			// The alert came when the card was used, three days before posting.
			ex({ id: 1, amount_minor: 2550, occurred_at: '2025-12-30T11:20:00Z' }),
			// Same amount, wrong direction.
			ex({ id: 2, amount_minor: 6000, direction: 'debit', occurred_at: '2026-01-11T02:00:00Z' }),
			// Same amount, weeks away.
			ex({ id: 3, amount_minor: 180, occurred_at: '2026-01-25T02:00:00Z' })
		]);
		expect(status[0]).toEqual({ status: 'matched', id: 1 });
		expect(status[2]).toEqual({ status: 'new' });
		// The debit alert matches the ATM withdrawal of 9 Jan only if in range: it is not.
		expect(status[4]).toEqual({ status: 'new' });
		expect(status[6]).toEqual({ status: 'new' });
	});
	it('uses each existing transaction once', () => {
		const twice = [parsed.rows[2], { ...parsed.rows[2], balance_minor: 1 }];
		const status = matchExisting(twice, [ex({ id: 9, amount_minor: 180, occurred_at: '2026-01-03T05:00:00Z' })]);
		expect(status).toEqual([{ status: 'matched', id: 9 }, { status: 'new' }]);
	});
	it('recognises a statement that was imported before', () => {
		const status = matchExisting(parsed.rows, [ex({ id: 5, bank_ref: rowKey(parsed.rows[3]), amount_minor: 100_000, direction: 'credit' })]);
		expect(status[3]).toEqual({ status: 'imported' });
		expect(status.filter((s) => s.status === 'new')).toHaveLength(6);
	});
});
