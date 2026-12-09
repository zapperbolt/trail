import { describe, expect, it } from 'vitest';
import { findAmountCandidates } from './candidates';
import { toMinor } from './currency';
import { __test, type AiRunner, type Extraction } from './extract';
import { applyGates, nearAnchor, parseSgt, writtenTime } from './gates';
import { detectDirection } from './hints';
import { decodeRfc2047 } from './mime';
import { parseBankEmail } from './index';

// SYNTHETIC fixtures. Replace them with real, anonymised DBS / Trust Bank alerts
//. Formats below are guesses, not copies of real emails.
const RAW_DBS_CARD = [
	'From: DBS Alerts <ibanking.alert@dbs.com>',
	'To: owner@example.com',
	'Subject: Card Transaction Alert',
	'Date: Wed, 19 Nov 2026 12:31:00 +0800',
	'Message-ID: <abc123@dbs.com>',
	'Content-Type: text/plain; charset=utf-8',
	'',
	'Transaction Ref: 778812',
	'Dear Customer,',
	'We refer to your card transaction request dated 19/11/26.',
	'Date & Time: 19 NOV 12:30 (SGT)',
	'Amount: SGD12.50',
	'From: DBS/POSB card ending 4321',
	'To: KOPITIAM BEDOK',
	'Available balance: SGD 1,234.00',
	''
].join('\r\n');

const RAW_FORWARDED = [
	'From: Owner <owner@gmail.com>',
	'To: owner@gmail.com',
	'Subject: Fwd: You have received money',
	'Date: Wed, 19 Nov 2026 13:00:00 +0800',
	'Content-Type: multipart/mixed; boundary="b1"',
	'',
	'--b1',
	'Content-Type: text/plain',
	'',
	'see attached',
	'--b1',
	'Content-Type: message/rfc822',
	'',
	'From: Trust Bank <alerts@trustbank.sg>',
	'Subject: You have received money',
	'Content-Type: text/plain',
	'',
	'You have received S$250.00 from JOHN TAN via PayNow.',
	'--b1--',
	''
].join('\r\n');

const fakeAi = (out: Partial<Extraction>): AiRunner => ({
	async run() {
		return {
			response: {
				direction: null,
				amount_choice: null,
				counterparty: null,
				account_last4: null,
				occurred_at: null,
				confidence: 0.9,
				...out
			}
		};
	}
});

describe('toMinor', () => {
	it('converts without floating point', () => {
		expect(toMinor('12.50', 'SGD')).toBe(1250);
		expect(toMinor('1,234.5', 'SGD')).toBe(123450);
		expect(toMinor('0.1', 'SGD')).toBe(10);
		expect(toMinor('1000', 'JPY')).toBe(1000);
		expect(toMinor('1000.00', 'JPY')).toBe(1000);
	});
	it('rejects too many decimals and zero', () => {
		expect(toMinor('12.505', 'SGD')).toBeNull();
		expect(toMinor('10.5', 'JPY')).toBeNull();
		expect(toMinor('0', 'SGD')).toBeNull();
	});
});

describe('findAmountCandidates', () => {
	it('returns every amount, not just the first', () => {
		const c = findAmountCandidates('Amount: SGD12.50\nAvailable balance: SGD 1,234.00');
		expect(c.map((x) => [x.minor, x.currency])).toEqual([
			[1250, 'SGD'],
			[123400, 'SGD']
		]);
	});
	it('handles multi-group thousands (reference single-pass bug)', () => {
		expect(findAmountCandidates('SGD 1,234,567.89')[0].minor).toBe(123456789);
	});
	it('ignores limit phrases', () => {
		expect(findAmountCandidates('protected up to S$100,000 per depositor')).toEqual([]);
		expect(findAmountCandidates('S$5 million')).toEqual([]);
	});
	it('reads amount-first and symbol forms', () => {
		expect(findAmountCandidates('paid 3.20 SGD')[0]).toMatchObject({ minor: 320, currency: 'SGD' });
		expect(findAmountCandidates('US$9.99 charged')[0]).toMatchObject({ minor: 999, currency: 'USD' });
	});
	it('does not read a card number or reference in front of an amount as one', () => {
		expect(findAmountCandidates('Card ending 1234 SGD 5.00 at KOPITIAM').map((x) => x.minor)).toEqual([500]);
		expect(findAmountCandidates('Transaction Ref 88 SGD 5.00').map((x) => x.minor)).toEqual([500]);
	});
	it('reads an amount followed by a shop whose name starts with K', () => {
		expect(findAmountCandidates('SGD 5.00 K-BOX KARAOKE').map((x) => x.minor)).toEqual([500]);
		expect(findAmountCandidates('SGD 12.00 KOPITIAM').map((x) => x.minor)).toEqual([1200]);
		// "5k" is still not an amount.
		expect(findAmountCandidates('rewards up to SGD 5k')).toEqual([]);
	});
});

