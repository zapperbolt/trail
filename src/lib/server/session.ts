import { hmacHex, timingSafeEqual } from './crypto';

// Passcode + signed cookie. SESSION_SECRET is used for nothing else.
export const SESSION_COOKIE = 'trail_session';
const LOCK_MAX_FAILS = 5;
const LOCK_WINDOW_S = 15 * 60;

// A year, renewed as the app is used, so a phone stays signed in.
export const SESSION_DAYS = 365;

/** A signed token saying who is signed in and until when. */
export async function createSession(secret: string, userId: number, nowMs = Date.now()): Promise<string> {
	const exp = Math.floor(nowMs / 1000) + SESSION_DAYS * 86_400;
	return `${exp}.${userId}.${await hmacHex(secret, `session.${exp}.${userId}`)}`;
}

/** Who a token belongs to, or null when it is missing, expired or not ours. */
export async function verifySession(secret: string, token: string | undefined, nowMs = Date.now()): Promise<{ userId: number; exp: number } | null> {
	if (!secret || !token) return null;
	const [expStr, idStr, sig] = token.split('.');
	if (!/^\d+$/.test(expStr ?? '') || !/^\d+$/.test(idStr ?? '') || !sig) return null;
	if (Number(expStr) * 1000 < nowMs) return null;
	if (!timingSafeEqual(await hmacHex(secret, `session.${expStr}.${idStr}`), sig)) return null;
	return { userId: Number(idStr), exp: Number(expStr) };
}

interface CookieJar {
	set(name: string, value: string, opts: { path: string; httpOnly: boolean; secure: boolean; sameSite: 'strict'; maxAge: number }): void;
}

/** Signs a person in on this browser. */
export async function startSession(cookies: CookieJar, secret: string, userId: number): Promise<void> {
	cookies.set(SESSION_COOKIE, await createSession(secret, userId), { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: SESSION_DAYS * 86_400 });
}

/** KV-backed lockout, same idea as the reference adminAuth.ts:98-156. */
export async function isLockedOut(kv: KVNamespace, ip: string): Promise<boolean> {
	const n = Number((await kv.get(`lock:${ip}`)) ?? '0');
	return n >= LOCK_MAX_FAILS;
}

export async function recordFailure(kv: KVNamespace, ip: string): Promise<void> {
	const n = Number((await kv.get(`lock:${ip}`)) ?? '0') + 1;
	await kv.put(`lock:${ip}`, String(n), { expirationTtl: LOCK_WINDOW_S });
}

export async function clearFailures(kv: KVNamespace, ip: string): Promise<void> {
	await kv.delete(`lock:${ip}`);
}

export function passcodeMatches(expected: string, given: string): boolean {
	return !!expected && timingSafeEqual(expected, given);
}
