// Talks to the Trail API. With no EXPO_PUBLIC_API_URL the app runs on sample
// data (demo.ts) and never touches the network.

import * as demoData from './demo';
import type { Prefs } from '../prefs';
import type { ActivityData, ActivityFilters, AccountsData, EmailData, ImportPreview, AddData, BudgetsData, CalendarData, HomeData, InsightsData, ReviewData, SettingsData, SubscriptionsData, TransactionData } from './types';

const BASE = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

/** True when there is no server to talk to and the app shows sample data. */
export const DEMO = BASE === '';

/** The website the app talks to, for links such as Privacy. Empty with sample data. */
export const SITE = BASE;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let token: string | null = null;
let onSignedOut: (() => void) | null = null;
let onRenewed: ((token: string) => void) | null = null;

/** The signed-in person's token, sent with every request. */
export function setToken(value: string | null): void {
  token = value;
}

/** Called when the server says the token is no longer good. */
export function setSignedOutHandler(fn: (() => void) | null): void {
  onSignedOut = fn;
}

/** Called when the server hands back a fresh token, about weekly, so a phone in use stays signed in. */
export function setRenewedHandler(fn: ((token: string) => void) | null): void {
  onRenewed = fn;
}

async function call<T>(path: string, init?: { method?: 'GET' | 'POST'; body?: unknown }): Promise<T> {
  // A file goes as a form, with the type and boundary set by fetch; anything else as JSON.
  const isForm = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/v1${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        accept: 'application/json',
        ...(init?.body === undefined || isForm ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init?.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "Can't reach Trail. Check your connection and try again.");
  }
  if (res.status === 401 && token) onSignedOut?.();
  const fresh = res.headers.get('x-trail-token');
  if (fresh && token) {
    token = fresh;
    onRenewed?.(fresh);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const said = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
    throw new ApiError(res.status, said || 'Something went wrong. Try again in a minute.');
  }
  return data as T;
}

const query = (params: Record<string, string | undefined>) => {
  const q = Object.entries(params)
    .filter((e): e is [string, string] => !!e[1])
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `?${q}` : '';
};

/** Step one of signing in: email a code. */
export async function requestCode(email: string): Promise<void> {
  if (DEMO) return;
  await call('/auth/code', { method: 'POST', body: { email } });
}

/** Step two: the code signs you in. Returns the token to keep. */
export async function verifyCode(email: string, code: string): Promise<string> {
  if (DEMO) return 'demo';
  return (await call<{ token: string }>('/auth/verify', { method: 'POST', body: { email, code } })).token;
}

export async function getHome(month?: string): Promise<HomeData> {
  if (DEMO) return demoData.home(month);
  return call<HomeData>(`/home${query({ m: month })}`);
}

/** Activity with the web's filters: month, search, money in or out, category, account, amounts, dates. */
export async function getActivity(filters: ActivityFilters = {}): Promise<ActivityData> {
  if (DEMO) return demoData.activity(filters.m, filters.q);
  return call<ActivityData>(`/transactions${query({ ...filters })}`);
}

/** The look and pay day the website's layout uses: colours, light or dark, hidden amounts. */
export async function getPrefs(): Promise<Prefs> {
  if (DEMO) throw new ApiError(0, "Sample data uses Trail's own look.");
  return call<Prefs>('/prefs');
}

/** What each screen's answer looks like. */
export interface Screens {
  add: AddData;
  calendar: CalendarData;
  insights: InsightsData;
  budgets: BudgetsData;
  accounts: AccountsData;
  subscriptions: SubscriptionsData;
  review: ReviewData;
  settings: SettingsData;
}

/** One of the other screens, with the same query its web page takes (m for a month, d for a day). */
export async function getScreen<K extends keyof Screens>(name: K, params: Record<string, string | undefined> = {}): Promise<Screens[K]> {
  if (DEMO) throw new ApiError(0, 'Sample data only covers Home and Activity. Connect the app to Trail to see this.');
  return call<Screens[K]>(`/screens/${name}${query(params)}`);
}

export async function getTransaction(id: number): Promise<TransactionData> {
  if (DEMO) throw new ApiError(0, 'Sample data only covers Home and Activity. Connect the app to Trail to see this.');
  return call<TransactionData>(`/transactions/${id}`);
}