describe('hints', () => {
	it('guesses direction from keywords only', () => {
		expect(detectDirection('Card Transaction Alert', '')).toBe('debit');
		expect(detectDirection('You have received money', '')).toBe('credit');
		expect(detectDirection('Refund processed', 'refund of S$5')).toBe('refund');
		expect(detectDirection('Update', 'hello')).toBeNull();
	});
});

describe('gates', () => {
	const body = 'Amount: SGD12.50\nFrom: card ending 4321\nTo: KOPITIAM BEDOK\nAvailable balance: SGD 1,234.00';
	const cands = findAmountCandidates(body);
	const hints = { bank: 'dbs' as const, direction: 'debit' as const };
	const now = '2026-11-19T04:31:00.000Z';

	it('accepts a clean, provable extraction', () => {
		const r = applyGates(
			body,
			cands,
			{ direction: 'debit', amount_choice: 0, counterparty: 'KOPITIAM BEDOK', account_last4: '4321', occurred_at: '2026-11-19 12:30', confidence: 0.95 },
			hints,
			now,
			now
		);
		expect(r).toMatchObject({ amount_minor: 1250, currency: 'SGD', counterparty: 'KOPITIAM BEDOK', account_last4: '4321' });
		expect(r.occurred_at).toBe('2026-11-19T04:30:00.000Z');
		// Two different amounts exist, so it still asks for review.
		expect(r.review_reasons).toContain('several different amounts');
	});

	it('drops invented values and flags review', () => {
		const r = applyGates(
			body,
			cands,
			{ direction: 'debit', amount_choice: 7, counterparty: 'STARBUCKS', account_last4: '9999', occurred_at: '2020-01-01', confidence: 0.9 },
			hints,
			now,
			now
		);
		expect(r.amount_minor).toBeNull();
		expect(r.counterparty).toBeNull();
		expect(r.account_last4).toBeNull();
		expect(r.occurred_at).toBe(now);
		expect(r.needs_review).toBe(true);
	});

	it('never accepts the bank as counterparty', () => {
		const r = applyGates('Paid S$5 to DBS', findAmountCandidates('Paid S$5 to DBS'), { direction: 'debit', amount_choice: 0, counterparty: 'DBS', account_last4: null, occurred_at: null, confidence: 0.9 }, hints, now, now);
		expect(r.counterparty).toBeNull();
	});

	it('falls back to review when the extractor is down', () => {
		const r = applyGates(body, cands, null, hints, now, now);
		expect(r).toMatchObject({ parse_path: 'fallback', needs_review: true, amount_minor: 1250, direction: 'debit' });
	});

	it('does not take four digits out of a longer number as the account', () => {
		const body = 'Paid S$5.00 to SHOP on 08 Mar 2026, reference 20261234';
		const read = (last4: string) =>
			applyGates(body, findAmountCandidates(body), { direction: 'debit', amount_choice: 0, counterparty: 'SHOP', account_last4: last4, occurred_at: null, confidence: 0.9 }, hints, now, now);
		expect(read('6123')).toMatchObject({ account_last4: null, needs_review: true });
		expect(read('6123').review_reasons).toContain('account digits not found in email');
		// Four digits standing alone are still accepted.
		expect(read('2026').account_last4).toBe('2026');
	});

	it('repairs a wrong year on alerts that omit it (DBS "18 Nov 20:21 SGT")', () => {
		const emailDate = '2026-11-18T12:21:33.000Z';
		const r = applyGates(
			'Date & Time: 18 Nov 20:21 SGT Amount: S$2.70 To: BUBBLE TEA',
			findAmountCandidates('Amount: S$2.70'),
			{ direction: 'debit', amount_choice: 0, counterparty: 'BUBBLE TEA', account_last4: null, occurred_at: '2024-11-18 20:21', confidence: 0.95 },
			hints,
			emailDate,
			emailDate
		);
		expect(r.occurred_at).toBe('2026-11-18T12:21:00.000Z');
		expect(r.review_reasons).not.toContain('transaction time unclear');
	});

	it('still rejects a time far from the email date', () => {
		expect(nearAnchor('2026-10-01 10:00', '2026-11-18T12:00:00.000Z')).toBeNull();
		expect(nearAnchor('2025-12-31 23:50', '2026-01-01T02:00:00.000Z')).toBe('2025-12-31T15:50:00.000Z');
	});

	it('parses SGT times', () => {
		expect(parseSgt('2026-11-19 00:15')).toBe('2026-11-18T16:15:00.000Z');
		expect(parseSgt('nope')).toBeNull();
	});
});

