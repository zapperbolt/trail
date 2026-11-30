// The sorting lists on the To check page: what they show, and their two actions.
import { fail } from '@sveltejs/kit';
import { fileByName, getSetting, listCategories, setSetting, uncategorised } from './ledger';
import type { AiRunner } from './parse/extract';
import { groupUncategorised, guessCategories } from './sort';

/** How many names are shown, and sent to the model, at a time. */
const PAGE = 60;
const GUESS_KEY = 'category_guesses';
/** How many names one save request files. */
const BATCH = 10;

async function readGuessCache(db: D1Database): Promise<Record<string, number>> {
	try {
		return JSON.parse((await getSetting(db, GUESS_KEY)) ?? '{}');
	} catch {
		return {};
	}
}

/** Everything the sorting lists show. */
export async function loadSort(db: D1Database) {
	const [rows, inRows, categories, guesses] = await Promise.all([uncategorised(db, 'debit'), uncategorised(db, 'credit'), listCategories(db), readGuessCache(db)]);
	const all = groupUncategorised(rows);
	const allIn = groupUncategorised(inRows);
	const spend = categories.filter((c) => c.kind !== 'income');
	const valid = new Set(spend.map((c) => c.id));
	return {
		groups: all.slice(0, PAGE).map((g) => ({ ...g, guess: valid.has(guesses[g.key]) ? guesses[g.key] : null })),
		// Money in is sorted by hand: a person's name says nothing about why they paid.
		income: allIn.slice(0, PAGE).map((g) => ({ ...g, key: `in:${g.key}`, guess: null })),
		more: Math.max(0, all.length - PAGE) + Math.max(0, allIn.length - PAGE),
		names: all.length,
		payments: all.reduce((n, g) => n + g.count, 0),
		total: all.reduce((n, g) => n + g.total, 0),
		incomeTotal: allIn.reduce((n, g) => n + g.total, 0),
		categories: spend,
		incomeCategories: categories.filter((c) => c.kind !== 'spend')
	};
}

/** Files the names that were sent, a few per request. */
export async function saveSort(db: D1Database, f: FormData) {
		const patterns = f.getAll('pattern').map(String);
		const cats = f.getAll('category_id').map(String);
		const valid = new Set((await listCategories(db)).map((c) => c.id));
		let saved = 0;
		let short = 0;
		let i = 0;
		// A few names per request keeps well inside the database limits; the rest stay ticked on the page.
		for (; i < patterns.length && saved < BATCH; i++) {
			const pattern = patterns[i].trim().slice(0, 80);
			const cat = Number(cats[i]);
			if (!valid.has(cat)) continue;
			// A two-letter name would match half the ledger.
			if (pattern.length < 3) {
				short++;
				continue;
			}
			await fileByName(db, pattern, cat);
			saved++;
		}
		if (saved === 0) return fail(400, { error: short ? 'That name is too short to remember. Set the category on the transaction instead.' : 'Pick a category first.' });
		return { saved, left: patterns.length - i };
	}

/** Asks the model for a first guess on the spending names shown that have none yet. */
export async function guessSort(db: D1Database, ai: AiRunner | undefined) {
		if (!ai) return fail(400, { error: 'AI guesses are not available here.' });
		const [rows, categories, cache] = await Promise.all([uncategorised(db, 'debit'), listCategories(db), readGuessCache(db)]);
		const groups = groupUncategorised(rows).slice(0, PAGE);
		const spend = categories.filter((c) => c.kind !== 'income');
		const todo = groups.filter((g) => !(g.key in cache));
		const found = await guessCategories(ai, todo.map((g) => g.name), spend.map((c) => c.name));
		const idOf = new Map(spend.map((c) => [c.name, c.id]));
		// Keep guesses only for names still waiting, so the cache cannot grow.
		const next: Record<string, number> = {};
		for (const g of groups) if (g.key in cache) next[g.key] = cache[g.key];
		todo.forEach((g, i) => {
			const cat = idOf.get(found.get(i) ?? '');
			if (cat !== undefined) next[g.key] = cat;
		});
		await setSetting(db, GUESS_KEY, JSON.stringify(next));
		return { guessed: found.size, asked: todo.length };
	}
