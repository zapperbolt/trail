import { afterEach, describe, expect, it, vi } from 'vitest';

// The PDF reader, standing in for a real statement: the same made-up DBS layout as statement.test.ts.
vi.mock('unpdf', () => ({
	getDocumentProxy: async () => ({}),
	extractText: async () => ({
		text: [
			'Consolidated Statement\nAccount Summary as at 31 Jan 2026',
			`Transaction Details as at 31 Jan 2026
Deposits
My Account Account No. 111-222333-4
Date Description Withdrawal (-) Deposit (+) Balance
CURRENCY: SINGAPORE DOLLAR
Balance Brought Forward SGD 100.00
02/01/2026 Debit Card Transaction
SHOPEE SG MP SINGAPORE SGP 30DEC
1111-2222-3333-4444
25.50 74.50
03/01/2026 Advice Point-Of-Sale Transaction or Proceeds
NETS QR PAYMENT 600000000000001
TO: AH SENG KOPI
1.80 72.70
Balance Carried Forward SGD 72.70`
		]
	})
}));
import { handle } from '../../../hooks.server';
import { createManual, getRow } from '$lib/server/ledger';
import { closeTestDbs, pgTestDb } from '$lib/server/pgtest';
import { invite, type BaseEnv } from '$lib/server/tenant';
import { testKv } from '$lib/server/testdb';
import { POST as act } from './actions/[page]/[action]/+server';
import { POST as askCode } from './auth/code/+server';
import { POST as verify } from './auth/verify/+server';
import { GET as screen } from './screens/[screen]/+server';
import { POST as txAct } from './transactions/[id]/[action]/+server';
import { GET as exportCsv } from './export/+server';
import { GET as exportBackup } from './export/backup/+server';
import { GET as prefs } from './prefs/+server';
import { GET as importRead, POST as importPost } from './import/[[action]]/+server';
import { GET as emailRead } from './transactions/[id]/email/+server';
import { GET as passkeyChallenge, POST as passkeyLogin } from './auth/passkey/+server';
import { GET as passkeyOptions, POST as passkeyAdd } from './passkeys/+server';
import { GET as appleFile } from '../../.well-known/apple-app-site-association/+server';
import { GET as androidFile } from '../../.well-known/assetlinks.json/+server';
import { b64url } from '$lib/b64url';

afterEach(closeTestDbs);

// Every address and value here is made up.
type Route = (event: never) => unknown;

