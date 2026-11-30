import { ALLOWED_CURRENCIES, toMinor } from './parse/currency';
import type { Correction, Direction } from './ledger';

const DIRECTIONS: Direction[] = ['debit', 'credit', 'refund', 'transfer'];

/** Validates the edit/add form. Returns an error message or the correction. */
export function readCorrection(form: FormData): { error: string } | { value: Correction } {
	const direction = String(form.get('direction') ?? '') as Direction;
	if (!DIRECTIONS.includes(direction)) return { error: 'Choose spent, received, refund or transfer.' };

	const currency = String(form.get('currency') ?? 'SGD').toUpperCase().trim();
	if (!ALLOWED_CURRENCIES.has(currency)) return { error: 'Unknown currency.' };

	const amount_minor = toMinor(String(form.get('amount') ?? ''), currency);
	if (amount_minor === null) return { error: 'Enter a positive amount, like 12.50.' };

	// datetime-local gives "YYYY-MM-DDTHH:mm" in Singapore time.
	const when = String(form.get('occurred_at') ?? '');
	const m = when.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
	if (!m) return { error: 'Enter a date and time.' };
	const occurred_at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 8 * 3_600_000).toISOString();

	const counterparty = String(form.get('counterparty') ?? '').trim().slice(0, 120) || null;
	const catRaw = String(form.get('category_id') ?? '');
	const category_id = /^\d+$/.test(catRaw) ? Number(catRaw) : null;
	const note = String(form.get('note') ?? '').trim().slice(0, 500) || null;
	const ignored = form.get('ignored') === 'on';

	// Only forms that show the account picker send it.
	const acc = form.get('account_id');
	const account_id = acc === null ? undefined : /^\d+$/.test(String(acc)) ? Number(acc) : null;

	return { value: { direction, amount_minor, currency, counterparty, occurred_at, category_id, note, ignored, account_id } };
}
