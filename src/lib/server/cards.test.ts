import { describe, expect, it } from 'vitest';
import { isCardPayment } from './cards';

describe('isCardPayment', () => {
	it('knows a credit card bill being paid', () => {
		expect(isCardPayment('DBS CARDS')).toBe(true);
		expect(isCardPayment('UOB Card Centre')).toBe(true);
		expect(isCardPayment('CITIBANK CREDIT CARDS')).toBe(true);
		expect(isCardPayment('Credit Card Payment')).toBe(true);
		expect(isCardPayment('CC BILL PAYMENT - 1234')).toBe(true);
		expect(isCardPayment('DBSC-4119110012345678 : I-BANK')).toBe(true);
		expect(isCardPayment(null, 'Bill Payment | DBSC-4119110012345678 : I-BANK')).toBe(false);
		expect(isCardPayment('SOMETHING', 'DBSC-4119110012345678')).toBe(true);
	});
	it('leaves shops and people alone', () => {
		expect(isCardPayment('POKEMON CARD SHOP')).toBe(false);
		expect(isCardPayment('CARDS N GIFTS PTE LTD')).toBe(false);
		expect(isCardPayment('DBS VICKERS')).toBe(false);
		expect(isCardPayment('TRUST BANK')).toBe(false);
		expect(isCardPayment('EZ-LINK CARD TOP UP')).toBe(false);
		expect(isCardPayment('TAN AH KOW')).toBe(false);
		expect(isCardPayment(null)).toBe(false);
	});
});
