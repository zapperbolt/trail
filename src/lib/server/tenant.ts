// Who has an account, and which part of the database and storage are theirs. Every page,
// email and nightly job goes through `tenantEnv`, so code written for one
// person keeps working and can only ever reach that person's data.
// Relative imports only: worker/index.ts bundles this file.
import { hmacHex, timingSafeEqual } from './crypto';
import { clearLimit, countLimit, hitLimit } from './limits';

export interface User {
	id: number;
	email: string;
	inbox: string;
	is_admin: number;
	created_at: string;
	/** Where this person's keys sit in the key-value store: '' for the first account, null for `u<id>:`. */
	raw_prefix: string | null;
	/** Which sign-in round this person is on: a session cookie from an earlier round no longer works. */
	session_epoch: number;
}

/** The parts of the Worker's environment this file needs. `DB` is the directory. */
export interface BaseEnv {
	DB: D1Database;
	/** One person's view of the shared database. */
	DB_FOR: (userId: number) => D1Database;
	/** How many accounts and invites there can be at once. Defaults to 100. */
	MAX_USERS?: string;
	RAW: KVNamespace;
	INBOX_ADDRESS?: string;
	OWNER_EMAIL?: string;
	[binding: string]: unknown;
}

const COLS = 'id, email, inbox, is_admin, created_at, raw_prefix, session_epoch';
export const cleanEmail = (s: string) => s.trim().toLowerCase();
const EMAIL = /^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const validEmail = (s: string) => s.length <= 120 && EMAIL.test(s);

export const userById = (db: D1Database, id: number) => db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).bind(id).first<User>();
export const userByEmail = (db: D1Database, email: string) => db.prepare(`SELECT ${COLS} FROM users WHERE email = ?`).bind(cleanEmail(email)).first<User>();
export const userByInbox = (db: D1Database, inbox: string) => db.prepare(`SELECT ${COLS} FROM users WHERE inbox = ?`).bind(cleanEmail(inbox)).first<User>();
export const listUsers = async (db: D1Database) => (await db.prepare(`SELECT ${COLS} FROM users ORDER BY id`).all<User>()).results;

/**
 * The person who set Trail up becomes the first account, on the address and
 * storage keys they already use. Does nothing once anyone exists.
 */
export async function ensureOwner(env: BaseEnv): Promise<void> {
	const email = cleanEmail(env.OWNER_EMAIL ?? '');
	const inbox = cleanEmail(env.INBOX_ADDRESS ?? '');
	if (!email || !inbox) return;
	const owner = await env.DB.prepare(
		`INSERT INTO users (email, inbox, is_admin, raw_prefix) SELECT ?1, ?2, 1, '' WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING id`
	)
		.bind(email, inbox)
		.first<{ id: number }>();
	if (owner) await ensureSeeded(env, owner.id);
}

/**
 * Gives a person their starting categories and settings unless they have them.
 * Safe to repeat, so an account whose first seeding failed is mended at its next sign-in.
 * seed_user() writes every category in one transaction, and "Other" can never be
 * removed, so an account with any category has been seeded. (Not the
 * `paid_back_category` setting: delete-all clears it.)
 */
export const ensureSeeded = (env: BaseEnv, userId: number) =>
	env.DB_FOR(userId).prepare(`SELECT seed_user() WHERE NOT EXISTS (SELECT 1 FROM categories)`).run();

/** How many accounts and invites there can be at once: MAX_USERS if it is a whole number above 0, else 100. */
export const maxUsers = (env: { MAX_USERS?: string }) => {
	const n = Number(env.MAX_USERS?.trim() || NaN);
	return Number.isSafeInteger(n) && n > 0 ? n : 100;
};

/** A view of the key-value store that can only see keys under one prefix. */
function prefixedKv(kv: KVNamespace, prefix: string): KVNamespace {
	return {
		get: (key: string, ...rest: unknown[]) => (kv.get as (...a: unknown[]) => unknown)(prefix + key, ...rest),
		put: (key: string, value: unknown, options?: unknown) => (kv.put as (...a: unknown[]) => unknown)(prefix + key, value, options),
		delete: (key: string) => kv.delete(prefix + key),
		list: async (options: { prefix?: string; limit?: number; cursor?: string } = {}) => {
			const page = await kv.list({ ...options, prefix: prefix + (options.prefix ?? '') });
			return { ...page, keys: page.keys.map((k) => ({ ...k, name: k.name.slice(prefix.length) })) };
		}
	} as unknown as KVNamespace;
}

