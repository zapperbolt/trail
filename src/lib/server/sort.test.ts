import { describe, expect, it } from 'vitest';
import { groupUncategorised, guessCategories, readGuesses } from './sort';

describe('groupUncategorised', () => {
	it('puts one name per line, biggest first, with a pattern every payment contains', () => {
		const groups = groupUncategorised([
			{ counterparty: 'KIAT HUAT MINI MART', amount_minor: 100 },
			{ counterparty: 'KIAT HUAT MINI MART', amount_minor: 540 },
			{ counterparty: 'TRANSIT 939754595', amount_minor: 343 },
			{ counterparty: 'TRANSIT 941137502', amount_minor: 455 },
			{ counterparty: 'TRANSIT 941137502', amount_minor: 100 },
			{ counterparty: null, amount_minor: 999 }
		]);
		expect(groups).toEqual([
			{ key: 'transit', name: 'TRANSIT 941137502', pattern: 'TRANSIT', count: 3, total: 898 },
			{ key: 'kiat huat mini mart', name: 'KIAT HUAT MINI MART', pattern: 'KIAT HUAT MINI MART', count: 2, total: 640 }
		]);
	});
	it('falls back to the full name when the shared start is too short to be safe', () => {
		const [g] = groupUncategorised([
			{ counterparty: 'AB 12345', amount_minor: 100 },
			{ counterparty: 'AB 67890', amount_minor: 100 }
		]);
		expect(g.pattern).toBe('AB 12345');
	});
});

describe('category guesses', () => {
	const cats = ['Food & drink', 'Groceries'];
	it('keeps only categories that exist, whatever shape the answer has', () => {
		const answer = { guesses: [{ i: 0, category: 'food & drink' }, { i: 1, category: 'Gambling' }, { i: 2, category: null }, { i: -1, category: 'Groceries' }] };
		expect(readGuesses(answer, cats)).toEqual([[0, 'Food & drink']]);
		expect(readGuesses({ response: JSON.stringify(answer) }, cats)).toEqual([[0, 'Food & drink']]);
		expect(readGuesses({ response: 'sorry' }, cats)).toEqual([]);
		expect(readGuesses(null, cats)).toEqual([]);
	});
	it('returns nothing when the model fails, and ignores positions that were not asked', async () => {
		const broken = { run: async () => Promise.reject(new Error('down')) };
		expect((await guessCategories(broken, ['A STALL'], cats)).size).toBe(0);
		const ok = { run: async () => ({ response: { guesses: [{ i: 0, category: 'Groceries' }, { i: 7, category: 'Groceries' }] } }) };
		expect([...(await guessCategories(ok, ['A MART'], cats))]).toEqual([[0, 'Groceries']]);
	});
});
