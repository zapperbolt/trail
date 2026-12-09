import { describe, expect, it, vi } from 'vitest';
import { handle } from './hooks.server';
import { createSession, SESSION_COOKIE } from './lib/server/session';

// No network: the database is built from DATABASE_URL, but never called here.
vi.mock('./lib/server/neon', () => ({ neonExec: () => async () => [] }));

describe('handle', () => {
	it('gives a signed-out page the database too', async () => {
		let seen: Record<string, unknown> | undefined;
		const event = {
			platform: { env: { DATABASE_URL: 'postgres://test', SESSION_SECRET: 's' } as Record<string, unknown> },
			cookies: { get: () => undefined },
			url: new URL('https://trail.test/login'),
			locals: {}
		};
		await handle({
			event,
			resolve: async (e: typeof event) => {
				seen = e.platform.env;
				return new Response('');
			}
		} as never);
		expect(seen?.DB).toBeDefined();
		expect(typeof seen?.DB_FOR).toBe('function');
	});
});

describe('handle, when the database fails', () => {
	const failing = (name: string) => {
		const db = {
			prepare: () => {
				throw Object.assign(new Error('connect ETIMEDOUT 10.0.0.1 secret-host'), { name });
			}
		};
		return { DB: db, DB_FOR: () => db, SESSION_SECRET: 's' } as Record<string, unknown>;
	};
	const request = async (env: Record<string, unknown>, userId: number) => {
		const token = await createSession('s', userId);
		const event = {
			platform: { env },
			cookies: { get: (k: string) => (k === SESSION_COOKIE ? token : undefined), set: () => {} },
			url: new URL('https://trail.test/'),
			locals: {}
		};
		let resolved = false;
		const res = await Promise.resolve(
			handle({
				event,
				resolve: async () => {
					resolved = true;
					return new Response('page');
				}
			} as never)
		).catch((e: unknown) => e);
		return { res, resolved };
	};

	it('says the database is unreachable instead of signing the person out', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { res, resolved } = await request(failing('NeonDbError'), 9101);
		expect(resolved).toBe(false);
		expect(res).toBeInstanceOf(Response);
		const r = res as Response;
		expect(r.status).toBe(503);
		expect(await r.text()).toBe("Trail can't reach its database right now. Try again in a minute.");
		expect(r.headers.get('cache-control')).toBe('no-store');
		// The kind only: messages can carry hosts or values.
		expect(errors).toHaveBeenCalledWith('[db] unavailable', { kind: 'NeonDbError' });
		expect(JSON.stringify(errors.mock.calls)).not.toMatch(/secret-host/);
		errors.mockRestore();
	});

	it('an unsafe database role gets the same answer', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { res } = await request(failing('UnsafeDatabaseRole'), 9102);
		expect((res as Response).status).toBe(503);
		expect(errors).toHaveBeenCalledWith('[db] unavailable', { kind: 'UnsafeDatabaseRole' });
		errors.mockRestore();
	});

	it('a session from before "sign out everywhere" is signed out', async () => {
		const user = { id: 9104, email: 'a@x.test', inbox: 'i@x.test', is_admin: 0, created_at: '', raw_prefix: null, session_epoch: 1 };
		const db = { prepare: () => ({ bind: () => ({ first: async () => user }) }) };
		const { res, resolved } = await request({ DB: db, DB_FOR: () => db, SESSION_SECRET: 's' }, 9104);
		expect(resolved).toBe(false);
		expect(res).toMatchObject({ status: 303, location: '/login' });
	});

	it('an account that is gone still signs out', async () => {
		const db = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
		const { res, resolved } = await request({ DB: db, DB_FOR: () => db, SESSION_SECRET: 's' }, 9103);
		expect(resolved).toBe(false);
		expect(res).toMatchObject({ status: 303, location: '/login' });
	});
});

describe('handle, for the phone app (/api/)', () => {
	const user = { id: 9201, email: 'a@x.test', inbox: 'i@x.test', is_admin: 0, created_at: '', raw_prefix: null, session_epoch: 2 };
	const db = { prepare: () => ({ bind: () => ({ first: async () => user }), first: async () => null }) };
	const env = () => ({ DB: db, DB_FOR: () => db, RAW: {}, SESSION_SECRET: 's' }) as Record<string, unknown>;
	const request = async (path: string, opts: { bearer?: string; cookie?: string } = {}) => {
		const url = new URL(`https://trail.test${path}`);
		const event = {
			platform: { env: env() },
			request: new Request(url, { headers: opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {} }),
			cookies: { get: (k: string) => (k === SESSION_COOKIE ? opts.cookie : undefined), set: () => {} },
			url,
			locals: {} as { user?: { id: number } | null }
		};
		let resolved = false;
		const res = await Promise.resolve(
			handle({
				event,
				resolve: async () => {
					resolved = true;
					return new Response('ok');
				}
			} as never)
		).catch((e: unknown) => e);
		return { res, resolved, event };
	};
	const DAY = 86_400_000;

	it('answers 401 in JSON with no token, and does not send the app to a sign-in page', async () => {
		const { res, resolved } = await request('/api/v1/home');
		expect(resolved).toBe(false);
		expect(res).toBeInstanceOf(Response);
		expect((res as Response).status).toBe(401);
		expect((res as Response).headers.get('cache-control')).toBe('no-store');
		expect(await (res as Response).json()).toHaveProperty('error');
	});

	it('lets a good token through as that person', async () => {
		const { res, resolved, event } = await request('/api/v1/home', { bearer: await createSession('s', 9201, Date.now(), 2) });
		expect(resolved).toBe(true);
		expect((res as Response).status).toBe(200);
		expect(event.locals.user).toMatchObject({ id: 9201 });
		// A fresh token is not swapped for a new one.
		expect((res as Response).headers.get('x-trail-token')).toBeNull();
	});

	it('does not take the browser cookie on /api/', async () => {
		const { res, resolved } = await request('/api/v1/home', { cookie: await createSession('s', 9201, Date.now(), 2) });
		expect(resolved).toBe(false);
		expect((res as Response).status).toBe(401);
	});

	it('does not take a token on a page: pages still need the cookie', async () => {
		const { res, resolved } = await request('/', { bearer: await createSession('s', 9201, Date.now(), 2) });
		expect(resolved).toBe(false);
		expect(res).toMatchObject({ status: 303, location: '/login' });
	});

	it('refuses a token from before "sign out everywhere"', async () => {
		const { res, resolved } = await request('/api/v1/home', { bearer: await createSession('s', 9201, Date.now(), 1) });
		expect(resolved).toBe(false);
		expect((res as Response).status).toBe(401);
	});

	it('refuses a token signed with another secret', async () => {
		const { res, resolved } = await request('/api/v1/home', { bearer: await createSession('other', 9201, Date.now(), 2) });
		expect(resolved).toBe(false);
		expect((res as Response).status).toBe(401);
	});

	it('lets the two sign-in routes through with no token', async () => {
		expect((await request('/api/v1/auth/code')).resolved).toBe(true);
		expect((await request('/api/v1/auth/verify')).resolved).toBe(true);
		expect((await request('/api/v1/auth/other')).resolved).toBe(false);
	});

	it('hands back a new token once the old one is over a week old, so a phone in use stays signed in', async () => {
		const old = await createSession('s', 9201, Date.now() - 8 * DAY, 2);
		const { res } = await request('/api/v1/home', { bearer: old });
		const fresh = (res as Response).headers.get('x-trail-token');
		expect(fresh).toBeTruthy();
		expect(fresh).not.toBe(old);
	});
});