/** A form field as the phone sends it: a list repeats the field, true is a ticked box, false/null/undefined leave it out. */
export type Fields = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

const NO_DEMO = 'Sample data cannot be changed. Connect the app to Trail first.';

/** Runs one of a web page's own form actions, with the same fields its form sends. */
export async function act<T = { ok: true }>(page: 'add' | 'budgets' | 'accounts' | 'subscriptions' | 'review' | 'settings', action: string, fields: Fields = {}): Promise<T> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  return call<T>(`/actions/${page}/${action}`, { method: 'POST', body: fields });
}

/** Runs one of a transaction page's actions: save, paidBack, addSplit or deleteSplit. */
export async function actOnTransaction(id: number, action: 'save' | 'paidBack' | 'addSplit' | 'deleteSplit', fields: Fields = {}): Promise<{ ok: true }> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  return call(`/transactions/${id}/${action}`, { method: 'POST', body: fields });
}

/** A file the website offers as a download (CSV export, backup): its name and contents. */
export async function getFile(path: '/export' | '/export/backup', params: Record<string, string | undefined> = {}): Promise<{ name: string; type: string; text: string }> {
  if (DEMO) throw new ApiError(0, 'Sample data cannot be exported.');
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/v1${path}${query(params)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError(0, "Can't reach Trail. Check your connection and try again.");
  }
  if (res.status === 401 && token) onSignedOut?.();
  if (!res.ok) {
    const said = await res
      .json()
      .then((d: { error?: string; message?: string }) => d.error ?? d.message ?? '')
      .catch(() => '');
    throw new ApiError(res.status, said || 'Could not export. Try again in a minute.');
  }
  const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'trail-export';
  return { name, type: res.headers.get('content-type') ?? 'text/plain', text: await res.text() };
}

/** The bank email behind a transaction, as text. */
export async function getEmail(id: number): Promise<EmailData> {
  if (DEMO) throw new ApiError(0, 'Sample data has no emails.');
  return call<EmailData>(`/transactions/${id}/email`);
}

/** Sends a statement PDF; Trail reads it and keeps the entries for an hour while you look. */
export async function uploadStatement(file: { uri: string; name: string; type: string } | Blob, name = 'statement.pdf'): Promise<{ id: string }> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  const form = new FormData();
  // React Native sends a { uri, name, type } as the file itself; a browser needs a real Blob.
  if (file instanceof Blob) form.append('file', file, name);
  else form.append('file', file as unknown as Blob);
  return call<{ id: string }>('/import', { method: 'POST', body: form });
}

/** What was read from an uploaded statement. */
export async function getImport(id: string): Promise<{ preview: ImportPreview }> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  return call<{ preview: ImportPreview }>(`/import${query({ id })}`);
}

/** Imports the ticked entries ("row" holds their numbers), or drops the upload. */
export async function importAct(action: 'confirm' | 'cancel', fields: { id: string; row?: number[] }): Promise<{ ok: true; done?: number }> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  return call(`/import/${action}`, { method: 'POST', body: fields });
}

/** What the phone needs to make a passkey, and the ids of the ones this person already has. */
export async function getPasskeyOptions(): Promise<{ challenge: string; rpId: string; userId: string; exclude: string[] }> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  return call('/passkeys');
}

/** Adds the passkey this phone just made. */
export async function addPhonePasskey(fields: { id: string; clientDataJSON: string; publicKey: string; alg: number; name: string }): Promise<void> {
  if (DEMO) throw new ApiError(0, NO_DEMO);
  await call('/passkeys', { method: 'POST', body: fields });
}

/** A challenge for signing in with a passkey. */
export async function getPasskeyChallenge(): Promise<{ challenge: string; rpId: string }> {
  if (DEMO) throw new ApiError(0, 'Sample data has no passkeys.');
  return call('/auth/passkey');
}

/** The phone's signed answer; returns the token to keep. */
export async function passkeySignIn(fields: { id: string; clientDataJSON: string; authenticatorData: string; signature: string }): Promise<string> {
  return (await call<{ token: string }>('/auth/passkey', { method: 'POST', body: fields })).token;
}
