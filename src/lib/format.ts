// Client-safe display helpers.

const EXP: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, IDR: 0, TWD: 0 };
const TZ = 'Asia/Singapore';

/** "S$1,234.50", "−S$12.50", or without symbol "1,234.50" (SGD only). */
export function money(minor: number | null, currency: string | null, symbol = true): string {
	if (minor === null || !currency) return '—';
	const exp = EXP[currency] ?? 2;
	const s = (Math.abs(minor) / 10 ** exp).toLocaleString('en-SG', { minimumFractionDigits: exp, maximumFractionDigits: exp });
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

/** Minor units → plain decimal string for form inputs ("12.50"). */
export function minorToInput(minor: number | null, currency: string | null): string {
	if (minor === null) return '';
	const exp = EXP[currency ?? 'SGD'] ?? 2;
	return (minor / 10 ** exp).toFixed(exp);
}

export function sgtDate(iso: string): string {
	return new Date(iso).toLocaleString('en-SG', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function sgtTime(iso: string): string {
	return new Date(iso).toLocaleTimeString('en-SG', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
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
	return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

/** ISO → value for <input type="datetime-local"> in Singapore time. */
export function toLocalInput(iso: string): string {
	return new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16);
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
	transfer: 'Transfer'
};
