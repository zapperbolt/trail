import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleEmail } from './email-inbound';
import { createManual, getSetting, listCategories, searchLedger, setSetting } from './ledger';
import { eraseStep, runScheduled, wipeStep } from './maintenance';
import { closeTestDbs, pgTestDb } from './pgtest';
import { checkCode, confirmEmailChange, controlEnv, ensureOwner, removeUser, requestEmailChange, invite, listInvites, listUsers, maxUsers, requestCode, tenantEnv, userByEmail, type BaseEnv } from './tenant';
import { testKv } from './testdb';

afterEach(closeTestDbs);

// Every address and value here is made up.
const SECRET = 'test-secret';
const ANY = { start: null, end: null, flow: 'all' as const, q: '', categoryId: null, accountId: null, minMinor: null, maxMinor: null };
const spend = { direction: 'debit' as const, amount_minor: 500, currency: 'SGD', counterparty: 'Shop', occurred_at: '2026-11-18T04:00:00.000Z', category_id: null, note: null, ignored: false };

async function world(extra: Record<string, string> = {}) {
	const t = await pgTestDb();
	const env: BaseEnv = { DB: t.directory, DB_FOR: t.forUser, RAW: testKv(), INBOX_ADDRESS: 'alerts-owner@example.test', OWNER_EMAIL: 'Owner@Example.test', ...extra };
	const mail: { to: string; text: string }[] = [];
	const send = async (m: { to: string; subject: string; text: string }) => void mail.push(m);
	const codeFor = (to: string) => mail.filter((m) => m.to === to).at(-1)?.text.match(/\d{6}/)?.[0] ?? '';
	/** Invite, ask for a code and sign in: the whole path a friend takes. */
	const join = async (email: string) => {
		await invite(env, email);
		await requestCode(env, SECRET, email, send);
		return (await checkCode(env, SECRET, email, codeFor(email)))!;
	};
	return { env, t, mail, send, codeFor, join };
}

