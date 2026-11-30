// Colour themes. Surfaces stay neutral; a theme only picks two colours:
//   p1 = primary   (money in, links, active tab, main buttons)
//   p2 = secondary (the + button, calendar shading, chart bars, "check" badges)

export interface Palette {
	id: string;
	name: string;
	p1: string;
	p2: string;
}

/** A short list of starting points. Anything else is mixed with the two pickers. */
export const PALETTES: Palette[] = [
	{ id: 'steel', name: 'Steel and electric', p1: '#3f4a5a', p2: '#3b5bff' },
	{ id: 'navy', name: 'Navy and gold', p1: '#1e3a8a', p2: '#d49a1f' },
	{ id: 'emerald', name: 'Emerald and slate', p1: '#0f8a5f', p2: '#475569' },
	{ id: 'plum', name: 'Plum and rose', p1: '#6d28d9', p2: '#e0558a' },
	{ id: 'charcoal', name: 'Charcoal and orange', p1: '#2b2d33', p2: '#ff6a2b' }
];

export type Preset = { p1: string; p2: string };

/** The owner's five presets as stored in settings, or the starting five. */
export function readPresets(json: string | null | undefined): Preset[] {
	const start = PALETTES.map((p) => ({ p1: p.p1, p2: p.p2 }));
	try {
		const v: unknown = json ? JSON.parse(json) : null;
		if (!Array.isArray(v)) return start;
		const ok = v.filter((x): x is Preset => !!x && HEX.test(x.p1) && HEX.test(x.p2)).map((x) => ({ p1: x.p1.toLowerCase(), p2: x.p2.toLowerCase() }));
		return ok.length === start.length ? ok : start;
	} catch {
		return start;
	}
}

// Owner's pick: Steel and electric.
export const DEFAULT_THEME = { p1: '#3f4a5a', p2: '#3b5bff' };

export const HEX = /^#[0-9a-f]{6}$/i;

function rgb(hex: string): [number, number, number] {
	const n = parseInt(hex.slice(1), 16);
	return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Perceived brightness 0..1. */
function luminance(hex: string): number {
	const [r, g, b] = rgb(hex);
	return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
}

function mix(hex: string, toward: [number, number, number], amount: number): string {
	const [r, g, b] = rgb(hex);
	const c = [r, g, b].map((v, i) => Math.round(v + (toward[i] - v) * amount));
	return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/**
 * CSS variables for a theme, one set for light surfaces (-l) and one for dark
 * (-d). app.css picks the set for the current mode. Each colour gets:
 *   fill  (--p1-l/-d)      the colour itself, nudged so it shows on the surface
 *   ink   (--p1-ink-l/-d)  a version readable as text on the surface
 *   on    (--on-p1-l/-d)   readable text placed ON the fill
 */
export function themeVars(p1: string, p2: string): string {
	const on = (c: string) => (luminance(c) > 0.62 ? '#15171b' : '#ffffff');
	const inkLight = (c: string) => (luminance(c) > 0.55 ? mix(c, [0, 0, 0], 0.45) : c);
	const inkDark = (c: string) => (luminance(c) < 0.6 ? mix(c, [255, 255, 255], luminance(c) < 0.3 ? 0.7 : 0.45) : c);
	const fillDark = (c: string) => (luminance(c) < 0.3 ? mix(c, [255, 255, 255], 0.3) : c);
	const out: string[] = [];
	for (const [name, c] of [
		['p1', p1],
		['p2', p2]
	] as const) {
		const dark = fillDark(c);
		out.push(
			`--${name}-l:${c}`,
			`--${name}-d:${dark}`,
			`--${name}-ink-l:${inkLight(c)}`,
			`--${name}-ink-d:${inkDark(c)}`,
			`--on-${name}-l:${on(c)}`,
			`--on-${name}-d:${on(dark)}`
		);
	}
	return out.join(';');
}

export type Mode = 'light' | 'dark' | 'system';
export const MODES: Mode[] = ['system', 'light', 'dark'];
