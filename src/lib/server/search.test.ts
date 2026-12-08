import { describe, expect, it } from 'vitest';
import { readSearch } from './search';

const read = (query: string) => readSearch(new URL(`https://example.test/transactions?${query}`));

describe('Activity filters from the URL', () => {
	it('keeps a real day and drops one that is not on the calendar', () => {
		expect(read('from=2026-11-01&to=2026-11-30')).toMatchObject({ from: '2026-11-01', to: '2026-11-30', scope: 'range' });
		expect(read('from=2026-13-01')).toMatchObject({ from: '', scope: 'month' });
		expect(read('to=2026-02-40')).toMatchObject({ to: '', scope: 'month' });
		expect(read('from=yesterday')).toMatchObject({ from: '' });
	});
});
