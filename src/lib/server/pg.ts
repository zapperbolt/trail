// A D1-shaped database over Postgres. Callers keep using prepare/bind/first/all/run/batch;
// the SQL placeholders are translated and values are coerced back to what SQLite returned.

export interface PgField {
	name: string;
	dataTypeID: number;
}

export interface PgResult {
	rows: Record<string, unknown>[];
	fields: PgField[];
	rowCount: number | null;
}

/** Runs the statements in one transaction. A non-null userId is set as `app.user_id` first. */
export type Exec = (statements: { text: string; params: unknown[] }[], userId: number | null) => Promise<PgResult[]>;

/**
 * `?NNN` becomes `$NNN`; a bare `?` becomes one more than the highest number so far.
 * Quoted literals and `--` / `/* *\/` comments are copied as they are.
 */
export function translatePlaceholders(sql: string): string {
	let out = '';
	let inQuote = false;
	let max = 0;
	for (let i = 0; i < sql.length; i++) {
		const c = sql[i];
		if (!inQuote && (sql.startsWith('--', i) || sql.startsWith('/*', i))) {
			const close = c === '-' ? '\n' : '*/';
			const end = sql.indexOf(close, i + 2);
			const stop = end === -1 ? sql.length : end + (c === '-' ? 0 : 2);
			out += sql.slice(i, stop);
			i = stop - 1;
		} else if (c === "'") {
			// An escaped quote ('') toggles twice, which leaves the state unchanged.
			inQuote = !inQuote;
			out += c;
		} else if (c === '?' && !inQuote) {
			let digits = '';
			while (/\d/.test(sql[i + 1] ?? '')) digits += sql[++i];
			const n = digits ? Number(digits) : max + 1;
			max = Math.max(max, n);
			out += `$${n}`;
		} else out += c;
	}
	return out;
}

const INT8 = 20;
const NUMERIC = 1700;
const BOOL = 16;

export function coerceRow(row: Record<string, unknown>, fields: PgField[]): Record<string, unknown> {
	const out = { ...row };
	for (const { name, dataTypeID } of fields) {
		const v = out[name];
		if (v === null || v === undefined) continue;
		if (dataTypeID === INT8 || dataTypeID === NUMERIC) out[name] = Number(v);
		else if (dataTypeID === BOOL) out[name] = v ? 1 : 0;
	}
	return out;
}

function allOf<T>(r: PgResult) {
	return { results: r.rows.map((row) => coerceRow(row, r.fields) as T) };
}

function firstOf<T>(r: PgResult, column?: string): T | null {
	if (!r.rows.length) return null;
	const row = coerceRow(r.rows[0], r.fields);
	return (column ? row[column] : row) as T;
}

class Statement {
	constructor(
		private exec: Exec,
		private userId: number | null,
		private text: string,
		private params: unknown[] = []
	) {}
	bind(...args: unknown[]) {
		return new Statement(this.exec, this.userId, this.text, args.map((a) => (a === undefined ? null : a)));
	}
	toQuery() {
		return { text: translatePlaceholders(this.text), params: this.params };
	}
	private async execute(): Promise<PgResult> {
		return (await this.exec([this.toQuery()], this.userId))[0];
	}
	async first<T>(column?: string): Promise<T | null> {
		return firstOf<T>(await this.execute(), column);
	}
	async all<T>(): Promise<{ results: T[] }> {
		return allOf<T>(await this.execute());
	}
	async run() {
		return { meta: { changes: (await this.execute()).rowCount ?? 0 } };
	}
}

export function pgDb(exec: Exec, userId: number | null): D1Database {
	return {
		prepare: (sql: string) => new Statement(exec, userId, sql),
		batch: async (statements: Statement[]) => (await exec(statements.map((s) => s.toQuery()), userId)).map((r) => allOf(r))
	} as unknown as D1Database;
}
