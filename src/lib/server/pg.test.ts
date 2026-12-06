import { describe, expect, it } from 'vitest';
import { coerceRow, pgDb, translatePlaceholders, type Exec } from './pg';

describe('translatePlaceholders', () => {
	it('numbers bare ? in order', () => expect(translatePlaceholders('a = ? AND b = ?')).toBe('a = $1 AND b = $2'));
	it('keeps explicit numbers', () => expect(translatePlaceholders('x = ?2 OR y = ?1')).toBe('x = $2 OR y = $1'));
	it('a bare ? after ?3 is 4', () => expect(translatePlaceholders('?3, ?, ?1')).toBe('$3, $4, $1'));
	it('ignores ? inside literals', () => expect(translatePlaceholders("x LIKE 'what?' AND y = ?")).toBe("x LIKE 'what?' AND y = $1"));
	it('handles escaped quotes', () => expect(translatePlaceholders("x = 'it''s?' AND y = ?")).toBe("x = 'it''s?' AND y = $1"));
	it('an apostrophe in a -- comment does not hide later placeholders', () =>
		expect(translatePlaceholders("a = ?,\n -- the parser's guess\n b = ?")).toBe("a = $1,\n -- the parser's guess\n b = $2"));
	it('a ? inside a -- comment is not counted', () =>
		expect(translatePlaceholders('a = ? -- why?\n AND b = ?')).toBe('a = $1 -- why?\n AND b = $2'));
	it('a ? or apostrophe inside a /* */ comment is not counted', () =>
		expect(translatePlaceholders("a = ? /* it's? */ AND b = ?")).toBe("a = $1 /* it's? */ AND b = $2"));
});

describe('coerceRow', () => {
	it('turns int8, numeric and bool into numbers', () =>
		expect(coerceRow({ a: '12', b: '3.5', c: true, d: null, e: 'x' }, [
			{ name: 'a', dataTypeID: 20 }, { name: 'b', dataTypeID: 1700 }, { name: 'c', dataTypeID: 16 }, { name: 'd', dataTypeID: 20 }, { name: 'e', dataTypeID: 25 }
		])).toEqual({ a: 12, b: 3.5, c: 1, d: null, e: 'x' }));
});

describe('pgDb', () => {
	const calls: Parameters<Exec>[] = [];
	const exec: Exec = async (stmts, userId) => {
		calls.push([stmts, userId]);
		return stmts.map(() => ({ rows: [{ n: '2' }], fields: [{ name: 'n', dataTypeID: 20 }], rowCount: 1 }));
	};
	it('sends translated SQL, user id and null for undefined', async () => {
		const row = await pgDb(exec, 7).prepare('SELECT ? AS n, ?').bind(1, undefined).first<{ n: number }>();
		expect(row).toEqual({ n: 2 });
		expect(calls.at(-1)).toEqual([[{ text: 'SELECT $1 AS n, $2', params: [1, null] }], 7]);
	});
	it('run reports changes; batch is one exec call', async () => {
		const db = pgDb(exec, null);
		expect((await db.prepare('DELETE FROM x').run()).meta.changes).toBe(1);
		const before = calls.length;
		const out = await db.batch([db.prepare('SELECT 1'), db.prepare('SELECT 2')]);
		expect(calls.length - before).toBe(1);
		expect(out).toHaveLength(2);
	});
});
