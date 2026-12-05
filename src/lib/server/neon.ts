import { neon } from '@neondatabase/serverless';
import type { Exec, PgResult } from './pg';

/** An executor over Neon's HTTP driver. Every call is one transaction. */
export function neonExec(url: string): Exec {
	const sql = neon(url, { fullResults: true });
	return async (statements, userId) => {
		const queries = statements.map((s) => sql.query(s.text, s.params));
		if (userId !== null) queries.unshift(sql.query("SELECT set_config('app.user_id', $1, true)", [String(userId)]));
		const results = (await sql.transaction(queries)) as unknown as PgResult[];
		return userId !== null ? results.slice(1) : results;
	};
}