async function world() {
	const t = await pgTestDb();
	const mail: { to: string; text: string }[] = [];
	const env = {
		DB: t.directory,
		DB_FOR: t.forUser,
		RAW: testKv(),
		INBOX_ADDRESS: 'alerts-owner@example.test',
		OWNER_EMAIL: 'owner@example.test',
		SESSION_SECRET: 'test-secret',
		SEND_MAIL: async (m: { to: string; subject: string; text: string }) => void mail.push(m)
	} satisfies BaseEnv & Record<string, unknown>;
	const plain = (fn: Route, path: string, body: unknown) =>
		fn({
			request: new Request(`https://trail.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
			platform: { env },
			getClientAddress: () => '203.0.113.5'
		} as never) as Promise<Response>;
	const signIn = async (email: string) => {
		await plain(askCode, '/api/v1/auth/code', { email });
		const code = mail.filter((m) => m.to === email).at(-1)?.text.match(/\d{6}/)?.[0] ?? '';
		return ((await (await plain(verify, '/api/v1/auth/verify', { email, code })).json()) as { token: string }).token;
	};
	/** A whole request, through the hook. `body` is sent as is when it is a string. */
	const send = async (fn: Route, path: string, token: string | undefined, params: Record<string, string>, body?: unknown) => {
		const url = new URL(`https://trail.test${path}`);
		const headers: Record<string, string> = { 'content-type': 'application/json' };
		if (token) headers.authorization = `Bearer ${token}`;
		const event = {
			platform: { env } as { env: Record<string, unknown> },
			request: new Request(url, body === undefined ? { headers } : { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }),
			cookies: { get: () => undefined, set: () => {}, delete: () => {} },
			getClientAddress: () => '203.0.113.5',
			url,
			params,
			locals: {}
		};
		return (await handle({ event, resolve: (e: typeof event) => fn(e as never) } as never)) as Response;
	};
	const run = (token: string | undefined, page: string, action: string, body: unknown = {}) =>
		send(act, `/api/v1/actions/${page}/${action}`, token, { page, action }, body);
	const runTx = (token: string | undefined, id: number | string, action: string, body: unknown = {}) =>
		send(txAct, `/api/v1/transactions/${id}/${action}`, token, { id: String(id), action }, body);
	const read = async (token: string, name: string) => (await send(screen, `/api/v1/screens/${name}`, token, { screen: name })).json() as Promise<Record<string, unknown>>;
	const fetchGet = (fn: Route, path: string, token?: string, params: Record<string, string> = {}) => send(fn, path, token, params);
	/** A file upload: the phone sends the PDF itself as the body. */
	const upload = async (token: string, body: FormData | Uint8Array<ArrayBuffer>) => {
		const url = new URL('https://trail.test/api/v1/import');
		const headers: Record<string, string> = { authorization: `Bearer ${token}` };
		if (body instanceof Uint8Array) headers['content-type'] = 'application/pdf';
		const event = {
			platform: { env } as { env: Record<string, unknown> },
			request: new Request(url, { method: 'POST', headers, body }),
			cookies: { get: () => undefined, set: () => {}, delete: () => {} },
			url,
			params: {},
			locals: {}
		};
		return (await handle({ event, resolve: (e: typeof event) => importPost(e as never) } as never)) as Response;
	};
	return { env, mail, signIn, run, runTx, read, fetchGet, send, upload };
}

const spend = (counterparty: string, amount_minor: number) => ({
	direction: 'debit' as const,
	amount_minor,
	currency: 'SGD',
	counterparty,
	occurred_at: new Date().toISOString(),
	category_id: null,
	note: null,
	ignored: false
});

describe('changing things from the phone (/api/v1/actions)', () => {
	it('keeps no readable internet address with the sign-in counters', async () => {
		const { env, signIn, send } = await world();
		await signIn('owner@example.test');
		const wrong = await send(verify, '/api/v1/auth/verify', undefined, {}, { email: 'owner@example.test', code: '000000' });
		expect(wrong.status).toBe(401);
		const keys = (await env.DB.prepare('SELECT key FROM auth_limits').all<{ key: string }>()).results.map((r) => r.key);
		expect(keys.some((k) => k.startsWith('lock:'))).toBe(true);
		expect(keys.join(' ')).not.toMatch(/203\.0\.113/);
	});
	it("runs the web page's own action with the same fields", async () => {
		const { signIn, run, read } = await world();
		const token = await signIn('owner@example.test');
		const res = await run(token, 'budgets', 'setOverall', { amount: '500' });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ ok: true });
		expect((await read(token, 'budgets')).overall).toBe(50000);
	});

	it("answers with the page's own words when a field is wrong", async () => {
		const { signIn, run } = await world();
		const token = await signIn('owner@example.test');
		const res = await run(token, 'budgets', 'addGoal', { name: '', target: '100' });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: 'Give the goal a name.' });
	});

	it('adds a transaction by hand, and a page that redirects on the web just says done', async () => {
		const { signIn, run, env } = await world();
		const token = await signIn('owner@example.test');
		const res = await run(token, 'add', 'save', { direction: 'debit', amount: '12.50', currency: 'SGD', occurred_at: '2026-12-01T09:30', counterparty: 'Corner Shop' });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
		const row = await env.DB_FOR(1).prepare(`SELECT counterparty, amount_minor FROM ledger`).first<{ counterparty: string; amount_minor: number }>();
		expect(row).toMatchObject({ counterparty: 'Corner Shop', amount_minor: 1250 });
	});

	it('sends true as a ticked box and lists as repeated fields', async () => {
		const { signIn, run, env } = await world();
		const token = await signIn('owner@example.test');
		await run(token, 'add', 'save', { direction: 'debit', amount: '3', occurred_at: '2026-12-01T09:30', counterparty: 'Kopi', ignored: true });
		const row = await env.DB_FOR(1).prepare(`SELECT ignored FROM ledger`).first<{ ignored: number | boolean }>();
		expect(Boolean(row?.ignored)).toBe(true);
	});

	it('knows only the actions it lists: bank senders stay on the website, and uploads have their own route', async () => {
		const { signIn, run } = await world();
		const token = await signIn('owner@example.test');
		for (const [page, action] of [
			['settings', 'addBank'],
			['settings', 'removeBank'],
			['import', 'upload'],
			['add', '__proto__'],
			['add', 'toString'],
			['constructor', 'save'],
			['login', 'verify']
		]) {
			const res = await run(token, page, action);
			expect([page, action, res.status]).toEqual([page, action, 404]);
		}
	});

	it('turns away a change with no token', async () => {
		const { run } = await world();
		const res = await run(undefined, 'budgets', 'setOverall', { amount: '500' });
		expect(res.status).toBe(401);
	});

	it('refuses a body that is not a flat JSON object', async () => {
		const { signIn, run } = await world();
		const token = await signIn('owner@example.test');
		expect((await run(token, 'budgets', 'setOverall', 'amount=500')).status).toBe(400);
		expect((await run(token, 'budgets', 'setOverall', ['500'])).status).toBe(400);
		expect((await run(token, 'budgets', 'setOverall', { amount: { value: 500 } })).status).toBe(400);
		expect((await run(token, 'budgets', 'setOverall', { amount: 'x'.repeat(70_000) })).status).toBe(413);
	});

	it("keeps one person's change to their own data", async () => {
		const { signIn, run, read, env } = await world();
		const owner = await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		await run(friend, 'budgets', 'setOverall', { amount: '900' });
		expect((await read(friend, 'budgets')).overall).toBe(90000);
		expect((await read(owner, 'budgets')).overall).toBeNull();
	});
});

