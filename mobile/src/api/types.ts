// The shapes the app gets from the Trail API under /api/v1. Most are what the web pages
// already load on the server (the API runs those same loads), so they match the website.

export type Direction = 'debit' | 'credit' | 'refund' | 'transfer';

/** One line of the ledger: the fields a list row shows. */
export interface LedgerRow {
  id: number;
  direction: Direction | null;
  amount_minor: number | null;
  currency: string | null;
  counterparty: string | null;
  occurred_at: string;
  category_name: string | null;
  ignored: number;
  needs_review: number;
  confirmed_at: string | null;
  /** Set on a likely copy of another alert; it counts once checked. */
  possible_dup_of: number | null;
}

export interface MonthSummary {
  currency: string;
  income: number;
  otherIn: number;
  spend: number;
  refunds: number;
}

export interface HomeData {
  /** "YYYY-MM" */
  month: string;
  /** The month as this person sees it, following their pay day: "December" or "25 Nov – 24 Dec". */
  label: string;
  summary: MonthSummary[];
  held: { total: number | null; savings: number };
  categories: { id: number | null; name: string; currency: string; total: number }[];
  sources: { id: number | null; name: string; currency: string; total: number; n: number }[];
  recent: LedgerRow[];
  ages: { bank: string; days: number }[];
  prevSpend: number;
  today: { spent: number } | null;
  comingUp: { key: string; name: string; amount: number; inDays: number }[];
  pace: {
    state: 'past' | 'current' | 'future';
    forecast: number;
    budget: number | null;
    level: { level: string; pct: number } | null;
  };
  reviewCount: number;
}

/** Activity's filters, as the web's Activity page reads them from its address. */
export interface ActivityFilters {
  m?: string;
  q?: string;
  /** Money in or out only. */
  f?: 'in' | 'out';
  /** A category id, or "none" for uncategorised. */
  cat?: string;
  acc?: string;
  min?: string;
  max?: string;
  /** "YYYY-MM-DD" days. */
  from?: string;
  to?: string;
}

export interface ActivityData {
  month: string;
  label: string;
  /** "month" follows the month switcher; "range" (dates set) and "all" (a search) do not. */
  scope: 'month' | 'range' | 'all';
  flow: 'all' | 'in' | 'out';
  from: string;
  to: string;
  /** True when anything beyond month and flow is set. */
  filtered: boolean;
  rows: (LedgerRow & { currency: string | null })[];
  /** True when there were more rows than one answer carries. */
  capped: boolean;
  categories: Category[];
  accounts: { id: number; institution: string; last4: string; nickname: string | null }[];
}

export interface Category {
  id: number;
  name: string;
  kind: 'spend' | 'income' | 'both';
  money_in: 'earned' | 'other' | 'offset' | null;
}

export interface AccountChoice {
  id: number;
  label: string;
}

// ---- The other screens. Each is what its web page loads (src/routes/<page>/+page.server.ts),
// plus `reviewCount`, and `label` when there is a month. Only the fields the app shows are listed.

interface Screen {
  reviewCount: number;
}

interface MonthScreen extends Screen {
  month: string;
  label: string;
}

export interface AddData extends Screen {
  categories: Category[];
  accounts: AccountChoice[];
}

export interface CalendarData extends MonthScreen {
  /** "YYYY-MM-DD" for today, in Singapore time. */
  today: string;
  /** The day picked, or today when it is in this month. */
  day: string | null;
  /** Every day of the month, in order. */
  days: string[];
  /** Spending on each day, by "YYYY-MM-DD". */
  spend: Record<string, number>;
  dayRows: LedgerRow[];
}

export interface InsightsData extends MonthScreen {
  income: number;
  otherIn: number;
  spend: number;
  prevSpend: number;
  trend: { month: string; income: number; otherIn: number; spend: number }[];
  categories: { id: number | null; name: string; total: number; before: number }[];
  merchants: { name: string; total: number; n: number }[];
  recurringMonthly: number;
  leaks: { name: string; count: number; total: number }[];
  lines: { tone: 'up' | 'down' | 'note'; text: string }[];
}

export interface BudgetsData extends MonthScreen {
  state: 'past' | 'current' | 'future';
  remainingDays: number;
  spent: number;
  overall: number | null;
  level: { level: string; pct: number } | null;
  forecast: number;
  allocated: number;
  rows: { id: number; name: string; budget: number | null; spent: number; level: { level: string; pct: number } | null }[];
  goals: { id: number; name: string; target_minor: number; saved_minor: number; target_date: string | null; pace: { months: number; monthly: number } | null }[];
}

