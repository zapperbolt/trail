import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findAmountCandidates, parseBankEmail } from './index';

// Real DBS alerts with every personal detail replaced: names, amounts, dates,
// account digits, reference numbers and all links. The layout is untouched.
const load = (name: string) => readFileSync(`src/lib/server/parse/fixtures/${name}.eml`, 'utf8');
const RECEIVED = '2026-03-11T02:00:00.000Z';
// The model must not be needed for a layout the parser knows.
const noAi = { run: async () => Promise.reject(new Error('the AI model was asked')) };

describe('real DBS alerts, read without AI', () => {
	it('NETS Scan & Pay', async () => {
		const { result } = await parseBankEmail(load('nets-scan-pay'), noAi, RECEIVED);
		expect(result).toEqual({
			direction: 'debit',
			amount_minor: 420,
			currency: 'SGD',
			counterparty: 'EXAMPLE DRINKS',
			account_last4: '1234',
			occurred_at: '2026-03-09T04:15:00.000Z',
			needs_review: false,
			review_reasons: [],
			parse_path: 'layout'
		});
	});
	it('PayNow to a business', async () => {
		const { result } = await parseBankEmail(load('paynow-out'), noAi, RECEIVED);
		expect(result).toMatchObject({
			direction: 'debit',
			amount_minor: 680,
			counterparty: 'EXAMPLE BAKERY TRADING PTE. LTD.',
			account_last4: '1234',
			occurred_at: '2026-03-09T01:05:00.000Z',
			needs_review: false
		});
	});
	it('money received', async () => {
		const { result } = await parseBankEmail(load('received-transfer'), noAi, RECEIVED);
		expect(result).toMatchObject({
			direction: 'credit',
			amount_minor: 2500,
			counterparty: 'TAN WEI MING',
			account_last4: '1234',
			occurred_at: '2026-03-10T10:30:00.000Z',
			needs_review: false
		});
	});
	it('PayNow to a phone number', async () => {
		const { result } = await parseBankEmail(load('paynow-mobile'), noAi, RECEIVED);
		expect(result).toEqual({
			direction: 'debit',
			amount_minor: 1500,
			currency: 'SGD',
			counterparty: 'TAN WEI MING',
			account_last4: '1234',
			occurred_at: '2026-03-09T06:40:00.000Z',
			needs_review: false,
			review_reasons: [],
			parse_path: 'layout'
		});
	});
	it('Trust Bank PayNow', async () => {
		const { result } = await parseBankEmail(load('trust-paynow'), noAi, RECEIVED);
		expect(result).toEqual({
			direction: 'debit',
			amount_minor: 2350,
			currency: 'SGD',
			counterparty: 'TAN WEI MING',
			account_last4: '4321',
			occurred_at: '2026-03-07T06:30:00.000Z',
			needs_review: false,
			review_reasons: [],
			parse_path: 'layout'
		});
	});
	it('finds no amount in alerts about settings', async () => {
		for (const name of ['manage-alert', 'manage-card']) {
			const { body } = await parseBankEmail(load(name), null, RECEIVED);
			expect(findAmountCandidates(body)).toEqual([]);
		}
	});
	it('leaves odd layouts to the AI model', async () => {
		const { readLayout } = await import('./layout');
		const one = [{ raw: 'S$5.00', currency: 'SGD', minor: 500, line: '', index: 0 }];
		const read = (text: string) => readLayout(text, one);
		expect(read('From: DBS/POSB Account ending 1234\nTo: EXAMPLE SHOP')).toMatchObject({ direction: 'debit', counterparty: 'EXAMPLE SHOP' });
		// A phone number is not an account of the owner's.
		expect(read('From: My Account\nTo: JOHN (Mobile ending 5678)')).toBeNull();
		// Both sides are accounts: a move between them needs judgement.
		expect(read('From: My Account ending 1234\nTo: Savings Account ending 5678')).toBeNull();
		// Nothing after "To:" must not swallow the next line.
		expect(read('From: DBS/POSB Account ending 1234\nTo:\nDate & Time: 09 Mar 12:15')).toBeNull();
		expect(read('From: A\nFrom: DBS/POSB Account ending 1234\nTo: B')).toBeNull();
		// A phone number with no name in front is not a payee.
		expect(read('From: Expenses A/C ending 1234\nTo: (MOBILE ending 5678)')).toBeNull();
		// The Trust Bank sentence must be whole: a second amount or a missing payee is left alone.
		expect(read('Your PayNow transfer of SGD 5.00 from A/C ending 1234 to  on 07 Mar 2026 14:30 SGT is successful.')).toBeNull();
		expect(read('Your PayNow transfer of SGD 5.00 from A/C ending 1234 is successful.')).toBeNull();
	});
});
