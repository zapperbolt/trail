// Test helper: an in-memory database with every migration applied, behind the
// small part of the D1 API the app uses. Only imported by tests.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

type Value = string | number | null;

class Statement {
	constructor(
		private db: DatabaseSync,
		private sql: string,
		private args: Value[] = []
	) {}
	bind(...args: unknown[]) {
		return new Statement(this.db, this.sql, args.map((a) => (a === undefined ? null : (a as Value))));
	}
	async first<T>(): Promise<T | null> {
		const row = this.db.prepare(this.sql).get(...this.args);
		return row ? ({ ...row } as T) : null;
	}
	async all<T>(): Promise<{ results: T[] }> {
		return { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r }) as T) };
	}
	async run() {
		const r = this.db.prepare(this.sql).run(...this.args);
		return { meta: { changes: Number(r.changes) } };
	}
}

export function testDb(): D1Database {
	const db = new DatabaseSync(':memory:');
	db.exec('PRAGMA foreign_keys = ON');
	for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
	return {
		prepare: (sql: string) => new Statement(db, sql),
		batch: async (statements: Statement[]) => {
			const out = [];
			for (const s of statements) out.push(await s.all());
			return out;
		}
	} as unknown as D1Database;
}

/** A key-value store with the part of the KV API the app uses. */
export function testKv(): KVNamespace {
	const m = new Map<string, string>();
	return {
		get: async (k: string) => m.get(k) ?? null,
		put: async (k: string, v: string) => void m.set(k, v),
		delete: async (k: string) => void m.delete(k),
		list: async ({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number } = {}) => ({
			keys: [...m.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit).map((name) => ({ name }))
		})
	} as unknown as KVNamespace;
}