describe('accounts', () => {
	it('makes the person who set Trail up the first account, once', async () => {
		const { env } = await world();
		await ensureOwner(env);
		await ensureOwner(env);
		expect(await listUsers(env.DB)).toMatchObject([{ email: 'owner@example.test', raw_prefix: '', inbox: 'alerts-owner@example.test', is_admin: 1 }]);
	});
	it('signs in with an emailed code that works once', async () => {
		const { env, send, codeFor, mail } = await world();
		expect(await requestCode(env, SECRET, 'OWNER@example.test', send)).toBe('sent');
		const code = codeFor('owner@example.test');
		expect(code).toMatch(/^\d{6}$/);
		expect(mail[0].text).not.toContain('example.test');
		expect(await checkCode(env, SECRET, 'owner@example.test', '000000')).toBeNull();
		expect(await checkCode(env, SECRET, 'owner@example.test', code)).toMatchObject({ id: 1 });
		expect(await checkCode(env, SECRET, 'owner@example.test', code)).toBeNull();
	});
	it('gives a stranger the same answer and no email', async () => {
		const { env, send, mail } = await world();
		expect(await requestCode(env, SECRET, 'stranger@example.test', send)).toBe('sent');
		expect(mail).toHaveLength(0);
		expect(await checkCode(env, SECRET, 'stranger@example.test', '123456')).toBeNull();
		expect(await userByEmail(env.DB, 'stranger@example.test')).toBeNull();
	});
	it('answers a stranger who keeps asking exactly as it answers a member', async () => {
		const { env, send, mail } = await world();
		const asks = async (email: string) => {
			const out: string[] = [];
			let at = new Date('2026-11-20T00:00:00Z');
			// Six asks 40 seconds apart, one straight after the last, then one after the quarter hour.
			for (let i = 0; i < 6; i++, at = new Date(at.getTime() + 40_000)) out.push(await requestCode(env, SECRET, email, send, at));
			out.push(await requestCode(env, SECRET, email, send, new Date(at.getTime() - 39_000)));
			out.push(await requestCode(env, SECRET, email, send, new Date('2026-11-20T00:16:00Z')));
			// A second press moments later sends nothing new and says the same.
			out.push(await requestCode(env, SECRET, email, send, new Date('2026-11-20T00:16:05Z')));
			return out;
		};
		const member = await asks('owner@example.test');
		expect(member).toEqual(['sent', 'sent', 'sent', 'sent', 'wait', 'wait', 'wait', 'sent', 'sent']);
		expect(await asks('stranger@example.test')).toEqual(member);
		expect(mail.every((m) => m.to === 'owner@example.test')).toBe(true);
		// Nothing readable about either address is kept with the counters.
		const keys = (await env.DB.prepare('SELECT key FROM auth_limits').all<{ key: string }>()).results.map((r) => r.key).join(' ');
		expect(keys).not.toMatch(/example\.test/);
	});
	it('keeps no readable address with the count of wrong codes', async () => {
		const { env, send } = await world();
		await requestCode(env, SECRET, 'owner@example.test', send);
		await checkCode(env, SECRET, 'owner@example.test', '111111');
		const keys = (await env.DB.prepare('SELECT key FROM auth_limits').all<{ key: string }>()).results.map((r) => r.key);
		expect(keys.length).toBeGreaterThan(0);
		expect(keys.join(' ')).not.toMatch(/example\.test/);
	});
	it('counts a place by a keyed hash of its network: one IPv4 address, or one IPv6 /64', async () => {
		const { placeOf } = await import('./session');
		const v6 = await placeOf(SECRET, '2001:db8:aa:bb::1');
		expect(await placeOf(SECRET, '2001:0DB8:00aa:00bb:ffff:1:2:3')).toBe(v6);
		expect(await placeOf(SECRET, '2001:db8:aa:bc::1')).not.toBe(v6);
		expect(await placeOf(SECRET, '203.0.113.9')).toBe(await placeOf(SECRET, '::ffff:203.0.113.9'));
		expect(await placeOf(SECRET, '203.0.113.9')).not.toBe(await placeOf(SECRET, '203.0.113.10'));
		expect(v6).not.toMatch(/2001|db8/);
		expect(await placeOf(SECRET, '203.0.113.9')).not.toMatch(/203/);
	});
	it('lets one place ask for ten codes in a quarter hour, and no more', async () => {
		const { env } = await world();
		const { codeAskAllowed } = await import('./session');
		const at = new Date('2026-11-20T00:00:00Z');
		for (let i = 0; i < 10; i++) expect(await codeAskAllowed(env.DB, '203.0.113.9', at)).toBe(true);
		expect(await codeAskAllowed(env.DB, '203.0.113.9', at)).toBe(false);
		expect(await codeAskAllowed(env.DB, '203.0.113.10', at)).toBe(true);
		expect(await codeAskAllowed(env.DB, '203.0.113.9', new Date(at.getTime() + 16 * 60_000))).toBe(true);
	});
	it('stops guessing after five wrong codes, and a code runs out', async () => {
		const { env, send, codeFor } = await world();
		await requestCode(env, SECRET, 'owner@example.test', send);
		for (let i = 0; i < 5; i++) expect(await checkCode(env, SECRET, 'owner@example.test', '111111')).toBeNull();
		expect(await checkCode(env, SECRET, 'owner@example.test', codeFor('owner@example.test'))).toBeNull();
		const then = new Date('2026-11-20T00:00:00Z');
		await requestCode(env, SECRET, 'owner@example.test', send, then);
		expect(await checkCode(env, SECRET, 'owner@example.test', codeFor('owner@example.test'), new Date(then.getTime() + 11 * 60_000))).toBeNull();
	});
	it('stops guessing an address for an hour after fifteen tries, however many codes are asked for', async () => {
		const { env, send, codeFor } = await world();
		const email = 'owner@example.test';
		let at = new Date('2026-11-20T00:00:00Z');
		// Three fresh codes, five wrong guesses each: every one is inside its own code's allowance.
		for (let round = 0; round < 3; round++) {
			at = new Date(at.getTime() + 16 * 60_000);
			await requestCode(env, SECRET, email, send, at);
			for (let i = 0; i < 5; i++) expect(await checkCode(env, SECRET, email, '111111', at)).toBeNull();
		}
		// A fourth code, and the right one: refused until the hour is over.
		at = new Date(at.getTime() + 16 * 60_000);
		await requestCode(env, SECRET, email, send, at);
		expect(await checkCode(env, SECRET, email, codeFor(email), at)).toBeNull();
		const later = new Date(at.getTime() + 61 * 60_000);
		await requestCode(env, SECRET, email, send, later);
		expect(await checkCode(env, SECRET, email, codeFor(email), later)).toMatchObject({ email });
	});
	it('stops guessing an address for a day after forty tries, however they are spread over the hours', async () => {
		const { env, send, codeFor } = await world();
		const email = 'owner@example.test';
		let at = new Date('2026-11-20T00:00:00Z');
		// Eight rounds of five wrong guesses, each a fresh code over an hour after the last: never over the hourly cap.
		for (let round = 0; round < 8; round++) {
			at = new Date(at.getTime() + 61 * 60_000);
			await requestCode(env, SECRET, email, send, at);
			for (let i = 0; i < 5; i++) expect(await checkCode(env, SECRET, email, '111111', at)).toBeNull();
		}
		// The forty-first try, with the right code, is refused until the day is over.
		at = new Date(at.getTime() + 61 * 60_000);
		await requestCode(env, SECRET, email, send, at);
		expect(await checkCode(env, SECRET, email, codeFor(email), at)).toBeNull();
		// The day counts from the first wrong try, an hour in.
		const tomorrow = new Date(Date.parse('2026-11-20T00:00:00Z') + 27 * 3_600_000);
		await requestCode(env, SECRET, email, send, tomorrow);
		expect(await checkCode(env, SECRET, email, codeFor(email), tomorrow)).toMatchObject({ email });
	});
	it('the right code clears the count of tries, so someone else\'s wrong guesses do not add up against it', async () => {
		const { env, send, codeFor } = await world();
		const email = 'owner@example.test';
		let at = new Date('2026-11-20T00:00:00Z');
		const round = async (code: () => string, times: number) => {
			at = new Date(at.getTime() + 6 * 60_000);
			await requestCode(env, SECRET, email, send, at);
			let out = null;
			for (let i = 0; i < times; i++) out = await checkCode(env, SECRET, email, code(), at);
			return out;
		};
		// Twenty wrong tries inside one hour, with a right code in the middle and at the end.
		await round(() => '111111', 5);
		await round(() => '111111', 5);
		expect(await round(() => codeFor(email), 1)).toMatchObject({ email });
		await round(() => '111111', 5);
		await round(() => '111111', 5);
		expect(await round(() => codeFor(email), 1)).toMatchObject({ email });
	});
	it('counts every try, so tries sent together get no more than one code allows', async () => {
		const { env, send, codeFor } = await world();
		const email = 'owner@example.test';
		const at = new Date('2026-11-20T00:00:00Z');
		await requestCode(env, SECRET, email, send, at);
		await Promise.all(Array.from({ length: 8 }, () => checkCode(env, SECRET, email, '111111', at)));
		// The five tries are used up, so even the right code is refused now.
		expect(await checkCode(env, SECRET, email, codeFor(email), at)).toBeNull();
		const row = await env.DB.prepare('SELECT tries FROM login_codes WHERE email = ?').bind(email).first<{ tries: number }>();
		expect(row?.tries).toBe(5);
	});
	it('limits how many codes can be asked for', async () => {
		const { env, send } = await world();
		const now = new Date('2026-11-20T00:00:00Z');
		const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
		for (let i = 0; i < 4; i++) expect(await requestCode(env, SECRET, 'owner@example.test', send, at(i))).toBe('sent');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, at(4))).toBe('wait');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, new Date(now.getTime() + 16 * 60_000))).toBe('sent');
	});
	it('sends one code when the button is pressed twice in a row', async () => {
		const { env, send, mail, codeFor } = await world();
		const now = new Date('2026-11-20T00:00:00Z');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, now)).toBe('sent');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, new Date(now.getTime() + 2000))).toBe('sent');
		expect(mail).toHaveLength(1);
		expect(await checkCode(env, SECRET, 'owner@example.test', codeFor('owner@example.test'), new Date(now.getTime() + 5000))).toMatchObject({ id: 1 });
		// After half a minute a new one can be asked for.
		expect(await requestCode(env, SECRET, 'owner@example.test', send, new Date(now.getTime() + 31_000))).toBe('sent');
		expect(mail).toHaveLength(2);
	});
	it('says so when the email cannot be sent', async () => {
		const { env } = await world();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await requestCode(env, SECRET, 'owner@example.test', async () => Promise.reject(new Error('not verified')))).toBe('failed');
		expect(logged).toHaveBeenCalledWith('[login] code email failed', { kind: 'Error' });
		logged.mockRestore();
	});
	it('caps places at MAX_USERS when it is a whole number above 0, else at 100', () => {
		expect(maxUsers({})).toBe(100);
		expect(maxUsers({ MAX_USERS: '3' })).toBe(3);
		expect(maxUsers({ MAX_USERS: ' 7 ' })).toBe(7);
		for (const bad of ['', 'abc', '0', '-2', '2.5', 'Infinity', '1e400']) expect(maxUsers({ MAX_USERS: bad })).toBe(100);
	});
	it('gives an invited person their own address, until places run out', async () => {
		const { env, join } = await world({ MAX_USERS: '3' });
		await ensureOwner(env);
		const a = await join('a@example.test');
		const b = await join('b@example.test');
		expect([a.raw_prefix, b.raw_prefix]).toEqual([null, null]);
		expect(a.inbox).toMatch(/^alerts-[0-9a-f]{12}@example\.test$/);
		expect(a.inbox).not.toBe(b.inbox);
		expect(a.is_admin).toBe(0);
		expect(await listInvites(env.DB)).toEqual([]);
		expect(await invite(env, 'c@example.test')).toBe('Every place is taken.');
		expect(await invite(env, 'a@example.test')).toBe('That person already has an account.');
		expect(await invite(env, 'nope')).toBe('Enter an email address.');
	});
	it('the 101st invite is refused under the default cap', async () => {
		const { env, t } = await world();
		await t.exec([{ text: `INSERT INTO users (email, inbox) SELECT 'u' || g || '@x.test', 'alerts-' || g || '@x.test' FROM generate_series(1, 100) g`, params: [] }], null);
		expect(await invite(env, 'new@x.test')).toBe('Every place is taken.');
	});
	it('a new account starts with its own default categories', async () => {
		const { env, join } = await world();
		await ensureOwner(env);
		const [owner] = await listUsers(env.DB);
		const user = await join('b@x.test');
		expect((await env.DB_FOR(user.id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
		expect((await env.DB_FOR(owner.id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
	it('an account whose first seeding failed gets its categories at the next sign-in', async () => {
		const { env, t, send, codeFor } = await world();
		await ensureOwner(env);
		let failed = false;
		const flaky: BaseEnv = { ...env, DB_FOR: (id: number) => (failed ? t.forUser(id) : ((failed = true), { prepare: () => { throw new Error('connection lost'); } } as unknown as D1Database)) };
		await invite(flaky, 'b@x.test');
		await requestCode(flaky, SECRET, 'b@x.test', send);
		await expect(checkCode(flaky, SECRET, 'b@x.test', codeFor('b@x.test'))).rejects.toThrow('connection lost');
		await requestCode(flaky, SECRET, 'b@x.test', send, new Date(Date.now() + 60_000));
		const user = await checkCode(flaky, SECRET, 'b@x.test', codeFor('b@x.test'), new Date(Date.now() + 60_000));
		expect((await env.DB_FOR(user!.id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
		expect(await listInvites(env.DB)).toEqual([]);
		// Signing in again does not add them twice.
		await requestCode(flaky, SECRET, 'b@x.test', send, new Date(Date.now() + 120_000));
		await checkCode(flaky, SECRET, 'b@x.test', codeFor('b@x.test'), new Date(Date.now() + 120_000));
		expect((await env.DB_FOR(user!.id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
	it('signing in after delete-all keeps the categories as they are, without seeding again', async () => {
		const { env, join, send, codeFor } = await world();
		await ensureOwner(env);
		const user = await join('b@x.test');
		const theirs = tenantEnv(env, user);
		await theirs.DB.prepare(`UPDATE categories SET name = 'Renamed' WHERE name = 'Groceries'`).run();
		while (!(await wipeStep(theirs)).done);
		// Delete-all clears this setting, so it cannot be what says an account was seeded.
		expect(await getSetting(theirs.DB, 'paid_back_category')).toBeNull();
		await requestCode(env, SECRET, 'b@x.test', send, new Date(Date.now() + 60_000));
		expect(await checkCode(env, SECRET, 'b@x.test', codeFor('b@x.test'), new Date(Date.now() + 60_000))).toMatchObject({ id: user.id });
		const names = (await listCategories(theirs.DB)).map((c) => c.name);
		expect(names).toHaveLength(16);
		expect(names).toContain('Renamed');
	});
	it('the owner keeps unprefixed storage keys; others are prefixed', async () => {
		const { env, join } = await world();
		await ensureOwner(env);
		const [owner] = await listUsers(env.DB);
		const user = await join('b@x.test');
		await tenantEnv(env, owner).RAW.put('k', 'owner');
		await tenantEnv(env, user).RAW.put('k', 'friend');
		expect(await env.RAW.get('k')).toBe('owner');
		expect(await env.RAW.get(`u${user.id}:k`)).toBe('friend');
	});
});

describe('keeping people apart', () => {
	it("shows each person only their own transactions and files", async () => {
		const { env, join } = await world();
		await ensureOwner(env);
		const [owner] = await listUsers(env.DB);
		const friend = await join('a@example.test');
		const mine = tenantEnv(env, owner);
		const theirs = tenantEnv(env, friend);
		await createManual(mine.DB, spend);
		await createManual(theirs.DB, { ...spend, counterparty: 'Their shop' });
		await createManual(theirs.DB, { ...spend, counterparty: 'Their other shop' });
		expect((await searchLedger(mine.DB, ANY)).map((r) => r.counterparty)).toEqual(['Shop']);
		expect(await searchLedger(theirs.DB, ANY)).toHaveLength(2);

		await mine.RAW.put('raw:1', 'owner email');
		await theirs.RAW.put('raw:1', 'friend email');
		expect(await mine.RAW.get('raw:1')).toBe('owner email');
		expect(await theirs.RAW.get('raw:1')).toBe('friend email');
		expect((await theirs.RAW.list({ prefix: 'raw:' })).keys.map((k) => k.name)).toEqual(['raw:1']);
		// The owner's listing starts at "raw:", so it never reaches into "u2:raw:".
		expect((await mine.RAW.list({ prefix: 'raw:' })).keys.map((k) => k.name)).toEqual(['raw:1']);
		await theirs.RAW.delete('raw:1');
		expect(await mine.RAW.get('raw:1')).toBe('owner email');
		expect(theirs.INBOX_ADDRESS).toBe(friend.inbox);
		expect(theirs.CONTROL).toBe(env.DB);
		expect(controlEnv(theirs).DB).toBe(env.DB);
	});
	it('files a bank alert under the person whose address it was sent to', async () => {
		const { env, join } = await world();
		await ensureOwner(env);
		const friend = await join('a@example.test');
		const alert = (id: string) =>
			['From: DBS <ibanking.alert@dbs.com>', 'Subject: Alert', 'Date: Wed, 18 Nov 2026 12:31:00 +0800', `Message-ID: <${id}@bank>`, 'Content-Type: text/plain', '', 'Amount: SGD9.00', 'From: DBS/POSB Account ending 4321', 'To: KOPITIAM', ''].join('\r\n');
		const logged = vi.spyOn(console, 'log').mockImplementation(() => {});
		const deliver = async (to: string, id: string) => {
			let rejected = '';
			const headers = new Headers({ from: 'DBS <ibanking.alert@dbs.com>', 'message-id': `<${id}@bank>` });
			await handleEmail({ to, headers, raw: alert(id), setReject: (r: string) => (rejected = r) } as unknown as ForwardableEmailMessage, { ...env, AI: null } as never);
			return rejected;
		};
		expect(await deliver(friend.inbox.toUpperCase(), 'm1')).toBe('');
		expect(await deliver('alerts-owner@example.test', 'm2')).toBe('');
		expect(await deliver('alerts-nobody@example.test', 'm3')).toBe('No such address.');
		// A bank's address written into the display name is not the sender.
		let bounced = '';
		const forged = new Headers({ from: '"<ibanking.alert@dbs.com>" <someone@elsewhere.example>', 'message-id': '<m4@elsewhere>' });
		await handleEmail({ to: friend.inbox, headers: forged, raw: alert('m4'), setReject: (r: string) => (bounced = r) } as unknown as ForwardableEmailMessage, { ...env, AI: null } as never);
		expect(bounced).toBe('This address only accepts bank alerts.');
		const [owner] = await listUsers(env.DB);
		expect(await searchLedger(tenantEnv(env, friend).DB, ANY)).toHaveLength(1);
		expect(await searchLedger(tenantEnv(env, owner).DB, ANY)).toHaveLength(1);
		expect(logged).toHaveBeenCalledTimes(2);
		logged.mockRestore();
	});
});

describe('leaving and changing address', () => {
	it('emails at most four change codes a quarter hour for one person, whatever the addresses', async () => {
		const { env, send, mail, join } = await world();
		await ensureOwner(env);
		const a = await join('a@example.test');
		const at = new Date('2026-11-20T00:00:00Z');
		const before = mail.length;
		for (let i = 0; i < 4; i++) expect(await requestEmailChange(env, SECRET, a, `new${i}@example.test`, send, at)).toBeNull();
		expect(await requestEmailChange(env, SECRET, a, 'new4@example.test', send, at)).toBe('Too many codes asked for. Try again in 15 minutes.');
		expect(mail.length - before).toBe(4);
		expect(await requestEmailChange(env, SECRET, a, 'new4@example.test', send, new Date(at.getTime() + 16 * 60_000))).toBeNull();
		// Counted by a keyed hash, as the other limits are.
		const keys = (await env.DB.prepare('SELECT key FROM auth_limits').all<{ key: string }>()).results.map((r) => r.key).join(' ');
		expect(keys).not.toMatch(new RegExp(`\\b${a.id}\\b|example`));
	});
	it('moves an account to a new address only with a code sent there', async () => {
		const { env, send, codeFor, join } = await world();
		await ensureOwner(env);
		const a = await join('a@example.test');
		expect(await requestEmailChange(env, SECRET, a, 'owner@example.test', send)).toBe('That address is already in use here.');
		expect(await requestEmailChange(env, SECRET, a, 'a@example.test', send)).toBe('That is already your address.');
		expect(await requestEmailChange(env, SECRET, a, 'new@example.test', send)).toBeNull();
		const code = codeFor('new@example.test');
		// A code for changing address is not a way to sign in, and is tied to the person who asked.
		expect(await checkCode(env, SECRET, 'new@example.test', code)).toBeNull();
		const [owner] = await listUsers(env.DB);
		expect(await confirmEmailChange(env, SECRET, owner, 'new@example.test', code)).toBe(false);
		expect(await confirmEmailChange(env, SECRET, a, 'new@example.test', code)).toBe(true);
		expect((await userByEmail(env.DB, 'new@example.test'))?.id).toBe(a.id);
		expect(await userByEmail(env.DB, 'a@example.test')).toBeNull();
	});
	it('changing to an address someone has leaves the account unchanged', async () => {
		const { env, send, codeFor, join } = await world();
		await ensureOwner(env);
		const a = await join('a@example.test');
		expect(await requestEmailChange(env, SECRET, a, 'b@example.test', send)).toBeNull();
		// Someone else takes the address before the code is entered.
		await env.DB.prepare('INSERT INTO users (email, inbox) VALUES (?, ?)').bind('b@example.test', 'alerts-b@example.test').run();
		expect(await confirmEmailChange(env, SECRET, a, 'b@example.test', codeFor('b@example.test'))).toBe(false);
		expect((await userByEmail(env.DB, 'a@example.test'))?.id).toBe(a.id);
	});
	it('removes a person: their data, their files and their account, leaving the place as new', async () => {
		// Two places: once this person is removed, the last check only passes if their place is free again.
		const { env, join } = await world({ MAX_USERS: '2' });
		await ensureOwner(env);
		const [owner] = await listUsers(env.DB);
		const a = await join('a@example.test');
		const theirs = tenantEnv(env, a);
		await createManual(theirs.DB, spend);
		await setSetting(theirs.DB, 'theme', '{}');
		await theirs.DB.prepare(`UPDATE categories SET name = 'Renamed' WHERE name = 'Groceries'`).run();
		for (let i = 0; i < 45; i++) await theirs.RAW.put(`raw:${i}`, 'x');
		await tenantEnv(env, owner).RAW.put('raw:1', 'owner email');
		await createManual(tenantEnv(env, owner).DB, spend);

		let done = false;
		let steps = 0;
		while (!done && steps++ < 10) done = (await eraseStep(theirs)).done;
		expect(done).toBe(true);
		expect(steps).toBeGreaterThan(1);
		// Erasing leaves their rows as new...
		expect(await searchLedger(theirs.DB, ANY)).toHaveLength(0);
		expect((await listCategories(theirs.DB)).map((c) => c.name)).toContain('Groceries');
		expect(await getSetting(theirs.DB, 'theme')).toBeNull();
		expect((await listCategories(theirs.DB)).find((c) => c.name === 'Paid back')).toMatchObject({ money_in: 'offset' });
		await removeUser(env.DB, a);

		// ...and removing the account takes every row of theirs with it.
		expect(await userByEmail(env.DB, 'a@example.test')).toBeNull();
		expect((await env.RAW.list({ prefix: `u${a.id}:` })).keys).toHaveLength(0);
		expect(await listCategories(theirs.DB)).toEqual([]);
		expect(await getSetting(theirs.DB, 'paid_back_category')).toBeNull();
		// The owner is untouched, and cannot be removed.
		expect(await tenantEnv(env, owner).RAW.get('raw:1')).toBe('owner email');
		expect(await searchLedger(tenantEnv(env, owner).DB, ANY)).toHaveLength(1);
		await removeUser(env.DB, owner);
		expect(await listUsers(env.DB)).toHaveLength(1);
		// The place is free again for someone new.
		expect(await join('b@example.test')).toMatchObject({ email: 'b@example.test' });
	});
	it('keeps each person their own backups in R2, the last eight, and deletes them with their data', async () => {
		const files = new Map<string, string>();
		const bucket = {
			put: async (k: string, v: string) => void files.set(k, v),
			get: async (k: string) => (files.has(k) ? { text: async () => files.get(k)! } : null),
			delete: async (k: string | string[]) => [k].flat().forEach((x) => files.delete(x)),
			list: async ({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number } = {}) => ({
				objects: [...files.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((key) => ({ key })),
				truncated: false
			})
		} as unknown as R2Bucket;
		const { env, join } = await world();
		env.BACKUPS = bucket;
		await ensureOwner(env);
		const [owner] = await listUsers(env.DB);
		const friend = await join('a@example.test');
		await createManual(tenantEnv(env, owner).DB, spend);
		// Ten Mondays, both people backing up on each.
		for (let week = 0; week < 10; week++) {
			const monday = new Date(Date.parse('2026-11-23T02:00:00Z') + week * 7 * 86_400_000);
			for (const who of [owner, friend]) await runScheduled(tenantEnv(env, who), monday);
		}
		const keys = [...files.keys()];
		expect(keys.filter((k) => k.startsWith('backup/'))).toHaveLength(8);
		expect(keys.filter((k) => k.startsWith(`u${friend.id}/backup/`))).toHaveLength(8);
		// The owner's file holds the owner's ledger, not whoever ran last.
		expect(JSON.parse(files.get('backup/2027-01-25.json')!).tables.transactions).toHaveLength(1);
		expect(JSON.parse(files.get(`u${friend.id}/backup/2027-01-25.json`)!).tables.transactions).toHaveLength(0);
		// Removing the friend removes their backups and leaves the owner's.
		const theirs = tenantEnv(env, friend);
		let steps = 0;
		while (!(await eraseStep(theirs)).done && steps++ < 10);
		expect([...files.keys()].filter((k) => k.startsWith(`u${friend.id}/`))).toHaveLength(0);
		expect([...files.keys()].filter((k) => k.startsWith('backup/'))).toHaveLength(8);
	});
});