describe('extractor output coercion', () => {
	it('accepts JSON wrapped in prose and clamps confidence', () => {
		const e = __test.coerce({ response: 'sure: {"direction":"credit","amount_choice":0,"counterparty":"X","account_last4":null,"occurred_at":null,"confidence":3}' });
		expect(e).toMatchObject({ direction: 'credit', amount_choice: 0, confidence: 1 });
	});
	it('rejects garbage', () => {
		expect(__test.coerce('no json here')).toBeNull();
	});
});

describe('parseBankEmail (end to end, synthetic)', () => {
	it('reads a DBS-style card alert', async () => {
		const out = await parseBankEmail(
			RAW_DBS_CARD,
			fakeAi({ direction: 'debit', amount_choice: 0, counterparty: 'KOPITIAM BEDOK', account_last4: '4321', occurred_at: '2026-11-19 12:30' }),
			'2026-11-19T04:32:00.000Z'
		);
		expect(out.mime.messageId).toBe('<abc123@dbs.com>');
		expect(out.result).toMatchObject({ direction: 'debit', amount_minor: 1250, counterparty: 'KOPITIAM BEDOK', account_last4: '4321' });
	});

	it('reads a payment inside a forwarded .eml attachment', async () => {
		const out = await parseBankEmail(
			RAW_FORWARDED,
			fakeAi({ direction: 'credit', amount_choice: 0, counterparty: 'JOHN TAN' }),
			'2026-11-19T05:00:00.000Z'
		);
		expect(out.result).toMatchObject({ direction: 'credit', amount_minor: 25000, currency: 'SGD', counterparty: 'JOHN TAN', needs_review: false });
	});
});

describe('decodeRfc2047', () => {
	it('decodes base64 and Q words', () => {
		expect(decodeRfc2047('=?UTF-8?B?Q2FyZCBBbGVydA==?=')).toBe('Card Alert');
		expect(decodeRfc2047('=?UTF-8?Q?Card_Alert?=')).toBe('Card Alert');
	});
});