describe('changing one transaction from the phone', () => {
	it('saves an edit', async () => {
		const { signIn, runTx, env } = await world();
		const token = await signIn('owner@example.test');
		const id = await createManual(env.DB_FOR(1), spend('Shop', 500));
		const res = await runTx(token, id, 'save', { direction: 'debit', amount: '5.00', currency: 'SGD', occurred_at: '2026-12-01T09:30', counterparty: 'Better Name' });
		expect(res.status).toBe(200);
		expect((await getRow(env.DB_FOR(1), id))?.counterparty).toBe('Better Name');
	});

	it("never changes someone else's transaction, and says it is not there", async () => {
		const { signIn, runTx, env } = await world();
		await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		const id = await createManual(env.DB_FOR(1), spend('Owner Shop', 500));
		for (const action of ['save', 'paidBack', 'addSplit', 'deleteSplit']) {
			const res = await runTx(friend, id, action, { direction: 'debit', amount: '1', occurred_at: '2026-12-01T09:30', counterparty: 'Changed', spend: '1', id: '1' });
			expect([action, res.status]).toEqual([action, 404]);
		}
		expect((await getRow(env.DB_FOR(1), id))?.counterparty).toBe('Owner Shop');
	});

	it('knows only the transaction actions it lists', async () => {
		const { signIn, runTx, env } = await world();
		const token = await signIn('owner@example.test');
		const id = await createManual(env.DB_FOR(1), spend('Shop', 500));
		for (const action of ['delete', '__proto__', 'hasOwnProperty']) expect((await runTx(token, id, action)).status).toBe(404);
		expect((await runTx(token, 'abc', 'save')).status).toBe(404);
	});
});