export interface AccountsData extends Screen {
  /** The banks an account can belong to. */
  banks: { key: string; name: string }[];
  total: number | null;
  savings: number;
  monthIn: number;
  monthOut: number;
  monthEnd: number | null;
  accounts: {
    id: number;
    label: string;
    number: string;
    nickname: string | null;
    kind: string;
    savings: boolean;
    cards: { id: number; last4: string }[];
    count: number;
    monthIn: number;
    monthOut: number;
    balance: number | null;
    balanceAt: string | null;
  }[];
}

export interface SubscriptionsData extends Screen {
  monthly: number;
  yearly: number;
  next30: number;
  hikes: number;
  items: {
    key: string;
    name: string;
    cadence: 'weekly' | 'monthly' | 'yearly';
    amount: number;
    monthly: number;
    count: number;
    next: string;
    inDays: number;
    manualId?: number | null;
    hike?: { pct: number; from: number; to: number } | null;
  }[];
  hidden: { key: string; name: string }[];
}

export interface SortGroup {
  key: string;
  name: string;
  /** The name to remember a category for. */
  pattern: string;
  count: number;
  total: number;
  /** A category guessed earlier, by id, or null. */
  guess: number | null;
}

export interface ReviewData extends Screen {
  rows: (LedgerRow & { review_reasons: string | null; source: 'email' | 'manual' })[];
  matches: { kind: 'transfer' | 'refund' | 'double'; a: LedgerRow; b: LedgerRow }[];
  sort: {
    groups: SortGroup[];
    income: SortGroup[];
    more: number;
    /** What a spending name can be filed under, and what money in can. */
    categories: Category[];
    incomeCategories: Category[];
  };
}

export interface SettingsData extends Screen {
  me: { id: number; email: string; admin: boolean };
  inbox: string | null;
  digest: boolean;
  lastEmailAt: string | null;
  emailCount: number;
  stored: { transactions: number; emails_kept: number; emails_deleted: number };
  categories: Category[];
  mode: 'light' | 'dark' | 'system';
  hideAmounts: boolean;
  payRule: { kind: 'day' | 'first' | 'last'; day: number; shift: 'none' | 'before' | 'after' };
  builtinBanks: { name: string; gmail: string[] | string }[];
  /** Only the host sees who else is here. */
  people: { users: { email: string; admin: boolean; since: string }[]; invites: { email: string }[]; places: number } | null;
  digestStatus: { at: string; ok: boolean; what: string } | null;
  /** The five colour pairs to pick from. */
  presets: { p1: string; p2: string }[];
  lastBackup: { at: string; where: string } | null;
  rules: { id: number; pattern: string; action: 'category' | 'ignore' | 'mark_transfer'; category: string | null }[];
  /** Banks added on the website, on top of the built-in ones. */
  banks: { name: string; domain: string }[];
  /** Gmail's forwarding confirmation, when one has arrived. */
  verification: { subject: string; at: string; link: string | null } | null;
  passkeys: { id: string; name: string; created_at: string }[];
}

export interface TransactionData extends Screen {
  row: LedgerRow & {
    note: string | null;
    account_label: string | null;
    excerpt: string | null;
    source: 'email' | 'manual';
    category_id: number | null;
    /** The account the payment belongs to: a card's own account, as the web form picks it. */
    root_account_id: number | null;
    refund_of_id: number | null;
  };
  categories: Category[];
  accounts: AccountChoice[];
  /** Earlier spends a payment in can be tied to, as paying one of them back. */
  spends: { id: number; counterparty: string | null; amount_minor: number; currency: string; occurred_at: string }[];
  splits: { id: number; category_name: string | null; amount_minor: number }[];
  refundOf: LedgerRow | null;
  email: { kept: boolean; purgeAfter: string | null } | null;
}

/** A bank email as Trail stored it: its headers and its words (never its formatting). */
export interface EmailData {
  id: number;
  subject: string | null;
  from: string | null;
  date: string;
  purgeAfter: string | null;
  text: string;
}

/** One entry read from an uploaded statement, and whether Trail already has it. */
export interface StatementRow {
  i: number;
  date: string;
  counterparty: string | null;
  type: string;
  direction: 'debit' | 'credit' | 'transfer';
  flow: 'in' | 'out';
  amount_minor: number;
  status: 'new' | 'matched' | 'imported';
  matchId: number | null;
}

export interface ImportPreview {
  id: string;
  accounts: { number: string; name: string; rows: number; out: number; in: number; checked: boolean }[];
  warnings: string[];
  rows: StatementRow[];
}