describe('writtenTime', () => {
	const sent = '2026-11-12T13:23:10.000Z';
	it('reads a 24-hour DBS time with no year', () => {
		const body = 'We refer to your PAYNOW dated 12 Nov.\nDate & Time: 12 Nov 21:22 (SGT) Amount: SGD5.00 From: Expenses A/C ending 0000 To: A SHOP';
		expect(writtenTime(body, sent)).toBe('2026-11-12T13:22:00.000Z');
	});
	it('reads 12-hour times and a written year', () => {
		expect(writtenTime('Date & Time: 12 Nov 2026 9:22 PM', sent)).toBe('2026-11-12T13:22:00.000Z');
		expect(writtenTime('on 3 November 2026 at 12:05 am', sent)).toBe('2026-11-02T16:05:00.000Z');
	});
	it('puts a December alert read in January in the year before', () => {
		expect(writtenTime('Date & Time: 31 Dec 23:50 (SGT)', '2027-01-01T02:00:00.000Z')).toBe('2026-12-31T15:50:00.000Z');
	});
	it('keeps the written time on an old alert forwarded days later', () => {
		expect(writtenTime('Date & Time: 02 Oct 08:15 (SGT)', '2026-11-20T03:00:00.000Z')).toBe('2026-10-02T00:15:00.000Z');
	});
	it('finds nothing when the email has no time', () => {
		expect(writtenTime('Amount: SGD 5.00 at A SHOP', sent)).toBeNull();
	});
	it('never sends an alert to review over its time', () => {
		const body = 'Date & Time: 12 Nov 21:22 (SGT) Amount: SGD5.00 To: A SHOP';
		const candidates = [{ raw: 'SGD5.00', minor: 500, currency: 'SGD', line: body }];
		const extraction = { direction: 'debit' as const, amount_choice: 0, counterparty: 'A SHOP', account_last4: null, occurred_at: 'not a date', confidence: 0.9 };
		const r = applyGates(body, candidates as never, extraction, { bank: 'dbs', direction: 'debit' } as never, sent, sent);
		expect(r.occurred_at).toBe('2026-11-12T13:22:00.000Z');
		expect(r.needs_review).toBe(false);
	});
});

describe('amounts that are easy to misread', () => {
	const found = (text: string) => findAmountCandidates(text).map((c) => `${c.currency} ${c.minor}`);
	it('does not join a number to a currency on the next line', () => {
		expect(found('Ref 12345\nSGD 5.00')).toEqual(['SGD 500']);
	});
	it('does not read an amount again with the currency of the next one', () => {
		expect(found('Charged USD 5.00 SGD 6.80 to your card')).toEqual(['USD 500', 'SGD 680']);
	});
	it('takes the currency code written beside a bare dollar sign', () => {
		expect(found('You paid USD $5.00 today')).toEqual(['USD 500']);
		expect(found('You paid $5.00 USD today')).toEqual(['USD 500']);
		expect(found('You paid $5.00 today')).toEqual(['SGD 500']);
		// A word that is not a currency changes nothing.
		expect(found('PAY $5.00 NOW')).toEqual(['SGD 500']);
	});
	it('does not guess whether a dot in a currency with no cents is thousands', async () => {
		const { hasUnreadAmount } = await import('./candidates');
		expect(toMinor('15.000', 'IDR')).toBeNull();
		expect(toMinor('1000.00', 'JPY')).toBe(1000);
		expect(found('Rp 15.000')).toEqual([]);
		expect(hasUnreadAmount('Rp 15.000')).toBe(true);
		expect(hasUnreadAmount('SGD 5.00')).toBe(false);
		expect(hasUnreadAmount('Your one-time password is 123456')).toBe(false);
	});
});

describe('writtenTime, at the edges', () => {
	it('puts a transaction just after midnight on New Year in the new year', () => {
		// The email is stamped 23:59:30 on 31 December in Singapore; the bank wrote 00:01 on 1 January.
		expect(writtenTime('Date & Time: 1 Jan 00:01 (SGT)', '2026-12-31T15:59:30.000Z')).toBe('2026-12-31T16:01:00.000Z');
	});
	it('reads "p.m." and "a.m." written with dots', () => {
		expect(writtenTime('on 12 Nov 2026 9.22 p.m. at SHOP', '2026-11-12T13:30:00.000Z')).toBe('2026-11-12T13:22:00.000Z');
		expect(writtenTime('on 12 Nov 2026 12.05 a.m. at SHOP', '2026-11-12T13:30:00.000Z')).toBe('2026-11-11T16:05:00.000Z');
		// Not the start of a word.
		expect(writtenTime('on 12 Nov 2026 9:22 amount due', '2026-11-12T13:30:00.000Z')).toBe('2026-11-12T01:22:00.000Z');
	});
});