describe('settings from the phone', () => {
	it('changes the pay day and hiding amounts, and reads them back', async () => {
		const { signIn, run, read } = await world();
		const token = await signIn('owner@example.test');
		expect(await read(token, 'settings')).toMatchObject({ hideAmounts: false, mode: 'system' });
		expect((await run(token, 'settings', 'toggleHide')).status).toBe(200);
		expect((await run(token, 'settings', 'payDay', { kind: 'day', day: 25, shift: 'before' })).status).toBe(200);
		expect(await read(token, 'settings')).toMatchObject({ hideAmounts: true, payRule: { kind: 'day', day: 25, shift: 'before' } });
	});

	it('adds and renames a category', async () => {
		const { signIn, run, read } = await world();
		const token = await signIn('owner@example.test');
		expect((await run(token, 'settings', 'addCategory', { name: 'Pets', type: 'spend' })).status).toBe(200);
		const pets = ((await read(token, 'settings')).categories as { id: number; name: string }[]).find((c) => c.name === 'Pets')!;
		expect((await run(token, 'settings', 'renameCategory', { id: pets.id, name: 'Pet care' })).status).toBe(200);
		expect(((await read(token, 'settings')).categories as { name: string }[]).map((c) => c.name)).toContain('Pet care');
	});
});

describe('the look, from the phone', () => {
	it('reads the colours, light or dark, hidden amounts and pay day the website uses', async () => {
		const { signIn, run, fetchGet } = await world();
		const token = await signIn('owner@example.test');
		expect(await (await fetchGet(prefs, '/api/v1/prefs', token)).json()).toMatchObject({ theme: { p1: '#3f4a5a', p2: '#3b5bff' }, mode: 'system', hideAmounts: false, reviewCount: 0 });
		expect((await run(token, 'settings', 'setTheme', { p1: '#1E3A8A', p2: '#d49a1f' })).status).toBe(200);
		expect((await run(token, 'settings', 'setMode', { mode: 'dark' })).status).toBe(200);
		expect(await (await fetchGet(prefs, '/api/v1/prefs', token)).json()).toMatchObject({ theme: { p1: '#1e3a8a', p2: '#d49a1f' }, mode: 'dark' });
		expect((await fetchGet(prefs, '/api/v1/prefs')).status).toBe(401);
	});
});

describe('exporting from the phone', () => {
	it('hands over the Activity CSV with the same filters, and the full backup', async () => {
		const { signIn, env, fetchGet } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('Grab', 1890));
		await createManual(env.DB_FOR(1), spend('Netflix', 1598));
		const csv = await fetchGet(exportCsv, '/api/v1/export?q=grab', token);
		expect(csv.status).toBe(200);
		expect(csv.headers.get('content-type')).toContain('text/csv');
		const text = await csv.text();
		expect(text).toContain('Grab');
		expect(text).not.toContain('Netflix');
		const backup = await fetchGet(exportBackup, '/api/v1/export/backup', token);
		expect(backup.status).toBe(200);
		expect(backup.headers.get('content-disposition')).toMatch(/trail-backup-.*\.json/);
		expect(await backup.text()).toContain('Netflix');
	});

	it('never exports without a token, nor rows that belong to someone else', async () => {
		const { signIn, env, fetchGet } = await world();
		await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		await createManual(env.DB_FOR(1), spend('Owner Shop', 500));
		expect((await fetchGet(exportCsv, '/api/v1/export')).status).toBe(401);
		expect(await (await fetchGet(exportBackup, '/api/v1/export/backup', friend)).text()).not.toContain('Owner Shop');
	});
});

