import { describe, expect, it } from 'vitest';
import { handleEmail } from './email-inbound';
import { createManual, getSetting, listCategories, searchLedger, setSetting } from './ledger';
import { eraseStep } from './maintenance';
import { checkCode, confirmEmailChange, controlEnv, ensureOwner, removeUser, requestEmailChange, invite, listInvites, listUsers, requestCode, slots, tenantEnv, userByEmail, type BaseEnv } from './tenant';
import { testDb, testKv } from './testdb';

// Every address and value here is made up.
const SECRET = 'test-secret';
const ANY = { start: null, end: null, flow: 'all' as const, q: '', categoryId: null, accountId: null, minMinor: null, maxMinor: null };
const spend = { direction: 'debit' as const, amount_minor: 500, currency: 'SGD', counterparty: 'Shop', occurred_at: '2026-11-18T04:00:00.000Z', category_id: null, note: null, ignored: false };

function world(extraDbs = 2) {
	const env: BaseEnv = { DB: testDb(), RAW: testKv(), INBOX_ADDRESS: 'alerts-owner@example.test', OWNER_EMAIL: 'Owner@Example.test' };
	for (let n = 1; n <= extraDbs; n++) env[`DB${n}`] = testDb();
	const mail: { to: string; text: string }[] = [];
	const send = async (m: { to: string; subject: string; text: string }) => void mail.push(m);
	const codeFor = (to: string) => mail.filter((m) => m.to === to).at(-1)?.text.match(/\d{6}/)?.[0] ?? '';
	/** Invite, ask for a code and sign in: the whole path a friend takes. */
	const join = async (email: string) => {
		await invite(env, email);
		await requestCode(env, SECRET, email, send);
		return (await checkCode(env, SECRET, email, codeFor(email)))!;
	};
	return { env, mail, send, codeFor, join };
}

describe('accounts', () => {
	it('makes the person who set Trail up the first account, once', async () => {
		const { env } = world();
		await ensureOwner(env);
		await ensureOwner(env);
		expect(await listUsers(env.DB)).toMatchObject([{ email: 'owner@example.test', db_slot: 0, inbox: 'alerts-owner@example.test', is_admin: 1 }]);
	});
	it('signs in with an emailed code that works once', async () => {
		const { env, send, codeFor, mail } = world();
		expect(await requestCode(env, SECRET, 'OWNER@example.test', send)).toBe('sent');
		const code = codeFor('owner@example.test');
		expect(code).toMatch(/^\d{6}$/);
		expect(mail[0].text).not.toContain('example.test');
		expect(await checkCode(env, SECRET, 'owner@example.test', '000000')).toBeNull();
		expect(await checkCode(env, SECRET, 'owner@example.test', code)).toMatchObject({ id: 1 });
		expect(await checkCode(env, SECRET, 'owner@example.test', code)).toBeNull();
	});
	it('gives a stranger the same answer and no email', async () => {
		const { env, send, mail } = world();
		expect(await requestCode(env, SECRET, 'stranger@example.test', send)).toBe('sent');
		expect(mail).toHaveLength(0);
		expect(await checkCode(env, SECRET, 'stranger@example.test', '123456')).toBeNull();
		expect(await userByEmail(env.DB, 'stranger@example.test')).toBeNull();
	});
	it('stops guessing after five wrong codes, and a code runs out', async () => {
		const { env, send, codeFor } = world();
		await requestCode(env, SECRET, 'owner@example.test', send);
		for (let i = 0; i < 5; i++) expect(await checkCode(env, SECRET, 'owner@example.test', '111111')).toBeNull();
		expect(await checkCode(env, SECRET, 'owner@example.test', codeFor('owner@example.test'))).toBeNull();
		const then = new Date('2026-11-20T00:00:00Z');
		await requestCode(env, SECRET, 'owner@example.test', send, then);
		expect(await checkCode(env, SECRET, 'owner@example.test', codeFor('owner@example.test'), new Date(then.getTime() + 11 * 60_000))).toBeNull();
	});
	it('limits how many codes can be asked for', async () => {
		const { env, send } = world();
		const now = new Date('2026-11-20T00:00:00Z');
		const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
		for (let i = 0; i < 4; i++) expect(await requestCode(env, SECRET, 'owner@example.test', send, at(i))).toBe('sent');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, at(4))).toBe('wait');
		expect(await requestCode(env, SECRET, 'owner@example.test', send, new Date(now.getTime() + 16 * 60_000))).toBe('sent');
	});
	it('sends one code when the button is pressed twice in a row', async () => {
		const { env, send, mail, codeFor } = world();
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
		const { env } = world();
		expect(await requestCode(env, SECRET, 'owner@example.test', async () => Promise.reject(new Error('not verified')))).toBe('failed');
	});
	it('gives an invited person their own database and address, until places run out', async () => {
		const { env, join } = world(2);
		await ensureOwner(env);
		expect(slots(env)).toEqual([0, 1, 2]);
		const a = await join('a@example.test');
		const b = await join('b@example.test');
		expect([a.db_slot, b.db_slot]).toEqual([1, 2]);
		expect(a.inbox).toMatch(/^alerts-[0-9a-f]{12}@example\.test$/);
		expect(a.inbox).not.toBe(b.inbox);
		expect(a.is_admin).toBe(0);
		expect(await listInvites(env.DB)).toEqual([]);
		expect(await invite(env, 'c@example.test')).toBe('Every place is taken.');
		expect(await invite(env, 'a@example.test')).toBe('That person already has an account.');
		expect(await invite(env, 'nope')).toBe('Enter an email address.');
	});
});

