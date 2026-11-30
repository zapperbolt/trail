import { describe, expect, it } from 'vitest';
import { builtinCategory } from './merchants';

describe('builtinCategory', () => {
	it('knows common Singapore merchants as banks write them', () => {
		expect(builtinCategory('NTUC FAIRPRICE-JURONG PT')).toBe('Groceries');
		expect(builtinCategory('BUS/MRT 512345678')).toBe('Transport');
		expect(builtinCategory('GRAB*A-7XK2')).toBe('Transport');
		expect(builtinCategory('GrabFood SG')).toBe('Food & drink');
		expect(builtinCategory("McDonald's (AMK Hub)")).toBe('Food & drink');
		expect(builtinCategory('SP SERVICES LTD')).toBe('Bills & utilities');
		expect(builtinCategory('NETFLIX.COM')).toBe('Entertainment');
		expect(builtinCategory('Shopee Singapore')).toBe('Shopping');
		expect(builtinCategory('GUARDIAN HEALTH')).toBe('Health');
	});
	it('matches whole words only where a short name could mislead', () => {
		expect(builtinCategory('M1 LIMITED')).toBe('Bills & utilities');
		expect(builtinCategory('M1234 TRADING')).toBeNull();
		expect(builtinCategory('SEASHELL TRADING')).toBeNull();
		expect(builtinCategory('GIANTECH PTE LTD')).toBeNull();
	});
	it('files cash taken out as Cash', async () => {
		const { isAtmWithdrawal } = await import('./merchants');
		expect(builtinCategory('ATM withdrawal')).toBe('Cash');
		expect(builtinCategory('ATM Cash Withdrawal 12345678')).toBe('Cash');
		expect(builtinCategory('ATMOSPHERE CAFE')).toBe('Food & drink');
		expect(isAtmWithdrawal('You have made an ATM cash withdrawal of SGD 60.00')).toBe(true);
		expect(isAtmWithdrawal('Withdrawal at DBS ATM Jurong')).toBe(true);
		expect(isAtmWithdrawal('Your NETS Scan & Pay transaction was successful')).toBe(false);
	});
	it('leaves unknown names and people alone', () => {
		expect(builtinCategory('TAN AH KOW')).toBeNull();
		expect(builtinCategory(null)).toBeNull();
	});
});