describe('sign-in, people and your data, from the phone', () => {
	it('turns the Monday email off, and adds and removes a rule', async () => {
		const { signIn, run, read } = await world();
		const token = await signIn('owner@example.test');
		expect((await read(token, 'settings')).digest).toBe(true);
		await run(token, 'settings', 'toggleDigest');
		expect((await read(token, 'settings')).digest).toBe(false);
		const cat = ((await read(token, 'settings')).categories as { id: number }[])[0].id;
		expect((await run(token, 'settings', 'addRule', { pattern: 'Grab', action: 'category', category_id: cat })).status).toBe(200);
		const rule = ((await read(token, 'settings')).rules as { id: number; pattern: string }[]).find((r) => r.pattern === 'Grab')!;
		expect((await run(token, 'settings', 'deleteRule', { id: rule.id })).status).toBe(200);
		expect(((await read(token, 'settings')).rules as { pattern: string }[]).some((r) => r.pattern === 'Grab')).toBe(false);
	});

	it('lets only the host invite people', async () => {
		const { signIn, run, read } = await world();
		const owner = await signIn('owner@example.test');
		expect((await run(owner, 'settings', 'invite', { email: 'friend@example.test' })).status).toBe(200);
		const friend = await signIn('friend@example.test');
		expect((await read(friend, 'settings')).people).toBeNull();
		const res = await run(friend, 'settings', 'invite', { email: 'other@example.test' });
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: 'Only the host can invite people.' });
	});

	it("lets only the host remove a person, and nobody remove someone else's passkey", async () => {
		const { env, signIn, run, read } = await world();
		const owner = await signIn('owner@example.test');
		await run(owner, 'settings', 'invite', { email: 'friend@example.test' });
		const friend = await signIn('friend@example.test');
		const ownerId = (await env.DB.prepare(`SELECT id FROM users WHERE email = 'owner@example.test'`).first<{ id: number }>())!.id;
		await env.DB.prepare(`INSERT INTO passkeys (id, public_key, name, user_id) VALUES ('owner-key', 'x', 'Owner phone', ?)`).bind(ownerId).run();

		const remove = await run(friend, 'settings', 'removePerson', { email: 'owner@example.test' });
		expect(remove.status).toBe(403);
		expect(await remove.json()).toEqual({ error: 'Only the host can do that.' });
		expect((await run(friend, 'settings', 'removePerson', { email: 'friend@example.test' })).status).toBe(403);
		expect(await read(owner, 'settings')).toBeTruthy();

		await run(friend, 'settings', 'removePasskey', { id: 'owner-key' });
		expect(await env.DB.prepare(`SELECT id FROM passkeys WHERE id = 'owner-key'`).first()).toMatchObject({ id: 'owner-key' });
		// The owner can remove their own.
		await run(owner, 'settings', 'removePasskey', { id: 'owner-key' });
		expect(await env.DB.prepare(`SELECT id FROM passkeys WHERE id = 'owner-key'`).first()).toBeNull();
	});

	it('emails a code to a new address before changing it', async () => {
		const { signIn, run, mail } = await world();
		const token = await signIn('owner@example.test');
		const asked = await run(token, 'settings', 'changeEmail', { email: 'new@example.test' });
		expect(await asked.json()).toEqual({ ok: true, emailSentTo: 'new@example.test' });
		const code = mail.filter((m) => m.to === 'new@example.test').at(-1)?.text.match(/\d{6}/)?.[0] ?? '';
		expect(code).toMatch(/^\d{6}$/);
		const wrong = await run(token, 'settings', 'changeEmail', { email: 'new@example.test', code: code === '000000' ? '111111' : '000000' });
		expect(wrong.status).toBe(400);
		expect((await run(token, 'settings', 'changeEmail', { email: 'new@example.test', code })).status).toBe(200);
	});

	it('signing out everywhere ends the phone token too', async () => {
		const { signIn, run } = await world();
		const token = await signIn('owner@example.test');
		expect((await run(token, 'settings', 'signOutEverywhere')).status).toBe(200);
		expect((await run(token, 'settings', 'toggleHide')).status).toBe(401);
	});

	it('deletes everything only when DELETE is typed', async () => {
		const { signIn, run, env } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('Shop', 500));
		const no = await run(token, 'settings', 'wipe', { confirm: 'delete it' });
		expect(no.status).toBe(400);
		expect(await no.json()).toEqual({ error: 'Type DELETE to confirm.' });
		let out: { wiped?: boolean } = {};
		for (let i = 0; i < 20 && !out.wiped; i++) out = await (await run(token, 'settings', 'wipe', { confirm: 'DELETE' })).json();
		expect(out.wiped).toBe(true);
		expect(await env.DB_FOR(1).prepare('SELECT COUNT(*)::int AS n FROM ledger').first<{ n: number }>()).toMatchObject({ n: 0 });
	});

	it('lets someone other than the host delete their own account, which ends their token', async () => {
		const { signIn, run, env } = await world();
		const owner = await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		expect((await run(owner, 'settings', 'deleteAccount', { confirm: 'DELETE' })).status).toBe(400);
		let out: { wiped?: boolean } = {};
		for (let i = 0; i < 20 && !out.wiped; i++) out = await (await run(friend, 'settings', 'deleteAccount', { confirm: 'DELETE' })).json();
		expect(out.wiped).toBe(true);
		expect((await run(friend, 'settings', 'toggleHide')).status).toBe(401);
	});
});

