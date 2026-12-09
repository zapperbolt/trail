import { afterEach, describe, expect, it } from 'vitest';
import { handle } from '../../../hooks.server';
import { createManual, currentMonth } from '$lib/server/ledger';
import { closeTestDbs, pgTestDb } from '$lib/server/pgtest';
import { verifySession } from '$lib/server/session';
import { invite, type BaseEnv } from '$lib/server/tenant';
import { testKv } from '$lib/server/testdb';
import { POST as askCode } from './auth/code/+server';
import { POST as verify } from './auth/verify/+server';
import { GET as home } from './home/+server';
import { GET as screen } from './screens/[screen]/+server';
import { GET as transaction } from './transactions/[id]/+server';
import { GET as transactions } from './transactions/+server';

afterEach(closeTestDbs);

// Every address and value here is made up.
const SECRET = 'test-secret';
const IP = '203.0.113.5';
// A route handler, whichever route it is: the tests build its event by hand.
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
		SESSION_SECRET: SECRET,
		SEND_MAIL: async (m: { to: string; subject: string; text: string }) => void mail.push(m)
	} satisfies BaseEnv & Record<string, unknown>;
	const codeFor = (to: string) => mail.filter((m) => m.to === to).at(-1)?.text.match(/\d{6}/)?.[0] ?? '';
	const post = (fn: Route, path: string, body: unknown) =>
		fn({
			request: new Request(`https://trail.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
			platform: { env },
			getClientAddress: () => IP
		} as never) as Promise<Response>;
	/** Ask for a code and trade it for a token, as the phone does. */
	const signIn = async (email: string) => {
		await post(askCode, '/api/v1/auth/code', { email });
		const res = await post(verify, '/api/v1/auth/verify', { email, code: codeFor(email) });
		return ((await res.json()) as { token: string }).token;
	};
	/** A whole request: through the hook, then to the route. */
	const get = async (fn: Route, path: string, token?: string, params: Record<string, string> = {}) => {
		const url = new URL(`https://trail.test${path}`);
		const event = {
			platform: { env } as { env: Record<string, unknown> },
			request: new Request(url, { headers: token ? { authorization: `Bearer ${token}` } : {} }),
			cookies: { get: () => undefined, set: () => {} },
			url,
			params,
			locals: {}
		};
		return (await handle({ event, resolve: (e: typeof event) => fn(e as never) } as never)) as Response;
	};
	return { env, t, mail, codeFor, post, signIn, get };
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

describe('signing in from the phone', () => {
	it('emails a code, and the code is traded for a token that says who it is', async () => {
		const { post, codeFor, env } = await world();
		const asked = await post(askCode, '/api/v1/auth/code', { email: 'Owner@example.test' });
		expect(asked.status).toBe(200);
		expect(await asked.json()).toEqual({ sent: true });
		const res = await post(verify, '/api/v1/auth/verify', { email: 'owner@example.test', code: codeFor('owner@example.test') });
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		const { token } = (await res.json()) as { token: string };
		expect(await verifySession(SECRET, token)).toMatchObject({ userId: 1 });
		// The same lock as the web: nothing is left counted against this address after a good code.
		expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM auth_limits WHERE key = 'lock:${IP}'`).first<{ n: number }>())?.n).toBe(0);
	});

	it('gives a stranger the same answer and no email', async () => {
		const { post, mail } = await world();
		const res = await post(askCode, '/api/v1/auth/code', { email: 'stranger@example.test' });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ sent: true });
		expect(mail).toHaveLength(0);
	});

	it('refuses a wrong code and hands out no token', async () => {
		const { post } = await world();
		await post(askCode, '/api/v1/auth/code', { email: 'owner@example.test' });
		const res = await post(verify, '/api/v1/auth/verify', { email: 'owner@example.test', code: '000000' });
		expect(res.status).toBe(401);
		expect(await res.json()).not.toHaveProperty('token');
	});

	it('locks an address out after five wrong codes, even with the right one', async () => {
		const { post, codeFor } = await world();
		await post(askCode, '/api/v1/auth/code', { email: 'owner@example.test' });
		for (let i = 0; i < 5; i++) await post(verify, '/api/v1/auth/verify', { email: 'owner@example.test', code: '000000' });
		const res = await post(verify, '/api/v1/auth/verify', { email: 'owner@example.test', code: codeFor('owner@example.test') });
		expect(res.status).toBe(429);
		expect(await res.json()).not.toHaveProperty('token');
	});

	it('says so when the body is not what it expects', async () => {
		const { post } = await world();
		expect((await post(askCode, '/api/v1/auth/code', { email: 'not-an-email' })).status).toBe(400);
		expect((await post(askCode, '/api/v1/auth/code', 'not json')).status).toBe(400);
		expect((await post(verify, '/api/v1/auth/verify', '[1]')).status).toBe(401);
	});
});

describe('reading from the phone', () => {
	it('turns away a request with no token, in JSON', async () => {
		const { get } = await world();
		const res = await get(home, '/api/v1/home');
		expect(res.status).toBe(401);
		expect(await res.json()).toHaveProperty('error');
	});

	it('shows Home with the month, its name and the figures', async () => {
		const { get, signIn, env } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('Shop', 1250));
		const res = await get(home, '/api/v1/home', token);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		const data = (await res.json()) as Record<string, any>;
		expect(data.month).toBe(currentMonth());
		expect(typeof data.label).toBe('string');
		expect(data.reviewCount).toBe(0);
		expect(data.summary).toMatchObject([{ currency: 'SGD', spend: 1250 }]);
		expect(data.recent).toMatchObject([{ counterparty: 'Shop', amount_minor: 1250 }]);
	});

	it("never shows one person another person's transactions", async () => {
		const { get, signIn, env } = await world();
		const owner = await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		await createManual(env.DB_FOR(1), spend('Owner Shop', 500));
		await createManual(env.DB_FOR(2), spend('Friend Shop', 700));

		const mine = (await (await get(transactions, '/api/v1/transactions', owner)).json()) as { rows: { counterparty: string }[] };
		const theirs = (await (await get(transactions, '/api/v1/transactions', friend)).json()) as { rows: { counterparty: string }[] };
		expect(mine.rows.map((r) => r.counterparty)).toEqual(['Owner Shop']);
		expect(theirs.rows.map((r) => r.counterparty)).toEqual(['Friend Shop']);
		const theirHome = (await (await get(home, '/api/v1/home', friend)).json()) as { summary: { spend: number }[] };
		expect(theirHome.summary).toMatchObject([{ spend: 700 }]);
	});

	it('searches Activity by name', async () => {
		const { get, signIn, env } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('Grab', 1890));
		await createManual(env.DB_FOR(1), spend('Netflix', 1598));
		const data = (await (await get(transactions, '/api/v1/transactions?q=grab', token)).json()) as Record<string, any>;
		expect(data.rows.map((r: { counterparty: string }) => r.counterparty)).toEqual(['Grab']);
		expect(data.capped).toBe(false);
		expect(data.month).toBe(currentMonth());
		expect(typeof data.label).toBe('string');
	});
});

describe('every other screen, from the phone', () => {
	const SCREENS = {
		calendar: ['days', 'spend', 'label'],
		insights: ['trend', 'merchants', 'lines', 'label'],
		budgets: ['rows', 'goals', 'label'],
		accounts: ['accounts', 'total'],
		subscriptions: ['items', 'monthly'],
		review: ['rows', 'matches', 'sort'],
		settings: ['me', 'categories'],
		add: ['categories', 'accounts']
	};

	it('reads each screen with what its web page loads, and the "to check" count', async () => {
		const { get, signIn, env } = await world();
		const token = await signIn('owner@example.test');
		await createManual(env.DB_FOR(1), spend('Shop', 1250));
		for (const [name, keys] of Object.entries(SCREENS)) {
			const res = await get(screen, `/api/v1/screens/${name}`, token, { screen: name });
			expect(res.status, name).toBe(200);
			const data = (await res.json()) as Record<string, unknown>;
			for (const k of keys) expect(data, `${name}.${k}`).toHaveProperty(k);
			expect(data.reviewCount, name).toBe(0);
		}
	});

	it('knows only the screens it lists', async () => {
		const { get, signIn } = await world();
		const token = await signIn('owner@example.test');
		for (const name of ['sort', 'import', 'toString', '__proto__', 'login']) {
			expect((await get(screen, `/api/v1/screens/${name}`, token, { screen: name })).status, name).toBe(404);
		}
	});

	it('shows one transaction, and never one that belongs to someone else', async () => {
		const { get, signIn, env } = await world();
		const owner = await signIn('owner@example.test');
		await invite(env, 'friend@example.test');
		const friend = await signIn('friend@example.test');
		const rowId = await createManual(env.DB_FOR(1), spend('Owner Shop', 500));

		const mine = await get(transaction, `/api/v1/transactions/${rowId}`, owner, { id: String(rowId) });
		expect(mine.status).toBe(200);
		expect(await mine.json()).toMatchObject({ row: { id: rowId, counterparty: 'Owner Shop' } });
		const theirs = await get(transaction, `/api/v1/transactions/${rowId}`, friend, { id: String(rowId) });
		expect(theirs.status).toBe(404);
		expect(await theirs.json()).toEqual({ error: 'Not found.' });
		expect((await get(transaction, '/api/v1/transactions/abc', owner, { id: 'abc' })).status).toBe(404);
	});
});