/** One person's folder in the backups bucket, as `prefixedKv` is for the key-value store. Only what maintenance.ts uses. */
function prefixedR2(bucket: R2Bucket, prefix: string): R2Bucket {
	return {
		put: (key: string, ...rest: unknown[]) => (bucket.put as (...a: unknown[]) => unknown)(prefix + key, ...rest),
		get: (key: string, ...rest: unknown[]) => (bucket.get as (...a: unknown[]) => unknown)(prefix + key, ...rest),
		delete: (keys: string | string[]) => bucket.delete(Array.isArray(keys) ? keys.map((k) => prefix + k) : prefix + keys),
		list: async (options: R2ListOptions = {}) => {
			const page = await bucket.list({ ...options, prefix: prefix + (options.prefix ?? '') });
			return { ...page, objects: page.objects.map((o) => ({ ...o, key: o.key.slice(prefix.length) })) };
		}
	} as unknown as R2Bucket;
}

/**
 * The environment as one person sees it: their database as `DB`, their corner
 * of the key-value store as `RAW` (and of the backups bucket as `BACKUPS`), their forwarding address and their email.
 * The directory stays reachable as `CONTROL` for sign-in and invites.
 */
export function tenantEnv<E extends BaseEnv>(env: E, user: User): E & { CONTROL: D1Database; CONTROL_KV: KVNamespace } {
	// Object.create: every other binding is read through from the real environment.
	return Object.assign(Object.create(env), {
		DB: env.DB_FOR(user.id),
		// The first account keeps the keys it already had.
		RAW: user.raw_prefix === '' ? env.RAW : prefixedKv(env.RAW, user.raw_prefix ?? `u${user.id}:`),
		// The first account keeps "backup/"; everyone else gets "u<id>/backup/".
		BACKUPS: env.BACKUPS && user.raw_prefix !== '' ? prefixedR2(env.BACKUPS as R2Bucket, `u${user.id}/`) : env.BACKUPS,
		CONTROL: env.DB,
		CONTROL_KV: env.RAW,
		INBOX_ADDRESS: user.inbox,
		OWNER_EMAIL: user.email
	});
}

/** Back from one person's view to the directory, for invites and the list of people. */
export function controlEnv(env: { CONTROL: D1Database; CONTROL_KV: KVNamespace }): BaseEnv {
	// Not a spread: the database bindings sit further up the prototype chain.
	return Object.assign(Object.create(env), { DB: env.CONTROL, RAW: env.CONTROL_KV });
}

// ---- Invites ----

export const listInvites = async (db: D1Database) => (await db.prepare('SELECT email, created_at FROM invites ORDER BY created_at').all<{ email: string; created_at: string }>()).results;

/** Lets an address sign up. Says why not when it cannot. */
export async function invite(env: BaseEnv, raw: string): Promise<string | null> {
	const email = cleanEmail(raw);
	if (!validEmail(email)) return 'Enter an email address.';
	if (await userByEmail(env.DB, email)) return 'That person already has an account.';
	const [users, invites] = await Promise.all([listUsers(env.DB), listInvites(env.DB)]);
	if (users.length + invites.length >= maxUsers(env)) return 'Every place is taken.';
	await env.DB.prepare('INSERT INTO invites (email) VALUES (?) ON CONFLICT DO NOTHING').bind(email).run();
	return null;
}

export const uninvite = (db: D1Database, email: string) => db.prepare('DELETE FROM invites WHERE email = ?').bind(cleanEmail(email)).run();

/** Makes the account for an invited address: a private forwarding address and the starting categories. */
async function createUser(env: BaseEnv, email: string): Promise<User | null> {
	const domain = (env.INBOX_ADDRESS ?? '').split('@')[1];
	if (!domain) return null;
	const tag = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
	const user = await env.DB.prepare(`INSERT INTO users (email, inbox) VALUES (?, ?) RETURNING ${COLS}`)
		.bind(email, `alerts-${tag}@${domain}`)
		.first<User>();
	// The invite goes before seeding: if seeding fails, signing in again finds the account and mends it.
	await env.DB.prepare('DELETE FROM invites WHERE email = ?').bind(email).run();
	if (user) await ensureSeeded(env, user.id);
	return user;
}

// ---- One-time sign-in codes ----

const CODE_MINUTES = 10;
const MAX_TRIES = 5;
const MAX_SENDS = 4;
const SEND_WINDOW_MS = 15 * 60_000;
const RESEND_GAP_MS = 30_000;
// Five tries a code and four codes a quarter hour would still allow 1,920 guesses a day at
// one address. This caps tries for an address across every code sent to it, at 360 a day.
// Cleared by the right code: anyone can run it up for someone else.
const TRIES_PER_HOUR = 15;
const HOUR_S = 3600;
// 360 a day is still about one account in 5 days across 500 people, by someone with many
// addresses. This caps it at 40, so about one in 25,000 days per account. The cost: someone
// can lock an address out of codes for a day (a passkey still works).
const TRIES_PER_DAY = 40;
const DAY_S = 86_400;

