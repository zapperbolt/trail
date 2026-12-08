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
