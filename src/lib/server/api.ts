// Small helpers for the phone app's routes under /api/v1.
import { json } from '@sveltejs/kit';

/** An answer that is never kept by a cache: sign-in answers carry a token. */
export const answer = (body: unknown, status = 200) => json(body, { status, headers: { 'cache-control': 'no-store' } });

/** A refusal, in the one shape the app reads: `{ error }`. */
export const refuse = (status: number, error: string) => answer({ error }, status);

/** The string fields of a JSON body. Anything else (not JSON, not an object, not a string) reads as ''. */
export async function readFields<K extends string>(request: Request, ...keys: K[]): Promise<Record<K, string>> {
	const body: unknown = await request.json().catch(() => null);
	const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
	return Object.fromEntries(keys.map((k) => [k, typeof fields[k] === 'string' ? (fields[k] as string) : ''])) as Record<K, string>;
}
