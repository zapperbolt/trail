import { describe, expect, it } from 'vitest';
import { PALETTES, readPresets } from './themes';

describe('readPresets', () => {
	const five = PALETTES.map((p) => ({ p1: p.p1, p2: p.p2 }));
	it('starts from the built-in five', () => {
		expect(readPresets(null)).toEqual(five);
		expect(readPresets('not json')).toEqual(five);
	});
	it("keeps the owner's five, and falls back when the list is damaged", () => {
		const own = [...five.slice(0, 4), { p1: '#ABCDEF', p2: '#123456' }];
		expect(readPresets(JSON.stringify(own))[4]).toEqual({ p1: '#abcdef', p2: '#123456' });
		expect(readPresets(JSON.stringify(own.slice(0, 3)))).toEqual(five);
		expect(readPresets(JSON.stringify([...five.slice(0, 4), { p1: 'red', p2: '#123456' }]))).toEqual(five);
	});
});
