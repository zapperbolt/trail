// Display helpers. Kept the same as src/lib/format.ts in the web app, so an
// amount or a date reads the same in both.

import { useSyncExternalStore } from 'react';

// "Hide amounts" from the website: figures show as dots, as the web blurs them.
let hidden = false;
const watchers = new Set<() => void>();

export function setAmountsHidden(v: boolean): void {
  if (v === hidden) return;
  hidden = v;
  for (const w of watchers) w();
}

/** Re-renders a screen when amounts are hidden or shown. */
export function useAmountsHidden(): boolean {
  return useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => watchers.delete(w);
    },
    () => hidden,
  );
}

const EXP: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, IDR: 0, TWD: 0 };
const TZ = 'Asia/Singapore';

/** "S$1,234.50", "−S$12.50", or without symbol "1,234.50" (SGD only). */
export function money(minor: number | null, currency: string | null, symbol = true): string {
  if (minor === null || !currency) return '—';
  if (hidden) return currency !== 'SGD' ? `${currency} •••` : symbol ? 'S$•••' : '•••';
  const exp = EXP[currency] ?? 2;
  const s = (Math.abs(minor) / 10 ** exp).toLocaleString('en-SG', {
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  });
  const sign = minor < 0 ? '−' : '';
  if (currency !== 'SGD') return `${sign}${currency} ${s}`;
  return symbol ? `${sign}S$${s}` : `${sign}${s}`;
}

/** Splits a big balance into "−S$842" and ".30" so the cents can be greyed. */
export function moneyParts(minor: number, currency = 'SGD'): { whole: string; cents: string } {
  const full = money(minor, currency);
  const dot = full.lastIndexOf('.');
  return dot === -1 ? { whole: full, cents: '' } : { whole: full.slice(0, dot), cents: full.slice(dot) };
}

export function sgtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-SG', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
}

/** "17 Nov" for an ISO instant, in Singapore time. */
export function sgtShortDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-SG', { timeZone: TZ, day: 'numeric', month: 'short' });
}

/** "YYYY-MM-DD" of an ISO instant, in Singapore time. */
export function sgtDay(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** "Today", "Yesterday" or "Mon 17 Nov" for a "YYYY-MM-DD" Singapore day. */
export function dayLabel(day: string, now = new Date()): string {
  const today = sgtDay(now.toISOString());
  const yesterday = sgtDay(new Date(now.getTime() - 86_400_000).toISOString());
  if (day === today) return 'Today';
  if (day === yesterday) return 'Yesterday';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-SG', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const DIRECTION_LABEL: Record<string, string> = {
  debit: 'Spent',
  credit: 'Received',
  refund: 'Refund',
  transfer: 'Transfer',
};