describe('keeping people apart', () => {
	it("shows each person only their own transactions and files", async () => {
		const { env, join } = world();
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
		// From a signed-in person's view, the directory still knows every database there is.
		expect(slots(controlEnv(theirs))).toEqual([0, 1, 2]);
		expect(controlEnv(theirs).DB).toBe(env.DB);
	});
	it('files a bank alert under the person whose address it was sent to', async () => {
		const { env, join } = world();
		await ensureOwner(env);
		const friend = await join('a@example.test');
		const alert = (id: string) =>
			['From: DBS <ibanking.alert@dbs.com>', 'Subject: Alert', 'Date: Wed, 18 Nov 2026 12:31:00 +0800', `Message-ID: <${id}@bank>`, 'Content-Type: text/plain', '', 'Amount: SGD9.00', 'From: DBS/POSB Account ending 4321', 'To: KOPITIAM', ''].join('\r\n');
		const deliver = async (to: string, id: string) => {
			let rejected = '';
			const headers = new Headers({ from: 'DBS <ibanking.alert@dbs.com>', 'message-id': `<${id}@bank>` });
			await handleEmail({ to, headers, raw: alert(id), setReject: (r: string) => (rejected = r) } as unknown as ForwardableEmailMessage, { ...env, AI: null } as never);
			return rejected;
		};
		expect(await deliver(friend.inbox.toUpperCase(), 'm1')).toBe('');
		expect(await deliver('alerts-owner@example.test', 'm2')).toBe('');
		expect(await deliver('alerts-nobody@example.test', 'm3')).toBe('No such address.');
		const [owner] = await listUsers(env.DB);
		expect(await searchLedger(tenantEnv(env, friend).DB, ANY)).toHaveLength(1);
		expect(await searchLedger(tenantEnv(env, owner).DB, ANY)).toHaveLength(1);
	});
});

describe('leaving and changing address', () => {
	it('moves an account to a new address only with a code sent there', async () => {
		const { env, send, codeFor, join } = world();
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
	it('removes a person: their data, their files and their account, leaving the place as new', async () => {
		const { env, join } = world(1);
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
		await removeUser(env.DB, a);

		expect(await userByEmail(env.DB, 'a@example.test')).toBeNull();
		expect((await env.RAW.list({ prefix: `u${a.id}:` })).keys).toHaveLength(0);
		expect(await searchLedger(theirs.DB, ANY)).toHaveLength(0);
		expect((await listCategories(theirs.DB)).map((c) => c.name)).toContain('Groceries');
		expect(await getSetting(theirs.DB, 'theme')).toBeNull();
		expect((await listCategories(theirs.DB)).find((c) => c.name === 'Paid back')).toMatchObject({ money_in: 'offset' });
		// The owner is untouched, and cannot be removed.
		expect(await tenantEnv(env, owner).RAW.get('raw:1')).toBe('owner email');
		expect(await searchLedger(tenantEnv(env, owner).DB, ANY)).toHaveLength(1);
		await removeUser(env.DB, owner);
		expect(await listUsers(env.DB)).toHaveLength(1);
		// The place is free again for someone new.
		expect((await join('b@example.test')).db_slot).toBe(1);
	});
});
