// Trail's colours, worked out the way the website does it (src/lib/themes.ts and src/app.css).
// Surfaces are neutral; a person picks two colours: p1, the primary (money in, links, the active
// tab) and p2, the secondary (the + button, bars, "check" badges). Each comes as a fill, an ink
// readable as text on the page, and an "on" colour readable on top of the fill.

import { useColorScheme } from 'react-native';

import { usePrefs } from './prefs';

const lightSurfaces = {
  page: '#f5f6f8',
  card: '#ffffff',
  line: '#eceef2',
  ink: '#14161a',
  muted: '#7d838e',
  faint: '#b7bcc6',
  well: '#f2f3f6',
  tile: '#4b5060',
  bad: '#c62828',
  warn: '#a35f00',
  barOver: '#d32f2f',
  barWarn: '#e08600',
};

const darkSurfaces: typeof lightSurfaces = {
  page: '#0f1114',
  card: '#181b20',
  line: '#282c34',
  ink: '#eceef2',
  muted: '#939aa6',
  faint: '#5f6672',
  well: '#22262d',
  tile: '#b9bfca',
  bad: '#ff8a80',
  warn: '#ffb74d',
  barOver: '#ff6e66',
  barWarn: '#ffb74d',
};

type RGB = [number, number, number];

function rgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Perceived brightness, 0 to 1. */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex);
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
}

function mix(hex: string, toward: RGB, amount: number): string {
  const from = rgb(hex);
  return '#' + from.map((v, i) => Math.round(v + (toward[i] - v) * amount).toString(16).padStart(2, '0')).join('');
}

const on = (c: string) => (luminance(c) > 0.62 ? '#15171b' : '#ffffff');
const inkLight = (c: string) => (luminance(c) > 0.55 ? mix(c, [0, 0, 0], 0.45) : c);
const inkDark = (c: string) => (luminance(c) < 0.6 ? mix(c, [255, 255, 255], luminance(c) < 0.3 ? 0.7 : 0.45) : c);
const fillDark = (c: string) => (luminance(c) < 0.3 ? mix(c, [255, 255, 255], 0.3) : c);

/** The whole palette for two colours, on light or dark surfaces. */
export function buildTheme(p1: string, p2: string, dark: boolean) {
  const s = dark ? darkSurfaces : lightSurfaces;
  const f1 = dark ? fillDark(p1) : p1;
  const f2 = dark ? fillDark(p2) : p2;
  return {
    ...s,
    p1: f1,
    p1Ink: dark ? inkDark(p1) : inkLight(p1),
    onP1: on(f1),
    p2: f2,
    p2Ink: dark ? inkDark(p2) : inkLight(p2),
    onP2: on(f2),
    // As the web's .tint-1 and .tint-2: a little of the colour over the card.
    tint1: mix(s.card, rgb(f1), 0.1),
    tint2: mix(s.card, rgb(f2), 0.14),
  };
}

export type Theme = ReturnType<typeof buildTheme>;

/** Light or dark: the person's choice on the website, or the phone's when they left it to the device. */
export function useScheme(): 'light' | 'dark' {
  const prefs = usePrefs();
  const phone = useColorScheme();
  if (prefs.mode === 'light' || prefs.mode === 'dark') return prefs.mode;
  return phone === 'dark' ? 'dark' : 'light';
}

export function useTheme(): Theme {
  const prefs = usePrefs();
  const scheme = useScheme();
  return buildTheme(prefs.theme.p1, prefs.theme.p2, scheme === 'dark');
}

/** Fill for a budget bar: over is red and close is amber, whatever the theme. */
export function levelFill(t: Theme, level: string | null | undefined): string {
  return level === 'over' ? t.barOver : level === 'warn' ? t.barWarn : t.p2;
}
