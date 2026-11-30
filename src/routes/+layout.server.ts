import { DEFAULT_THEME, HEX, MODES, type Mode } from '$lib/themes';
import { reviewCount } from '$lib/server/ledger';
import { DEFAULT_RULE } from '$lib/payday';
import { payRule } from '$lib/server/period';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, platform }) => {
	const base = { reviewCount: 0, theme: DEFAULT_THEME, mode: 'system' as Mode, hideAmounts: false, payRule: DEFAULT_RULE };
	if (!locals.authed || !platform) return { authed: false, ...base };
	const db = platform.env.DB;
	const [count, prefs] = await Promise.all([
		reviewCount(db),
		db
			.prepare(`SELECT key, value FROM settings WHERE key IN ('theme', 'mode', 'hide_amounts')`)
			.all<{ key: string; value: string }>()
			.then((r) => new Map(r.results.map((x) => [x.key, x.value])))
			.catch(() => new Map<string, string>())
	]);
	let theme = DEFAULT_THEME;
	try {
		const t = prefs.has('theme') ? JSON.parse(prefs.get('theme')!) : null;
		if (t && HEX.test(t.p1) && HEX.test(t.p2)) theme = { p1: t.p1, p2: t.p2 };
	} catch {
		/* keep default */
	}
	const m = prefs.get('mode') as Mode | undefined;
	return {
		authed: true,
		reviewCount: count,
		theme,
		mode: m && MODES.includes(m) ? m : ('system' as Mode),
		hideAmounts: prefs.get('hide_amounts') === '1',
		// When this person's month starts, for month names on the page.
		payRule: payRule()
	};
};
