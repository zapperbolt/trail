// Sample data, shown when the app is not pointed at a server. Every figure
// here is made up.

import type { ActivityData, HomeData, LedgerRow } from './types';

const HOUR = 3_600_000;

const SAMPLE: [hoursAgo: number, direction: LedgerRow['direction'], cents: number, name: string, category: string | null][] = [
  [2, 'debit', 680, 'Ya Kun Kaya Toast', 'Food & drink'],
  [5, 'debit', 214, 'BUS/MRT', 'Transport'],
  [26, 'debit', 4235, 'FairPrice', 'Groceries'],
  [30, 'debit', 1890, 'Grab', 'Transport'],
  [49, 'credit', 420000, 'ACME PTE LTD', 'Salary'],
  [52, 'debit', 1598, 'Netflix', 'Entertainment'],
  [75, 'debit', 2350, 'Din Tai Fung', 'Food & drink'],
  [98, 'refund', 1290, 'Shopee', 'Refunds'],
  [120, 'debit', 8840, 'SP Services', 'Bills & utilities'],
  [146, 'debit', 5990, 'Uniqlo', 'Shopping'],
  [170, 'credit', 5000, 'PayNow from a friend', null],
  [200, 'debit', 3120, 'Guardian', 'Health'],
];

function monthNow(): string {
  return new Date(Date.now() + 8 * HOUR).toISOString().slice(0, 7);
}

function label(month: string): string {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', month: 'long', year: 'numeric' });
}

function rows(month: string): LedgerRow[] {
  // The same sample in every month: other months sit the same distance from that month's end.
  const current = month === monthNow();
  const [y, m] = month.split('-').map(Number);
  const anchor = current ? Date.now() : Date.UTC(y, m, 0, 12);
  return SAMPLE.map(([hoursAgo, direction, cents, name, category], i) => ({
    id: i + 1,
    direction,
    amount_minor: cents,
    currency: 'SGD',
    counterparty: name,
    occurred_at: new Date(anchor - hoursAgo * HOUR).toISOString(),
    category_name: category,
    ignored: 0,
    needs_review: name === 'Guardian' ? 1 : 0,
    confirmed_at: null,
    possible_dup_of: null,
  }));
}

export function home(month = monthNow()): HomeData {
  const all = rows(month);
  const current = month === monthNow();
  const spendRows = all.filter((r) => r.direction === 'debit');
  const spend = spendRows.reduce((s, r) => s + (r.amount_minor ?? 0), 0);
  const byCategory = new Map<string, number>();
  for (const r of spendRows) byCategory.set(r.category_name ?? 'Uncategorised', (byCategory.get(r.category_name ?? 'Uncategorised') ?? 0) + (r.amount_minor ?? 0));
  const budget = 120000;
  return {
    month,
    label: label(month),
    summary: [{ currency: 'SGD', income: 420000, otherIn: 5000, spend, refunds: 1290 }],
    held: { total: 1284530, savings: 800000 },
    categories: [...byCategory].map(([name, total], i) => ({ id: i + 1, name, currency: 'SGD', total })).sort((a, b) => b.total - a.total),
    sources: [
      { id: 1, name: 'Salary', currency: 'SGD', total: 420000, n: 1 },
      { id: null, name: 'Uncategorised', currency: 'SGD', total: 5000, n: 1 },
    ],
    recent: all.slice(0, 8),
    ages: [],
    prevSpend: Math.round(spend * 1.12),
    today: current ? { spent: 894 } : null,
    comingUp: current
      ? [
          { key: 'netflix', name: 'Netflix', amount: 1598, inDays: 3 },
          { key: 'spotify', name: 'Spotify', amount: 1198, inDays: 6 },
        ]
      : [],
    pace: {
      state: current ? 'current' : month < monthNow() ? 'past' : 'future',
      forecast: Math.round(spend * 2.4),
      budget,
      level: { level: 'ok', pct: Math.round((spend / budget) * 100) },
    },
    reviewCount: 1,
  };
}

export function activity(month = monthNow(), q = ''): ActivityData {
  const needle = q.trim().toLowerCase();
  const all = rows(month);
  return {
    month,
    label: label(month),
    rows: needle ? all.filter((r) => (r.counterparty ?? '').toLowerCase().includes(needle)) : all,
    capped: false,
    scope: needle ? 'all' : 'month',
    flow: 'all',
    from: '',
    to: '',
    filtered: !!needle,
    categories: [],
    accounts: [],
  };
}