export type SendMail = (mail: { to: string; subject: string; text: string }) => Promise<void>;

/**
 * Makes a code for an address and emails it. `purpose` is mixed into what is
 * stored, so a code made for one thing cannot be used for another.
 */
async function issue(env: BaseEnv, secret: string, email: string, purpose: string, send: SendMail | undefined, now: Date): Promise<'sent' | 'wait' | 'failed'> {
	const last = await env.DB.prepare('SELECT sent, window_start, expires_at FROM login_codes WHERE email = ?')
		.bind(email)
		.first<{ sent: number; window_start: string; expires_at: string }>();
	// A second press moments after the first (a double tap, a retry) must not send a second code:
	// the one already on its way still works.
	const issuedAt = last ? Date.parse(last.expires_at) - CODE_MINUTES * 60_000 : 0;
	if (last && now.getTime() - issuedAt >= 0 && now.getTime() - issuedAt < RESEND_GAP_MS) return 'sent';
	const inWindow = !!last && now.getTime() - Date.parse(last.window_start) < SEND_WINDOW_MS;
	if (inWindow && last.sent >= MAX_SENDS) return 'wait';

	const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
	await env.DB.prepare(
		`INSERT INTO login_codes (email, code_hash, expires_at, tries, sent, window_start) VALUES (?1, ?2, ?3, 0, 1, ?4)
		 ON CONFLICT(email) DO UPDATE SET code_hash = ?2, expires_at = ?3, tries = 0,
		   sent = CASE WHEN ?5 THEN login_codes.sent + 1 ELSE 1 END,
		   window_start = CASE WHEN ?5 THEN login_codes.window_start ELSE ?4 END`
	)
		.bind(email, await hmacHex(secret, `${purpose}.${email}.${code}`), new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(), now.toISOString(), inWindow ? 1 : 0)
		.run();
	if (!send) {
		// Only a local run has no mailer; a deployed app always does.
		console.log(`[dev] code for ${email}: ${code}`);
		return 'sent';
	}
	try {
		await send({ to: email, subject: `${code} is your Trail code`, text: `Your Trail code is ${code}\n\nIt works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email.` });
		return 'sent';
	} catch (err) {
		console.error('[login] code email failed', { kind: err instanceof Error ? err.name : 'unknown' });
		return 'failed';
	}
}

/** True once for the right code, within its time and number of tries. */
async function redeem(env: BaseEnv, secret: string, email: string, purpose: string, rawCode: string, now: Date): Promise<boolean> {
	const code = rawCode.replace(/\D/g, '');
	const row = await env.DB.prepare('SELECT expires_at FROM login_codes WHERE email = ?').bind(email).first<{ expires_at: string }>();
	if (!row || Date.parse(row.expires_at) < now.getTime()) return false;
	// Every try is counted before the code is looked at, so tries sent together cannot all get through.
	const mine = await env.DB.prepare('UPDATE login_codes SET tries = tries + 1 WHERE email = ? AND tries < ? RETURNING code_hash').bind(email, MAX_TRIES).first<{ code_hash: string }>();
	if (!mine) return false;
	// A keyed hash: the counters sit in a table with no row-level security, so no address is kept there.
	const triesKey = `code:${await hmacHex(secret, `tries.${email}`)}`;
	const dayKey = `codeday:${await hmacHex(secret, `tries.${email}`)}`;
	if ((await hitLimit(env.DB, triesKey, HOUR_S, now)) > TRIES_PER_HOUR) return false;
	if ((await hitLimit(env.DB, dayKey, DAY_S, now)) > TRIES_PER_DAY) return false;
	if (code.length !== 6 || !timingSafeEqual(mine.code_hash, await hmacHex(secret, `${purpose}.${email}.${code}`))) return false;
	await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();
	await clearLimit(env.DB, triesKey);
	await clearLimit(env.DB, dayKey);
	return true;
}

/**
 * Answers an address with no account or invite as `issue` answers a member who asks as often:
 * 'sent', then 'wait' after the same number of asks in the same time, with a second press
 * moments later answered 'sent' too. Without this, 'wait' would tell a member from a stranger.
 * Only a keyed hash of the address is kept, and it goes with the other counters.
 */
async function strangerAsked(env: BaseEnv, secret: string, email: string, now: Date): Promise<'sent' | 'wait'> {
	const who = await hmacHex(secret, `ask.${email}`);
	if ((await countLimit(env.DB, `askgap:${who}`, now)) > 0) return 'sent';
	if ((await countLimit(env.DB, `ask:${who}`, now)) >= MAX_SENDS) return 'wait';
	await hitLimit(env.DB, `askgap:${who}`, RESEND_GAP_MS / 1000, now);
	await hitLimit(env.DB, `ask:${who}`, SEND_WINDOW_MS / 1000, now);
	return 'sent';
}

