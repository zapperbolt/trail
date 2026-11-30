// "Sort uncategorised": groups uncategorised spending by who was paid, so one
// choice files every payment to that name, and asks the AI model for a first
// guess from the name alone. A guess is only ever a pre-filled choice; nothing
// is filed until the owner saves it.
import { merchantKey } from './insights';
import { EXTRACT_MODEL, type AiRunner } from './parse/extract';

export interface LooseRow {
	counterparty: string | null;
	amount_minor: number;
}

export interface Group {
	key: string;
	/** The name as the bank most often writes it. */
	name: string;
	/** Text that every name in the group contains: what the rule will match. */
	pattern: string;
	count: number;
	total: number;
}

/** Longest shared start of the names, cut back to a whole word. */
function sharedStart(names: string[]): string {
	let prefix = names[0];
	for (const n of names) {
		let i = 0;
		while (i < prefix.length && i < n.length && prefix[i].toLowerCase() === n[i].toLowerCase()) i++;
		prefix = prefix.slice(0, i);
	}
	if (names.some((n) => n.length > prefix.length) && !/\s$/.test(prefix)) {
		// Stopped mid-word ("BUS/MRT 94"): keep only the whole words before it.
		const cut = prefix.search(/\s\S*$/);
		prefix = cut > 0 ? prefix.slice(0, cut) : prefix;
	}
	return prefix.trim();
}

/** One entry per name, biggest spend first. Names that differ only by a reference code share one. */
export function groupUncategorised(rows: LooseRow[]): Group[] {
	const groups = new Map<string, { names: Map<string, number>; count: number; total: number }>();
	for (const r of rows) {
		const raw = r.counterparty?.trim();
		if (!raw) continue;
		const key = merchantKey(raw) || raw.toLowerCase();
		const g = groups.get(key) ?? { names: new Map(), count: 0, total: 0 };
		g.names.set(raw, (g.names.get(raw) ?? 0) + 1);
		g.count++;
		g.total += r.amount_minor;
		groups.set(key, g);
	}
	return [...groups]
		.map(([key, g]) => {
			const names = [...g.names.keys()];
			const name = [...g.names].sort((a, b) => b[1] - a[1])[0][0];
			const shared = sharedStart(names);
			// A very short shared start would match unrelated names; use the full name then.
			return { key, name, pattern: shared.length >= 4 ? shared : name, count: g.count, total: g.total };
		})
		.sort((a, b) => b.total - a.total);
}

const SCHEMA = {
	type: 'object',
	properties: {
		guesses: {
			type: 'array',
			items: {
				type: 'object',
				properties: { i: { type: 'integer' }, category: { type: ['string', 'null'] } },
				required: ['i', 'category']
			}
		}
	},
	required: ['guesses']
};

/**
 * Asks the model which category each name most likely belongs to. Returns a
 * map from the name's position to a category name from `categories`. Anything
 * the model is unsure of, or that is not in the list, is left out.
 */
export async function guessCategories(ai: AiRunner, names: string[], categories: string[], timeoutMs = 25_000): Promise<Map<number, string>> {
	const out = new Map<number, string>();
	if (names.length === 0 || categories.length === 0) return out;
	const prompt = `These are names from a Singapore bank statement: shops, food stalls, services and people the account owner paid.
For each one, pick the single most likely spending category from this list, copied exactly:
${categories.map((c) => `- ${c}`).join('\n')}

Rules:
- Go by the words in the name. "F&B", "drink", "rice", "kopi", "pau", "tea", "food" and stall names are usually food and drink. "Mart", "minimart" and "trading" selling provisions are usually groceries.
- If the name is a person's name, or it gives no real clue, answer null. Do not guess.
- Use an "Other" category only when you can tell what the business is and nothing else fits. If you cannot tell what it is, answer null.
- Answer for every number.

Names:
${names.map((n, i) => `${i}: ${n.slice(0, 80)}`).join('\n')}`;
	const call = ai.run(EXTRACT_MODEL, {
		messages: [{ role: 'user', content: prompt }],
		response_format: { type: 'json_schema', json_schema: SCHEMA },
		max_tokens: 40 * names.length + 100,
		temperature: 0
	});
	const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
	try {
		for (const [i, category] of readGuesses(await Promise.race([call, timeout]), categories)) {
			if (i < names.length) out.set(i, category);
		}
	} catch {
		/* no guesses */
	}
	return out;
}

/** Pulls valid guesses out of whatever shape the model answered in. */
export function readGuesses(value: unknown, categories: string[]): [number, string][] {
	let obj: unknown = value;
	if (obj && typeof obj === 'object' && 'response' in obj) obj = (obj as { response: unknown }).response;
	if (typeof obj === 'string') {
		try {
			obj = JSON.parse(obj.match(/\{[\s\S]*\}/)?.[0] ?? '');
		} catch {
			return [];
		}
	}
	const list = (obj as { guesses?: unknown })?.guesses;
	if (!Array.isArray(list)) return [];
	const byLower = new Map(categories.map((c) => [c.toLowerCase(), c]));
	const out: [number, string][] = [];
	for (const g of list) {
		const i = (g as { i?: unknown })?.i;
		const c = (g as { category?: unknown })?.category;
		const match = typeof c === 'string' ? byLower.get(c.trim().toLowerCase()) : undefined;
		if (Number.isInteger(i) && (i as number) >= 0 && match) out.push([i as number, match]);
	}
	return out;
}