describe('the AI, filling categories, stored emails and statements', () => {
	it('fills categories from known shops and says whether more is left', async () => {
		const { signIn, run, env } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('NTUC FairPrice', 1200));
		const res = await run(token, 'settings', 'fillCategories');
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ ok: true, more: false });
	});

	it('runs the AI guess as the website does, and says so when there is no AI', async () => {
		const { signIn, run } = await world();
		const token = await signIn('owner@example.test');
		const res = await run(token, 'review', 'sortGuess');
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: 'AI guesses are not available here.' });
	});

	it('re-reads only a transaction that has its email', async () => {
		const { signIn, run, env } = await world();
		const token = await signIn('owner@example.test');
		const id = await createManual(env.DB_FOR(1), spend('Shop', 500));
		const res = await run(token, 'review', 'reread', { id });
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'original email not available' });
	});

	it('shows the words of the original email, to its owner only', async () => {
		const { signIn, fetchGet, env } = await world();
		const owner = await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		const db = env.DB_FOR(1);
		const id = await createManual(db, spend('Shop', 500));
		const raw = 'From: alerts@bank.test\r\nSubject: Card alert\r\nContent-Type: text/plain\r\n\r\nYou spent SGD 5.00 at Shop.';
		await env.RAW.put('raw:1', raw);
		const email = await db
			.prepare(
				`INSERT INTO raw_emails (gmail_id, body_sha256, subject, from_address, received_at, raw_ref) VALUES ('g1', 'h', 'Card alert', 'alerts@bank.test', '2026-12-01T00:00:00.000Z', 'raw:1') RETURNING id`
			)
			.first<{ id: number }>();
		await db.prepare('UPDATE transactions SET raw_email_id = ? WHERE id = ?').bind(email!.id, id).run();
		const path = `/api/v1/transactions/${id}/email`;
		const mine = await fetchGet(emailRead, path, owner, { id: String(id) });
		expect(mine.status).toBe(200);
		expect(await mine.json()).toMatchObject({ subject: 'Card alert', from: 'alerts@bank.test', text: 'You spent SGD 5.00 at Shop.' });
		expect((await fetchGet(emailRead, path, friend, { id: String(id) })).status).toBe(404);
		expect((await fetchGet(emailRead, path, undefined, { id: String(id) })).status).toBe(401);
	});

	it('takes a statement as a file, and answers in words when it is not one', async () => {
		const { signIn, upload, fetchGet, send } = await world();
		const token = await signIn('owner@example.test');
		const none = await upload(token, new FormData());
		expect(none.status).toBe(400);
		expect(await none.json()).toEqual({ error: 'Choose a statement PDF.' });
		const old = await fetchGet(importRead, '/api/v1/import?id=00000000-0000-0000-0000-000000000000', token);
		expect(old.status).toBe(404);
		const confirm = await send(importPost, '/api/v1/import/confirm', token, { action: 'confirm' }, { id: '00000000-0000-0000-0000-000000000000', row: [0] });
		expect(confirm.status).toBe(400);
		expect(await confirm.json()).toEqual({ error: 'That upload has expired. Upload the statement again.' });
		expect((await send(importPost, '/api/v1/import/nope', token, { action: 'nope' }, {})).status).toBe(404);
	});

	it("imports a statement sent as the PDF itself, which the site's cross-site check lets through", async () => {
		const { signIn, upload, fetchGet, send } = await world();
		const token = await signIn('owner@example.test');
		const up = await upload(token, new TextEncoder().encode('%PDF-1.4 made up'));
		expect(up.status).toBe(200);
		const { id } = (await up.json()) as { id: string };
		const { preview } = (await (await fetchGet(importRead, `/api/v1/import?id=${id}`, token)).json()) as { preview: { rows: { i: number; status: string }[] } };
		expect(preview.rows.map((r) => r.status)).toEqual(['new', 'new']);
		const done = await send(importPost, '/api/v1/import/confirm', token, { action: 'confirm' }, { id, row: [0, 1] });
		expect(await done.json()).toEqual({ ok: true, done: 2 });
		// Too big is refused, and an empty body is not a statement.
		expect((await upload(token, new Uint8Array(8_600_000))).status).toBe(413);
		expect((await upload(token, new Uint8Array(0))).status).toBe(400);
	});
});