/**
 * Emails a sign-in code to an address that has an account or an invite.
 * Anyone else gets the same answers and no email, so the form does not reveal
 * who is a member. Returns 'sent', 'wait' (too many requests) or 'failed'
 * (the email could not be sent: only ever said of a member, so that they know to ask the host).
 */
export async function requestCode(env: BaseEnv, secret: string, raw: string, send: SendMail | undefined, now = new Date()): Promise<'sent' | 'wait' | 'failed'> {
	const email = cleanEmail(raw);
	if (!validEmail(email)) return 'sent';
	const lookup = () =>
		env.DB.prepare('SELECT 1 AS known FROM users WHERE email = ?1 UNION ALL SELECT 1 FROM invites WHERE email = ?1 LIMIT 1').bind(email).first<{ known: number }>();
	let known = await lookup();
	if (!known) {
		// Possibly the very first sign-in after setup: make the owner's account, then look again.
		await ensureOwner(env);
		known = await lookup();
	}
	if (!known) return strangerAsked(env, secret, email, now);
	return issue(env, secret, email, 'code', send, now);
}

/** Checks a sign-in code. On success returns the person, creating their account if they were invited. */
export async function checkCode(env: BaseEnv, secret: string, rawEmail: string, rawCode: string, now = new Date()): Promise<User | null> {
	const email = cleanEmail(rawEmail);
	if (!(await redeem(env, secret, email, 'code', rawCode, now))) return null;
	const user = await userByEmail(env.DB, email);
	if (user) {
		await ensureSeeded(env, user.id);
		return user;
	}
	const invited = await env.DB.prepare('SELECT email FROM invites WHERE email = ?').bind(email).first();
	return invited ? createUser(env, email) : null;
}

// ---- Changing the address on an account ----

/** Emails a code to the new address, to prove the person can read it. Says why not when it cannot. */
export async function requestEmailChange(env: BaseEnv, secret: string, user: User, raw: string, send: SendMail | undefined, now = new Date()): Promise<string | null> {
	const email = cleanEmail(raw);
	if (!validEmail(email)) return 'Enter an email address.';
	if (email === user.email) return 'That is already your address.';
	const taken = (await userByEmail(env.DB, email)) ?? (await env.DB.prepare('SELECT email FROM invites WHERE email = ?').bind(email).first());
	if (taken) return 'That address is already in use here.';
	// Each target address has its own limit; this one stops one person mailing codes to address after address.
	const mine = `chg:${await hmacHex(secret, `change.${user.id}`)}`;
	if ((await hitLimit(env.DB, mine, SEND_WINDOW_MS / 1000, now)) > MAX_SENDS) return 'Too many codes asked for. Try again in 15 minutes.';
	const out = await issue(env, secret, email, `change${user.id}`, send, now);
	return out === 'sent' ? null : out === 'wait' ? 'Too many codes asked for. Try again in 15 minutes.' : 'The code could not be emailed to that address. It may need verifying by whoever runs this Trail.';
}

/** Moves the account to the new address once its code checks out. */
export async function confirmEmailChange(env: BaseEnv, secret: string, user: User, raw: string, code: string, now = new Date()): Promise<boolean> {
	const email = cleanEmail(raw);
	if (!(await redeem(env, secret, email, `change${user.id}`, code, now))) return false;
	// If someone took the address in the meantime, nothing changes.
	const r = await env.DB.prepare('UPDATE users SET email = ?1 WHERE id = ?2 AND NOT EXISTS (SELECT 1 FROM users WHERE email = ?1)').bind(email, user.id).run();
	return (r.meta.changes ?? 0) > 0;
}

// ---- Signing out everywhere ----

/** Starts a new sign-in round for a person: every session cookie they have, on any device, stops working. Returns the new round. */
export async function signOutEverywhere(db: D1Database, userId: number): Promise<number> {
	const row = await db.prepare('UPDATE users SET session_epoch = session_epoch + 1 WHERE id = ? RETURNING session_epoch').bind(userId).first<{ session_epoch: number }>();
	return row?.session_epoch ?? 0;
}

// ---- Removing a person ----

/** Takes a person off the directory once their data is gone. The host cannot be removed. */
export async function removeUser(db: D1Database, user: User): Promise<void> {
	if (user.is_admin) return;
	await db.batch([
		db.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(user.id),
		db.prepare('DELETE FROM login_codes WHERE email = ?').bind(user.email),
		db.prepare('DELETE FROM users WHERE id = ? AND is_admin = 0').bind(user.id)
	]);
}
