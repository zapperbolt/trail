import { afterEach, describe, expect, it } from 'vitest';
import { closeTestDbs, pgTestDb } from '$lib/server/pgtest';
import { GET } from './+server';

afterEach(closeTestDbs);

describe('asking to sign in with a passkey', () => {
	it('hands out a challenge and nothing about whose passkeys exist', async () => {
		const t = await pgTestDb();
		await t.directory.prepare("INSERT INTO users (email, inbox) VALUES ('a@example.test', 'in-a@example.test')").run();
		await t.directory.prepare("INSERT INTO passkeys (id, public_key, name, user_id) VALUES ('made-up-credential-id', 'x', 'Phone', 1)").run();
		const res = (await GET({ platform: { env: { DB: t.directory, SESSION_SECRET: 's' } }, url: new URL('https://trail.test/login/passkey') } as never)) as Response;
		const body = await res.text();
		expect(JSON.parse(body)).toMatchObject({ rpId: 'trail.test' });
		expect(JSON.parse(body).challenge).toBeTruthy();
		expect(body).not.toContain('made-up-credential-id');
	});
});
