import { describe, expect, it } from 'vitest';
import { findAmountCandidates } from './candidates';
import { learnTemplate, readTemplates, type Template } from './template';

// A made-up bank format the fixed reader does not know. Every value is made up.
const SENDER = 'alerts@examplebank.sg';
const SUBJECT = 'Card Alert';
const alert = (o: { amount: string; payee: string; card: string; at?: string }) =>
	[
		'Dear Customer,',
		`You paid SGD ${o.amount} to ${o.payee} using card ending ${o.card} on ${o.at ?? '08 Mar 2026 13:05'}.`,
		'If this was not you, call us.'
	].join('\n');

const learn = (body: string, over: Partial<Parameters<typeof learnTemplate>[0]> = {}) =>
	learnTemplate({
		fromAddress: SENDER,
		subject: SUBJECT,
		body,
		direction: 'debit',
		amount_minor: 1230,
		currency: 'SGD',
		counterparty: 'KOPI CORNER',
		last4: '9876',
		...over
	});

const read = (templates: Template[], body: string, subject = SUBJECT) => readTemplates(templates, subject, body, findAmountCandidates(body));

describe('learning a pattern from a confirmed alert', () => {
	it('keeps only the bank\'s own wording', () => {
		const t = learn(alert({ amount: '12.30', payee: 'KOPI CORNER', card: '9876' }))!;
		expect(t).toMatchObject({ sender: SENDER, subject: 'Card Alert', direction: 'debit' });
		const stored = JSON.stringify(t);
		for (const value of ['KOPI', '9876', '12.30', '1230', '2026', 'Mar 2026']) expect(stored).not.toContain(value);
		expect(t.payee_before).toMatch(/to$/);
		expect(t.payee_after).toMatch(/^using card ending/);
		expect(t.last4_before).toMatch(/card ending$/);
	});

	it('reads the next alert in that format, with its own values', () => {
		const t = learn(alert({ amount: '12.30', payee: 'KOPI CORNER', card: '9876' }))!;
		expect(read([t], alert({ amount: '1,045.00', payee: 'EXAMPLE ELECTRONICS PTE. LTD.', card: '1111', at: '09 Mar 2026 08:00' }))).toEqual({
			direction: 'debit',
			amount_choice: 0,
			counterparty: 'EXAMPLE ELECTRONICS PTE. LTD.',
			account_last4: '1111',
			occurred_at: null,
			confidence: 0.9
		});
	});

	it('learns nothing it could not read back exactly', () => {
		const body = alert({ amount: '12.30', payee: 'KOPI CORNER', card: '9876' });
		// The confirmed payee is not in the email (the owner renamed it).
		expect(learn(body, { counterparty: 'Coffee' })).toBeNull();
		// The confirmed amount is not the one in the email.
		expect(learn(body, { amount_minor: 999 })).toBeNull();
		// A transfer may come from the owner's own rules, not from the email's wording.
		expect(learn(body, { direction: 'transfer' })).toBeNull();
		// Two different amounts need judgement.
		expect(learn(`${body}\nAvailable balance: SGD 50.00`)).toBeNull();
		// The payee twice: which one is the slot is unclear.
		expect(learn(`${body}\nKOPI CORNER thanks you.`)).toBeNull();
		// Nothing but the payee on its line and no label above: no wording to go by.
		expect(learn('SGD 12.30\nKOPI CORNER', { last4: null })).toBeNull();
	});

	it('learns without account digits when the email shows none', () => {
		const t = learn('You paid SGD 12.30 to KOPI CORNER today.', { last4: null })!;
		expect(t.last4_before).toBe('');
		expect(read([t], 'You paid SGD 3.00 to EXAMPLE BAKERY today.')).toMatchObject({ counterparty: 'EXAMPLE BAKERY', account_last4: null });
	});

	it('reads the account the email names when the confirmed row has none', () => {
		const t = learn(alert({ amount: '12.30', payee: 'KOPI CORNER', card: '9876' }), { last4: null })!;
		expect(t.last4_before).toMatch(/card ending$/);
		expect(read([t], alert({ amount: '4.50', payee: 'EXAMPLE BAKERY', card: '1111' }))).toMatchObject({ account_last4: '1111' });
		// Two accounts named and none confirmed: nothing safe to learn.
		expect(learn('You paid SGD 12.30 to KOPI CORNER today.\nCard ending 9876 is linked to account ending 5555.', { last4: null })).toBeNull();
	});

	it('keeps no month or weekday, so a pattern fits next month too', () => {
		const t = learn('You paid SGD 12.30 to KOPI CORNER on Sun, 08 Mar 2026.', { last4: null })!;
		expect(JSON.stringify(t)).not.toMatch(/Mar|Sun/);
		expect(read([t], 'You paid SGD 3.00 to EXAMPLE BAKERY on Wed, 01 Apr 2026.')).toMatchObject({ counterparty: 'EXAMPLE BAKERY' });
	});

	it('keeps no shop or phone code after "ending", so one pattern fits every shop', () => {
		const body = (payee: string, code: string) => `Amount: SGD 12.30\nFrom: Expenses A/C ending 9876\nTo: ${payee} (UEN ending ${code})`;
		const t = learn(body('KOPI CORNER', 'HMAX'))!;
		expect(t.payee_after).toBe('(UEN ending *)');
		expect(JSON.stringify(t)).not.toContain('HMAX');
		expect(read([t], body('EXAMPLE BAKERY', '12AB'))).toMatchObject({ counterparty: 'EXAMPLE BAKERY', account_last4: '9876' });
		// The code is one word of letters and digits, nothing more.
		expect(read([t], body('EXAMPLE BAKERY', 'AB CD'))).toBeNull();
	});

	it('learns a payee that sits on the line under its label', () => {
		const t = learn('Amount: SGD 12.30\nPaid to:\nKOPI CORNER\nFrom card ending 9876')!;
		expect(read([t], 'Amount: SGD 7.00\nPaid to:\nEXAMPLE BAKERY\nFrom card ending 2222')).toMatchObject({
			counterparty: 'EXAMPLE BAKERY',
			account_last4: '2222'
		});
	});
});

describe('reading with learned patterns', () => {
	const t = () => learn(alert({ amount: '12.30', payee: 'KOPI CORNER', card: '9876' }))!;
	const next = alert({ amount: '4.50', payee: 'EXAMPLE BAKERY', card: '9876' });

	it('leaves the email to the AI when anything does not fit', () => {
		expect(read([t()], next, 'Card Alert - Refund')).toBeNull();
		expect(read([t()], next.replace('using card ending', 'with card'))).toBeNull();
		expect(read([t()], `${next}\nAvailable balance: SGD 50.00`)).toBeNull();
		expect(read([t()], alert({ amount: '4.50', payee: '', card: '9876' }))).toBeNull();
		expect(read([], next)).toBeNull();
	});

	it('leaves it to the AI when two patterns disagree', () => {
		const refund = { ...t(), direction: 'refund' as const };
		expect(read([t(), refund], next)).toBeNull();
		expect(read([t(), t()], next)).toMatchObject({ direction: 'debit', counterparty: 'EXAMPLE BAKERY' });
	});

	it('never reads a payee that names an account or an address', () => {
		expect(read([t()], alert({ amount: '4.50', payee: 'Savings A/C ending 5555', card: '9876' }))).toBeNull();
		expect(read([t()], alert({ amount: '4.50', payee: 'someone@example.com', card: '9876' }))).toBeNull();
	});
});
