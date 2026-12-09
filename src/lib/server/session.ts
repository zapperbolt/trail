import { hmacHex, timingSafeEqual } from './crypto';
import { clearLimit, countLimit, hitLimit } from './limits';

// Passcode + signed cookie. SESSION_SECRET is used for nothing else.
export const SESSION_COOKIE = 'trail_session';
const LOCK_MAX_FAILS = 5;
const LOCK_WINDOW_S = 15 * 60;

// A year, renewed as the app is used, so a phone stays signed in.
export const SESSION_DAYS = 365;

/**
 * A signed token saying who is signed in, until when, and in which sign-in round
 * (users.session_epoch). Round 0 keeps the form tokens had before rounds, so
 * nobody was signed out when rounds arrived.
 */
export async function createSession(secret: string, userId: number, nowMs = Date.now(), epoch = 0): Promise<string> {
	const exp = Math.floor(nowMs / 1000) + SESSION_DAYS * 86_400;
	const body = epoch > 0 ? `${exp}.${userId}.${epoch}` : `${exp}.${userId}`;
	return `${body}.${await hmacHex(secret, `session.${body}`)}`;
}

/** Who a token belongs to, or null when it is missing, expired or not ours. */
export async function verifySession(secret: string, token: string | undefined, nowMs = Date.now()): Promise<{ userId: number; exp: number; epoch: number } | null> {
	if (!secret || !token) return null;
	const parts = token.split('.');
	if (parts.length !== 3 && parts.length !== 4) return null;
	const sig = parts.pop()!;
	if (!sig || !parts.every((p) => /^\d+$/.test(p))) return null;
	const [expStr, idStr, epochStr = '0'] = parts;
	// Round 0 is never written out: its tokens have no round part.
	if (parts.length === 3 && Number(epochStr) === 0) return null;
	if (Number(expStr) * 1000 < nowMs) return null;
	if (!timingSafeEqual(await hmacHex(secret, `session.${parts.join('.')}`), sig)) return null;
	return { userId: Number(idStr), exp: Number(expStr), epoch: Number(epochStr) };
}

interface CookieJar {
	set(name: string, value: string, opts: { path: string; httpOnly: boolean; secure: boolean; sameSite: 'strict'; maxAge: number }): void;
}

/** Signs a person in on this browser. */
export async function startSession(cookies: CookieJar, secret: string, userId: number, epoch = 0): Promise<void> {
	cookies.set(SESSION_COOKIE, await createSession(secret, userId, Date.now(), epoch), { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: SESSION_DAYS * 86_400 });
}

/** The network an address belongs to: the address itself for IPv4, the /64 for IPv6, which one customer usually gets whole. */
function network(ip: string): string {
	const a = ip.trim().toLowerCase().replace(/%.*$/, '');
	// IPv4, also when written as IPv6 ("::ffff:203.0.113.9").
	if (!a.includes(':') || a.includes('.')) return a.slice(a.lastIndexOf(':') + 1);
	const [head, tail = ''] = a.split('::');
	const h = head ? head.split(':') : [];
	const t = tail ? tail.split(':') : [];
	const groups = a.includes('::') ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
	return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/**
 * Where a request comes from, as the sign-in limits count it. A keyed hash: the counters sit
 * in a table with no row-level security, so no address is kept there. Pass this, not the
 * raw address, to the functions below.
 */
export async function placeOf(secret: string, ip: string): Promise<string> {
	return hmacHex(secret, `place.${network(ip)}`);
}

/** Five wrong tries from one place lock it out for 15 minutes. `ip` is from `placeOf`; `db` is the directory. */
export async function isLockedOut(db: D1Database, ip: string, now = new Date()): Promise<boolean> {
	return (await countLimit(db, `lock:${ip}`, now)) >= LOCK_MAX_FAILS;
}

export async function recordFailure(db: D1Database, ip: string, now = new Date()): Promise<void> {
	await hitLimit(db, `lock:${ip}`, LOCK_WINDOW_S, now);
}

export async function clearFailures(db: D1Database, ip: string): Promise<void> {
	await clearLimit(db, `lock:${ip}`);
}

// Asking for a code costs an email and a row, so one place gets ten asks a quarter hour.
const ASK_MAX = 10;

/** Counts one request for a sign-in code from an address. False once there have been too many. `db` is the directory. */
export async function codeAskAllowed(db: D1Database, ip: string, now = new Date()): Promise<boolean> {
	return (await hitLimit(db, `asks:${ip}`, LOCK_WINDOW_S, now)) <= ASK_MAX;
}

// The passcode signs in as the host, so it also has a lock that does not care
// where the tries come from: someone with many addresses gets five tries too.
const PASSCODE_KEY = 'passcode';
const PASSCODE_MIN_LENGTH = 12;

/** Counts a passcode try before it is checked, so tries sent together cannot all get through. False once there have been too many. */
export async function passcodeTry(db: D1Database, now = new Date()): Promise<boolean> {
	return (await hitLimit(db, PASSCODE_KEY, LOCK_WINDOW_S, now)) <= LOCK_MAX_FAILS;
}

export async function clearPasscodeTries(db: D1Database): Promise<void> {
	await clearLimit(db, PASSCODE_KEY);
}

/** A passcode shorter than this can be guessed within the lock's allowance, so it is not accepted at all. */
export function passcodeUsable(expected: string | undefined): boolean {
	return (expected ?? '').length >= PASSCODE_MIN_LENGTH;
}

export function passcodeMatches(expected: string, given: string): boolean {
	return !!expected && timingSafeEqual(expected, given);
}