describe('passkeys from the phone', () => {
	// A made-up signing fingerprint for the Android app, and the origin Android signs with for it.
	const CERT = 'AB:'.repeat(31) + 'AB';
	const ANDROID = `android:apk-key-hash:${b64url.encode(new Uint8Array(32).fill(0xab))}`;
	const enc = new TextEncoder();
	const sha = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

	/** A device: a key pair, made the way a phone's authenticator makes one. */
	async function device() {
		const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
		const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
		return { pair, publicKey: b64url.encode(spki), id: b64url.encode(crypto.getRandomValues(new Uint8Array(16))) };
	}
	const clientData = (type: string, challenge: string, origin: string) => b64url.encode(enc.encode(JSON.stringify({ type, challenge, origin })));
	/** WebCrypto signs as r||s; an authenticator sends DER, as the server expects. */
	function der(raw: Uint8Array) {
		const int = (v: Uint8Array) => {
			let i = 0;
			while (i < v.length - 1 && v[i] === 0) i++;
			const t = v.subarray(i);
			return t[0] & 0x80 ? [0x02, t.length + 1, 0, ...t] : [0x02, t.length, ...t];
		};
		const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
		return new Uint8Array([0x30, body.length, ...body]);
	}
	async function assertion(d: Awaited<ReturnType<typeof device>>, challenge: string, origin: string) {
		const auth = new Uint8Array(37);
		auth.set(await sha(enc.encode('trail.test')));
		auth[32] = 0x05; // someone was there, and was checked
		const clientDataJSON = clientData('webauthn.get', challenge, origin);
		const signed = new Uint8Array([...auth, ...(await sha(new Uint8Array(b64url.decode(clientDataJSON))))]);
		const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, d.pair.privateKey, signed));
		return { id: d.id, clientDataJSON, authenticatorData: b64url.encode(auth), signature: b64url.encode(der(raw)) };
	}

	it('adds a passkey made in the Android app, and signs in with it for a token', async () => {
		const { signIn, send, fetchGet, env } = await world();
		Object.assign(env, { ANDROID_CERT_SHA256: CERT });
		const token = await signIn('owner@example.test');
		const d = await device();

		const opts = (await (await fetchGet(passkeyOptions, '/api/v1/passkeys', token)).json()) as { challenge: string; rpId: string; exclude: string[] };
		expect(opts.rpId).toBe('trail.test');
		expect(opts.exclude).toEqual([]);
		const add = await send(passkeyAdd, '/api/v1/passkeys', token, {}, { id: d.id, clientDataJSON: clientData('webauthn.create', opts.challenge, ANDROID), publicKey: d.publicKey, alg: -7, name: 'Android phone' });
		expect(add.status).toBe(200);

		const ask = (await (await fetchGet(passkeyChallenge, '/api/v1/auth/passkey')).json()) as { challenge: string };
		const res = await send(passkeyLogin, '/api/v1/auth/passkey', undefined, {}, await assertion(d, ask.challenge, ANDROID));
		expect(res.status).toBe(200);
		const { token: fresh } = (await res.json()) as { token: string };
		expect((await fetchGet(prefs, '/api/v1/prefs', fresh)).status).toBe(200);
	});

	it('refuses an Android app it was not told about, and any other origin', async () => {
		const { signIn, send, fetchGet, env } = await world();
		const token = await signIn('owner@example.test');
		const d = await device();
		// No fingerprint set: the Android origin is just another stranger.
		const opts = (await (await fetchGet(passkeyOptions, '/api/v1/passkeys', token)).json()) as { challenge: string };
		const add = await send(passkeyAdd, '/api/v1/passkeys', token, {}, { id: d.id, clientDataJSON: clientData('webauthn.create', opts.challenge, ANDROID), publicKey: d.publicKey, alg: -7 });
		expect(add.status).toBe(400);
		expect(await add.json()).toEqual({ error: 'That took too long. Try again.' });

		Object.assign(env, { ANDROID_CERT_SHA256: CERT });
		const again = (await (await fetchGet(passkeyOptions, '/api/v1/passkeys', token)).json()) as { challenge: string };
		expect((await send(passkeyAdd, '/api/v1/passkeys', token, {}, { id: d.id, clientDataJSON: clientData('webauthn.create', again.challenge, 'https://trail.test'), publicKey: d.publicKey, alg: -7 })).status).toBe(200);
		const ask = (await (await fetchGet(passkeyChallenge, '/api/v1/auth/passkey')).json()) as { challenge: string };
		const bad = await send(passkeyLogin, '/api/v1/auth/passkey', undefined, {}, await assertion(d, ask.challenge, 'https://elsewhere.test'));
		expect(bad.status).toBe(401);
		expect(await bad.json()).toEqual({ error: 'That did not work. Sign in with an emailed code.' });
	});

	it('needs to be signed in to add one', async () => {
		const { fetchGet, send } = await world();
		expect((await fetchGet(passkeyOptions, '/api/v1/passkeys')).status).toBe(401);
		expect((await send(passkeyAdd, '/api/v1/passkeys', undefined, {}, {})).status).toBe(401);
	});

	it('serves the app-link files only once the apps are set, signed out', async () => {
		const { fetchGet, env } = await world();
		const aasa = (path: string) => fetchGet(appleFile, path);
		await expect(aasa('/.well-known/apple-app-site-association')).rejects.toMatchObject({ status: 404 });
		Object.assign(env, { APPLE_APP_ID: 'ABCDE12345.gripe.trail', ANDROID_PACKAGE: 'gripe.trail', ANDROID_CERT_SHA256: CERT });
		expect(await (await aasa('/.well-known/apple-app-site-association')).json()).toEqual({ webcredentials: { apps: ['ABCDE12345.gripe.trail'] } });
		const links = (await (await fetchGet(androidFile, '/.well-known/assetlinks.json')).json()) as { target: { package_name: string; sha256_cert_fingerprints: string[] } }[];
		expect(links[0].target).toEqual({ namespace: 'android_app', package_name: 'gripe.trail', sha256_cert_fingerprints: [CERT] });
	});
});
