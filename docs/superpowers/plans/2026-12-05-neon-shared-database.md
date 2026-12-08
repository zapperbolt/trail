# Shared Neon Database Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Trail from one D1 database per person (`DB`, `DB1`–`DB9`, so at most 10 accounts) to one shared Neon Postgres database where every row carries `user_id`, so the number of accounts is no longer tied to deploy-time bindings.

**Architecture:** A small adapter (`src/lib/server/pg.ts`) gives Postgres the same `prepare().bind().first()/all()/run()` and `batch()` shape the app already uses on D1, so the ~190 query call sites keep their shape and only their SQL dialect changes. Isolation is enforced by Postgres row-level security: each request from a signed-in person runs `set_config('app.user_id', <id>, true)` in the same transaction as its query. Every per-person table has `user_id DEFAULT app_user()` and a policy `user_id = app_user()`, so existing `SELECT`/`INSERT`/`DELETE` statements need no `WHERE user_id = ?`. The directory tables (`users`, `invites`, `login_codes`, `passkeys`) have no RLS and are reached through a connection that sets no user.

**Tech Stack:** SvelteKit on Cloudflare Workers, `@neondatabase/serverless` (HTTP driver, `neon()` + `transaction()`), Neon Postgres 17 in `aws-ap-southeast-1` (Singapore, next to the owner and the existing Smart Placement), `@electric-sql/pglite` for in-process Postgres in vitest, `pg` for the Node migration and copy scripts.

**Spec:** No separate spec. The requirements come from the 2026-12-05 conversation: the boss asked to replace D1 with Neon so Trail can take more users. Today's code (commit `56925bf`) is the reference for behavior that must not change.

## Global Constraints

- Every existing behavior and all 140 existing tests keep passing, now against Postgres (PGlite) instead of `node:sqlite`.
- One person can never read or change another person's rows. Enforced in the database (RLS), not only in app code.
- The app connects as a non-owner role `trail_app` (no `BYPASSRLS`). Migrations and the data copy run as the Neon owner role. Two URLs: `DATABASE_URL` (Worker secret, `trail_app`) and `MIGRATE_URL` (local shell only, owner).
- Money stays `INTEGER`/`BIGINT` minor units. Timestamps stay ISO `TEXT` exactly as today: no change to date handling in TypeScript.
- Values come back to TypeScript as today: `int8`/`numeric` → `number`, `bool` → `1`/`0`.
- The owner (today's `db_slot = 0`, user id 1) keeps their existing row ids, so their links and bookmarks keep working.
- Raw email bodies stay in KV (`RAW`). Key prefixes do not change: the owner unprefixed, everyone else `u<id>:`.
- No new account limit from slots. Invites are capped by a `MAX_USERS` var in `wrangler.jsonc`, set to `"100"`.
- Nothing is deleted from D1 during this work. The 10 D1 databases stay untouched for 30 days after cutover as the rollback copy.

## Review Focus

1. **Views leaking across people.** A plain Postgres view runs with its owner's rights and skips RLS. `ledger` and `ledger_parts` must be `WITH (security_invoker = true)`. Test: person 2 selecting from `ledger` sees none of person 1's rows (Task 2).
2. **Directory connection touching per-person tables.** With no `app.user_id`, reads must return nothing and writes must fail, never default to some user. Test: directory `SELECT count(*) FROM transactions` = 0, and an `INSERT INTO categories` fails (Task 2).
3. **`NULL` ordering changed.** SQLite sorts `NULL` first in `ASC`, Postgres last. Any `ORDER BY` on a nullable column (`occurred_at` fallbacks, `nickname`, `target_date`) can silently reorder lists. Test: goals with and without `target_date` keep today's order (Task 4).
4. **Placeholder numbering.** SQLite gives a bare `?` after `?3` the number 4. Getting this wrong binds the wrong values without any error. Test: `translatePlaceholders` cases in Task 1.
5. **Cross-person foreign keys.** RLS does not stop an `INSERT` from pointing at another person's `category_id`. Composite foreign keys `(user_id, category_id)` do. Test: person 2 inserting a transaction with person 1's category id fails (Task 2).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/server/pg.ts` (create) | Placeholder translation, value coercion, the D1-shaped adapter over an `Exec` function |
| `src/lib/server/neon.ts` (create) | `neonExec(url)`: the production `Exec` over Neon's HTTP driver |
| `src/lib/server/database.ts` (create) | `withDatabase(env)`: builds `DB` (directory) and `DB_FOR(id)` from `DATABASE_URL` |
| `src/lib/server/pgtest.ts` (create) | `pgTestDb()`: PGlite with all `pg/migrations` applied, same `Exec` shape. Tests only |
| `pg/migrations/0001_baseline.sql` (create) | The schema as it stands after D1 migration `0010_cash.sql`, plus `user_id`, RLS, roles, seed function |
| `scripts/pg-migrate.mjs` (create) | Applies `pg/migrations/*.sql` in order, recorded in `schema_migrations` |
| `scripts/d1-to-neon.mjs` (create) | Copies every D1 database into Neon with id offsets. Safe to run again |
| `src/lib/server/tenant.ts` (modify) | Drop slots. `tenantEnv` uses `DB_FOR`. Accounts seeded on creation. Invite cap from `MAX_USERS` |
| `src/hooks.server.ts`, `worker/index.ts`, `src/app.d.ts` (modify) | Wire `withDatabase` into fetch, email and cron |
| `src/lib/server/ledger.ts`, `statement-import.ts`, `maintenance.ts`, `ingest.ts`, `email-inbound.ts`, `src/routes/settings/passkey/+server.ts` (modify) | SQLite → Postgres dialect |
| `src/lib/server/testdb.ts` (modify, then delete) | Replaced by `pgtest.ts` in Task 4 |
| `wrangler.jsonc`, `wrangler.adapter.jsonc`, `package.json` (modify) | Remove D1 bindings, add `MAX_USERS`, new scripts and dependencies |
| `docs/neon-cutover.md` (create) | The human runbook for Neon setup, cutover and rollback |

---

### Task 1: D1-shaped adapter over Postgres

**Files:**
- Create: `src/lib/server/pg.ts`, `src/lib/server/neon.ts`
- Test: `src/lib/server/pg.test.ts`
- Modify: `package.json` (dependency `@neondatabase/serverless`)

**Interfaces:**
- Produces:
  - `translatePlaceholders(sql: string): string`: `?NNN` → `$NNN`. A bare `?` → `$(highest number so far + 1)`. Nothing inside `'…'` literals is touched (`''` is an escaped quote).
  - `interface PgField { name: string; dataTypeID: number }`
  - `interface PgResult { rows: Record<string, unknown>[]; fields: PgField[]; rowCount: number | null }`
  - `type Exec = (statements: { text: string; params: unknown[] }[], userId: number | null) => Promise<PgResult[]>`. One call is one transaction. When `userId` is not null, the executor first runs `SELECT set_config('app.user_id', $1, true)` in that same transaction. Its result is not returned.
  - `coerceRow(row: Record<string, unknown>, fields: PgField[]): Record<string, unknown>`: OIDs 20 and 1700 → `Number(v)`, OID 16 → `v ? 1 : 0`. `null` stays `null`.
  - `pgDb(exec: Exec, userId: number | null): D1Database` (cast, like `testdb.ts` does). `prepare(sql).bind(...args)` with `undefined` → `null`. `first<T>(col?)` gives the first coerced row or `null` (or that column). `all<T>()` gives `{ results }`. `run()` gives `{ meta: { changes: rowCount ?? 0 } }`. `batch(stmts)` makes one `exec` call with all of them and returns `{ results }[]`.
  - `neonExec(url: string): Exec` in `neon.ts`: `neon(url, { fullResults: true })`, then always `sql.transaction([...])`, prepending the `set_config` query when `userId !== null` and dropping its result.

- [x] **Step 1: Install the driver**

Run: `npm i @neondatabase/serverless`
Expected: added to `dependencies`.

- [x] **Step 2: Write the failing tests**

```ts
// src/lib/server/pg.test.ts
import { describe, expect, it } from 'vitest';
import { coerceRow, pgDb, translatePlaceholders, type Exec } from './pg';

describe('translatePlaceholders', () => {
	it('numbers bare ? in order', () => expect(translatePlaceholders('a = ? AND b = ?')).toBe('a = $1 AND b = $2'));
	it('keeps explicit numbers', () => expect(translatePlaceholders('x = ?2 OR y = ?1')).toBe('x = $2 OR y = $1'));
	it('a bare ? after ?3 is 4', () => expect(translatePlaceholders('?3, ?, ?1')).toBe('$3, $4, $1'));
	it('ignores ? inside literals', () => expect(translatePlaceholders("x LIKE 'what?' AND y = ?")).toBe("x LIKE 'what?' AND y = $1"));
	it('handles escaped quotes', () => expect(translatePlaceholders("x = 'it''s?' AND y = ?")).toBe("x = 'it''s?' AND y = $1"));
});

describe('coerceRow', () => {
	it('turns int8, numeric and bool into numbers', () =>
		expect(coerceRow({ a: '12', b: '3.5', c: true, d: null, e: 'x' }, [
			{ name: 'a', dataTypeID: 20 }, { name: 'b', dataTypeID: 1700 }, { name: 'c', dataTypeID: 16 }, { name: 'd', dataTypeID: 20 }, { name: 'e', dataTypeID: 25 }
		])).toEqual({ a: 12, b: 3.5, c: 1, d: null, e: 'x' }));
});

describe('pgDb', () => {
	const calls: Parameters<Exec>[] = [];
	const exec: Exec = async (stmts, userId) => {
		calls.push([stmts, userId]);
		return stmts.map(() => ({ rows: [{ n: '2' }], fields: [{ name: 'n', dataTypeID: 20 }], rowCount: 1 }));
	};
	it('sends translated SQL, user id and null for undefined', async () => {
		const row = await pgDb(exec, 7).prepare('SELECT ? AS n, ?').bind(1, undefined).first<{ n: number }>();
		expect(row).toEqual({ n: 2 });
		expect(calls.at(-1)).toEqual([[{ text: 'SELECT $1 AS n, $2', params: [1, null] }], 7]);
	});
	it('run reports changes; batch is one exec call', async () => {
		const db = pgDb(exec, null);
		expect((await db.prepare('DELETE FROM x').run()).meta.changes).toBe(1);
		const before = calls.length;
		const out = await db.batch([db.prepare('SELECT 1'), db.prepare('SELECT 2')]);
		expect(calls.length - before).toBe(1);
		expect(out).toHaveLength(2);
	});
});
```

- [x] **Step 3: Run to see them fail**

Run: `npx vitest run src/lib/server/pg.test.ts`
Expected: FAIL, `Cannot find module './pg'`.

- [x] **Step 4: Implement `pg.ts` and `neon.ts` to the interfaces above**

`translatePlaceholders` is a single left-to-right scan with an `inQuote` flag and a running `max`. `neon.ts` holds no logic beyond building the transaction.

- [x] **Step 5: Run to see them pass, then the whole suite**

Run: `npx vitest run`
Expected: 140 existing tests + the new ones PASS.

- [x] **Step 6: Commit**

```bash
git add src/lib/server/pg.ts src/lib/server/neon.ts src/lib/server/pg.test.ts package.json package-lock.json
git commit -m "Postgres adapter with the same shape as D1"
```

---

### Task 2: Postgres schema with row-level security, and a PGlite test database

**Files:**
- Create: `pg/migrations/0001_baseline.sql`, `src/lib/server/pgtest.ts`, `scripts/pg-migrate.mjs`
- Test: `src/lib/server/rls.test.ts`
- Modify: `package.json` (devDependencies `@electric-sql/pglite`, `pg`; script `"db:migrate": "node scripts/pg-migrate.mjs"`; remove `db:migrate:local` and `db:migrate:all`)

**Interfaces:**
- Consumes: `Exec`, `pgDb` (Task 1).
- Produces:
  - SQL function `app_user() RETURNS bigint`: `SELECT NULLIF(current_setting('app.user_id', true), '')::bigint`, `STABLE`.
  - SQL function `seed_user() RETURNS void`: inserts the 16 default categories (the 12 from D1 `0001_init.sql`, then `Allowance`, `Paid back`, `Cashback` from `0006`, then `Cash` from `0010`, same names and kinds) and the setting `paid_back_category` = id of `Paid back`. Runs for `app_user()`.
  - Role `trail_app` (`NOLOGIN` in the migration. The Neon login role is granted it in the runbook) with `SELECT, INSERT, UPDATE, DELETE` on all tables, `USAGE, SELECT` on all sequences, and `EXECUTE` on both functions.
  - `pgTestDb(): Promise<{ exec: Exec; directory: D1Database; forUser(id: number): D1Database }>`. A fresh PGlite with every file in `pg/migrations` applied as superuser. Its `exec` runs each call in `pg.transaction`, starting with `SET LOCAL ROLE trail_app` and then the `set_config` when `userId !== null`. It returns `{ rows, fields, rowCount: affectedRows }`.

**Schema decisions for `0001_baseline.sql`.** Start from the final D1 shape (the union of `migrations/0001`–`0010`) and change only this:
- Every `INTEGER PRIMARY KEY` becomes `id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`. "By default" lets the copy script insert explicit ids.
- Directory tables: `users` drops `db_slot` and gains `raw_prefix text` (null means `u<id>:`). `invites` and `login_codes` are unchanged. `passkeys.user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE`. No RLS on any of them.
- Per-person tables (`raw_emails, accounts, categories, rules, transactions, settings, budgets, splits, dismissed_matches, hidden_recurring, manual_recurring, goals`) each get `user_id bigint NOT NULL DEFAULT app_user() REFERENCES users(id) ON DELETE CASCADE`, then `ALTER TABLE … ENABLE ROW LEVEL SECURITY` and `CREATE POLICY own ON … USING (user_id = app_user()) WITH CHECK (user_id = app_user())`.
- Uniqueness becomes per person: `categories (user_id, name)`, `accounts (user_id, institution, last4)`, `raw_emails (user_id, gmail_id)`, `settings PRIMARY KEY (user_id, key)`, `budgets PRIMARY KEY (user_id, category_id)`, `hidden_recurring PRIMARY KEY (user_id, key)`, `dismissed_matches PRIMARY KEY (user_id, kind, a_id, b_id)`, `transactions_bank_ref UNIQUE (user_id, account_id, bank_ref) WHERE bank_ref IS NOT NULL`. `transactions.raw_email_id` stays `UNIQUE` on its own (ids are global).
- Parents get `UNIQUE (user_id, id)`. Every reference becomes composite, e.g. `FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id)`. This covers `rules.category_id`, all of `transactions`' references, `splits`, `budgets`, and `accounts.linked_to`.
- `strftime('%Y-%m-%dT%H:%M:%fZ','now')` defaults become `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.
- `ledger` and `ledger_parts` are created `WITH (security_invoker = true)`.
- Helper functions used by Task 4: `sg_day(ts text) RETURNS text` = `to_char(ts::timestamptz AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD')` and `sg_month(ts text)` = the same with `'YYYY-MM'`, both `IMMUTABLE`. (They replace `date(x, '+8 hours')` and `strftime('%Y-%m', x, '+8 hours')`.)
- No seed `INSERT`s: `seed_user()` does that per person.

`scripts/pg-migrate.mjs`: reads `process.env.MIGRATE_URL` and connects with `pg.Client`. Creates `schema_migrations(name text primary key, applied_at timestamptz default now())`. Applies each `pg/migrations/*.sql` not yet recorded, each in its own transaction, in name order. Exits non-zero on the first error.

- [x] **Step 1: Install**

Run: `npm i -D @electric-sql/pglite pg`
Expected: both in `devDependencies`.

- [x] **Step 2: Write the failing tests**

```ts
// src/lib/server/rls.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import { pgTestDb } from './pgtest';

let t: Awaited<ReturnType<typeof pgTestDb>>;
beforeEach(async () => {
	t = await pgTestDb();
	await t.directory.prepare("INSERT INTO users (id, email, inbox, is_admin) VALUES (1,'a@x.test','ia@x.test',1),(2,'b@x.test','ib@x.test',0)").run();
	for (const id of [1, 2]) await t.forUser(id).prepare('SELECT seed_user()').run();
});

describe('row-level security', () => {
	it('each person gets their own 16 categories', async () => {
		for (const id of [1, 2]) expect((await t.forUser(id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
	it('a person never sees another person\'s ledger rows', async () => {
		await t.forUser(1).prepare("INSERT INTO transactions (source, received_at, parsed_amount_minor, parsed_direction) VALUES ('manual','2026-12-01T00:00:00.000Z',500,'debit')").run();
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM ledger').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM ledger_parts').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(1).prepare('SELECT count(*) AS n FROM ledger').first<{ n: number }>())!.n).toBe(1);
	});
	it('the directory connection sees no per-person rows and cannot write them', async () => {
		expect((await t.directory.prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(0);
		await expect(t.directory.prepare("INSERT INTO categories (name) VALUES ('x')").run()).rejects.toThrow();
	});
	it('a person cannot point at another person\'s category', async () => {
		const theirs = await t.forUser(1).prepare('SELECT id FROM categories LIMIT 1').first<{ id: number }>();
		await expect(
			t.forUser(2).prepare("INSERT INTO transactions (source, received_at, user_category_id) VALUES ('manual','2026-12-01T00:00:00.000Z',?)").bind(theirs!.id).run()
		).rejects.toThrow();
	});
	it('a person cannot write a row for someone else', async () => {
		await expect(t.forUser(2).prepare("INSERT INTO goals (user_id, name, target_minor) VALUES (1,'x',100)").run()).rejects.toThrow();
	});
	it('removing a person removes their rows', async () => {
		await t.directory.prepare('DELETE FROM users WHERE id = 2').run();
		expect((await t.forUser(2).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(0);
		expect((await t.forUser(1).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
	});
});
```

- [x] **Step 3: Run to see them fail**

Run: `npx vitest run src/lib/server/rls.test.ts`
Expected: FAIL, `Cannot find module './pgtest'`.

- [x] **Step 4: Write `pg/migrations/0001_baseline.sql`, `src/lib/server/pgtest.ts` and `scripts/pg-migrate.mjs` to the decisions above**

- [x] **Step 5: Run to see them pass, then the whole suite**

Run: `npx vitest run`
Expected: all PASS (the old tests still use `testdb.ts` on SQLite).

- [x] **Step 6: Commit**

```bash
git add pg scripts/pg-migrate.mjs src/lib/server/pgtest.ts src/lib/server/rls.test.ts package.json package-lock.json
git commit -m "Postgres schema: one database, each person sees only their rows"
```

---

### Task 3: Accounts without slots, and the database wired into every entry point

**Files:**
- Create: `src/lib/server/database.ts`
- Modify: `src/lib/server/tenant.ts`, `src/lib/server/tenant.test.ts`, `src/hooks.server.ts`, `worker/index.ts`, `src/app.d.ts`, `src/lib/server/email-inbound.ts`, `src/routes/settings/+page.server.ts`, `src/routes/settings/passkey/+server.ts`, `wrangler.jsonc`, `wrangler.adapter.jsonc`

**Interfaces:**
- Consumes: `pgDb`, `Exec` (Task 1). `neonExec` (Task 1). `pgTestDb`, `seed_user()` (Task 2).
- Produces:
  - `withDatabase<E extends { DATABASE_URL?: string; DB?: unknown }>(env: E): E & { DB: D1Database; DB_FOR: (userId: number) => D1Database }` in `database.ts`. It builds one `neonExec(env.DATABASE_URL)` per call and sets `DB = pgDb(exec, null)` and `DB_FOR = (id) => pgDb(exec, id)`. If `env.DB_FOR` already exists (tests), it returns `env` unchanged. It throws `'DATABASE_URL is not set'` when the URL is missing.
  - `BaseEnv` gains `DB_FOR: (userId: number) => D1Database` and `MAX_USERS?: string`.
  - `User` drops `db_slot` and gains `raw_prefix: string | null`. `COLS` changes the same way.
  - `tenantEnv(env, user)`: `DB: env.DB_FOR(user.id)`, `RAW: user.raw_prefix === '' ? env.RAW : prefixedKv(env.RAW, user.raw_prefix ?? \`u${user.id}:\`)`. `CONTROL`, `CONTROL_KV`, `INBOX_ADDRESS` and `OWNER_EMAIL` stay as today.
  - `ensureOwner`: inserts with `raw_prefix = ''`, then runs `SELECT seed_user()` through `env.DB_FOR(id)` for the new row.
  - `createUser`: inserts `(email, inbox)` (no slot), then runs `seed_user()` through `DB_FOR(user.id)`.
  - `invite`: the cap is `Number(env.MAX_USERS ?? 100)`, with the same `'Every place is taken.'` message. `slots()` and `slotDb()` are deleted, and their use in `settings/+page.server.ts` is replaced with the cap.
  - Postgres SQL in `tenant.ts`: `INSERT OR IGNORE INTO invites` → `… ON CONFLICT DO NOTHING`. `UPDATE OR IGNORE users SET email` → `UPDATE users SET email = $1 WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM users WHERE email = $1)`. `removeUser`'s batch keeps its three deletes (the cascade removes everything else).
  - `passkey/+server.ts`: `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`.
  - `hooks.server.ts`: `const env = event.platform?.env ? withDatabase(event.platform.env) : undefined` before the session check. `worker/index.ts`: `email` and `scheduled` pass `withDatabase(env)` on. `app.d.ts` gains `DB_FOR`, `DATABASE_URL` and `MAX_USERS`.
  - `wrangler.jsonc`: delete `d1_databases`, add `"vars": { "MAX_USERS": "100" }`, and add a comment that `DATABASE_URL` is a secret (`wrangler secret put DATABASE_URL`). Local `vite dev` reads it from `.dev.vars` (a Neon dev branch).

- [x] **Step 1: Rewrite `tenant.test.ts` onto `pgTestDb`**

Build the env as `{ DB: t.directory, DB_FOR: t.forUser, RAW: testKv(), INBOX_ADDRESS, OWNER_EMAIL }` in place of `testDb()` plus `DB1..n`. Keep every existing assertion. Replace the slot-count tests with these:

```ts
it('the 101st invite is refused under the default cap', async () => { /* insert 100 users directly, then */
	expect(await invite(env, 'new@x.test')).toBe('Every place is taken.');
});
it('a new account starts with its own default categories', async () => {
	await invite(env, 'b@x.test');
	await requestCode(env, SECRET, 'b@x.test', undefined, NOW);
	const user = await checkCode(env, SECRET, 'b@x.test', CODE_FROM_LOG, NOW);
	expect((await env.DB_FOR(user!.id).prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!.n).toBe(16);
});
it('the owner keeps unprefixed storage keys; others are prefixed', async () => { /* tenantEnv(...).RAW.put('k') lands at 'k' for the owner and 'u2:k' for user 2 */ });
it('changing to an address someone has leaves the account unchanged', async () => { /* confirmEmailChange returns false, email unchanged */ });
```

(Use the code-capturing approach `tenant.test.ts` already uses for `CODE_FROM_LOG`.)

- [x] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/server/tenant.test.ts`
Expected: FAIL (`DB_FOR` is unused and the SQLite-only SQL errors on Postgres).

- [x] **Step 3: Implement `database.ts` and the `tenant.ts`, hooks, worker, `app.d.ts`, settings and wrangler changes listed above**

- [x] **Step 4: Run tests and the type check**

Run: `npx vitest run && npm run check`
Expected: all PASS. `svelte-check` reports 0 errors.

- [x] **Step 5: Commit**

```bash
git add -A src worker wrangler.jsonc wrangler.adapter.jsonc
git commit -m "Accounts no longer need a database each; invites capped by MAX_USERS"
```

---

### Task 4: Port the remaining SQL to Postgres, and run the whole suite on Postgres

**Files:**
- Modify: `src/lib/server/testdb.ts` (becomes a thin wrapper, see Step 1), `src/lib/server/ledger.ts`, `statement-import.ts`, `maintenance.ts`, `ingest.ts`, `email-inbound.ts`, `db.test.ts`, `digest.test.ts`
- Test: existing `db.test.ts` and `digest.test.ts`, plus the new cases below

**Interfaces:**
- Consumes: `pgTestDb` (Task 2), `sg_day`, `sg_month` (Task 2).
- Produces: `testDb(): Promise<D1Database>`, which returns `forUser(1)` of a fresh `pgTestDb()` after inserting one user without an explicit id (identity gives it 1, so later inserts don't collide) and running `seed_user()` for it. Callers change from `testDb()` to `await testDb()`. `node:sqlite` is no longer imported anywhere.

**The dialect rules, applied everywhere they occur** (the grep in Step 3 finds each one):

| SQLite | Postgres |
|---|---|
| `INSERT OR IGNORE …` | `INSERT … ON CONFLICT DO NOTHING` |
| `UPDATE OR IGNORE transactions SET account_id …` (`ledger.ts:219`) | `UPDATE … WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.account_id = $1 AND o.bank_ref = transactions.bank_ref AND o.id <> transactions.id)` |
| `ON CONFLICT(key)` / `(category_id)` / `(gmail_id)` / `(institution, last4)` | add `user_id` first: `ON CONFLICT (user_id, key)` etc. `(raw_email_id)` stays |
| `date(x, '+8 hours')` | `sg_day(x)` |
| `strftime('%Y-%m', x, '+8 hours')` | `sg_month(x)` |
| `instr(a, b) > 0` | `strpos(a, b) > 0` |
| `json_each(?)` + `value` / `json_extract(value, '$.k')` | `jsonb_array_elements(?::jsonb) AS j(value)` + `value->>'k'`, cast to the column type (`::bigint`, `::int`) |
| `SELECT value FROM json_each(?)` in `id IN (…)` (`maintenance.ts:143`) | `id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)` |
| `from_address LIKE '%dbs%'` (`ledger.ts:176`, case-insensitive in SQLite) | `ILIKE` |
| `COALESCE((SELECT lower(c.name) LIKE …), 0)` (`ledger.ts:713`) | `COALESCE((SELECT (lower(c.name) LIKE …)::int …), 0)` |
| A parameter whose type Postgres cannot infer (an `INSERT … SELECT ?1, ?2` column list, `?1 != ?2`, `CASE WHEN ?5`) | an explicit cast: `?1::bigint`, `?5::int = 1` |
| `ORDER BY nullable_col` | add `NULLS FIRST` to keep SQLite's order |
| A bare column next to an aggregate, missing from `GROUP BY` | add it to `GROUP BY` |

- [x] **Step 1: Switch `testdb.ts` to Postgres and update its callers**

Run: `npx vitest run`
Expected: many FAILs, each naming a Postgres error. This is the to-do list for Step 3.

- [x] **Step 2: Add the tests that pin behavior Postgres changes quietly**

```ts
// db.test.ts
it('goals without a target date list first, as before', async () => { /* add goals 'A' (2027-01-01), 'B' (null); list order is ['B','A'] */ });
it('a day boundary is Singapore midnight', async () => { /* a transaction at 2026-12-01T16:30:00.000Z groups under '2026-12-02' in the calendar */ });
it('statement import fills every column from its JSON row', async () => { /* import one row; the stored amount, account_id, category and ignored match the input with number types */ });
it('the alert sender check ignores case', async () => { /* from_address 'Alerts@DBS.com' counts as DBS */ });
```

- [x] **Step 3: Port the SQL to the table above until the suite is green**

Run: `grep -rnE "OR IGNORE|ON CONFLICT|date\(|strftime|instr\(|json_|LIKE|CAST\(|ORDER BY|GROUP BY" src/lib/server src/routes --include=*.ts`. Then work through the hits.

- [x] **Step 4: Run everything**

Run: `npx vitest run && npm run check && npm run build`
Expected: all tests PASS (140 + the new ones). 0 type errors. The build succeeds.

- [x] **Step 5: Commit**

```bash
git add -A src
git commit -m "Every query speaks Postgres; tests run on Postgres"
```

---

### Task 5: Nightly job for any number of people

**Files:**
- Modify: `worker/index.ts`
- Test: `src/lib/server/nightly.test.ts` (create). Move `nightly`'s choice of people into `src/lib/server/nightly.ts` so it can be tested.

**Interfaces:**
- Produces: `dueThisHour(users: User[], now: Date): User[]` gives the users with `(id - 1) % 24 === (now.getUTCHours() - 19 + 24) % 24`. The owner (id 1) keeps today's slot, 19:00 UTC = 03:00 Singapore time. `nightly` runs `runScheduled` and the digest for each of them, one after another, and catches and logs any one person's failure without stopping the rest.

Today `users[turn]` gives each person one hour, so more than 24 people would never run.

- [x] **Step 1: Write the failing tests**

```ts
it('every person runs exactly once a day', () => {
	const users = Array.from({ length: 60 }, (_, i) => ({ id: i + 1 }) as User);
	const seen = Array.from({ length: 24 }, (_, h) => dueThisHour(users, new Date(Date.UTC(2026, 11, 5, h)))).flat();
	expect(seen.map((u) => u.id).sort((a, b) => a - b)).toEqual(users.map((u) => u.id));
});
it('the owner keeps the 03:00 Singapore slot', () =>
	expect(dueThisHour([{ id: 1 } as User], new Date(Date.UTC(2026, 11, 5, 19))).map((u) => u.id)).toEqual([1]));
it('one person failing does not stop the next', async () => { /* runScheduled throws for user 1; user 25 in the same bucket still runs */ });
```

- [x] **Step 2: Run, implement, run again**

Run: `npx vitest run src/lib/server/nightly.test.ts`
Expected: FAIL, then PASS after implementing.

- [x] **Step 3: Commit**

```bash
git add src/lib/server/nightly.ts src/lib/server/nightly.test.ts worker/index.ts
git commit -m "Nightly job runs everyone, however many people there are"
```

---

### Task 6: Copy D1 into Neon

**Files:**
- Create: `scripts/d1-to-neon.mjs`, `scripts/d1-to-neon.test.mjs` (vitest picks it up)

**Interfaces:**
- Consumes: the Task 2 schema, run against a database migrated with `npm run db:migrate`.
- Produces: `node scripts/d1-to-neon.mjs [--dry-run]` with `MIGRATE_URL` set. It reads with `npx wrangler d1 execute <name> --remote --json --command "SELECT * FROM <table>"`. Exported for tests: `remapRow(table: string, row: object, userId: number): object`.

**Decisions:**
- Directory first, from `monion`: `users` (keep `id`, `email`, `inbox`, `is_admin`, `created_at`. Set `raw_prefix = ''` where `db_slot = 0`, else `NULL`), `invites`, `passkeys`. Skip `login_codes`, which are good for 10 minutes only.
- Then for each user, the D1 database for their `db_slot` (`0` → `monion`, `n` → `trail-u<n>`). Copy tables in foreign-key order: `raw_emails, accounts, categories, rules, transactions, splits, budgets, dismissed_matches, hidden_recurring, manual_recurring, goals, settings`. Every row gets `user_id`.
- Id offset `off = (user_id - 1) * 1_000_000_000`, added to these columns: `id` (all tables that have one), `accounts.linked_to`, `rules.category_id`, `transactions.{raw_email_id, account_id, parsed_category_id, user_category_id, rule_id, possible_dup_of, refund_of_id, transfer_group_id}`, `splits.{transaction_id, category_id}`, `budgets.category_id`, `dismissed_matches.{a_id, b_id}`, and the values of the settings `paid_back_category` and `builtin_cursor`. `NULL` stays `NULL`.
- `accounts.linked_to` and `transactions.possible_dup_of` / `refund_of_id` point at rows of the same table. Insert those rows with the self-reference `NULL`, then `UPDATE` it in a second pass.
- Every insert ends `ON CONFLICT DO NOTHING`, so a second run only adds rows that arrived since the first.
- Finally `SELECT setval(pg_get_serial_sequence(t, 'id'), max(id))` for each identity table and `users`.
- `--dry-run` prints row counts per user and table without writing.
- After copying, it prints a check table: D1 row count vs Neon row count per user and table, and the sum of `amount_minor` from `ledger` per user on both sides. It exits non-zero on any mismatch.

- [x] **Step 1: Write the failing test**

```js
import { expect, it } from 'vitest';
import { remapRow } from './d1-to-neon.mjs';
it('the owner keeps ids; user 3 is offset by 2e9', () => {
	expect(remapRow('transactions', { id: 5, account_id: 2, refund_of_id: null }, 1)).toMatchObject({ id: 5, account_id: 2, refund_of_id: null, user_id: 1 });
	expect(remapRow('transactions', { id: 5, account_id: 2, transfer_group_id: 4 }, 3)).toMatchObject({ id: 2_000_000_005, account_id: 2_000_000_002, transfer_group_id: 2_000_000_004, user_id: 3 });
});
it('remaps the category id stored in settings', () =>
	expect(remapRow('settings', { key: 'paid_back_category', value: '14' }, 2)).toMatchObject({ value: '1000000014' }));
it('leaves other settings alone', () =>
	expect(remapRow('settings', { key: 'theme', value: '3' }, 2)).toMatchObject({ value: '3' }));
```

- [x] **Step 2: Run, implement, run again**

Run: `npx vitest run scripts/d1-to-neon.test.mjs`
Expected: FAIL, then PASS.

- [x] **Step 3: Rehearse on a Neon branch**

Set `MIGRATE_URL` to a throwaway Neon branch. Run `npm run db:migrate`, then `node scripts/d1-to-neon.mjs`, then run the script a second time.
Expected: the first run's check table shows no mismatches. The second run inserts 0 rows and still shows no mismatches.

- [x] **Step 4: Commit**

```bash
git add scripts/d1-to-neon.mjs scripts/d1-to-neon.test.mjs
git commit -m "Script to copy every D1 database into Neon"
```

---

### Task 7: Runbook, rehearsal on a Neon branch, cutover

**Files:**
- Create: `docs/neon-cutover.md`

The steps marked **(human)** create accounts, set secrets or deploy. The person running the cutover does those, not an agent.

The runbook says, in order:

1. **(human) Neon setup.** Create a Neon project in region `aws-ap-southeast-1`, Postgres 17. Create a login role `trail_app_login` and `GRANT trail_app TO trail_app_login` after step 2. Its pooled connection string is `DATABASE_URL`. The owner connection string is `MIGRATE_URL`, kept in the local shell only and never committed.
2. `MIGRATE_URL=… npm run db:migrate`.
3. **Rehearsal.** Create a Neon branch `rehearsal`, migrate it, and copy into it (Task 6 Step 3). Put its `trail_app_login` URL in `.dev.vars` as `DATABASE_URL`. Run `npm run cf:dev` and click through every page: Home, Transactions (list, detail, email, raw), Add, Review, Sort, Budgets, Subscriptions, Calendar, Insights, Accounts, Import, Export and backup, Settings (theme, invite, passkey, email change, delete-all on a test user), Login (code and passkey). Also send one test bank alert to a test user's inbox. Any page error is a Task 4 bug: fix it, add a test, and rehearse again.
4. **(human) Cutover**, at night in Singapore. Tell people there will be a 15-minute pause. Run `node scripts/d1-to-neon.mjs` against main. Then run `npx wrangler secret put DATABASE_URL`, then `npm run build && npx wrangler deploy`. Run `node scripts/d1-to-neon.mjs` again straight away to pick up any alerts that arrived in between. The check table must show no mismatches.
5. **Rollback** for the first 30 days: `git checkout 56925bf && npm run build && npx wrangler deploy` puts the D1 version back. Anything written in Neon after cutover would be lost, so roll back only within hours. After 30 days with no rollback, the human deletes the 10 D1 databases.
6. **Known effects:** People other than the owner get new row ids, so their old `/transactions/<id>` links from earlier digest emails stop working. Sign-in codes sent before cutover stop working (ask again).

- [ ] **Step 1: Write `docs/neon-cutover.md` with the content above**
- [ ] **Step 2: Do the rehearsal (runbook step 3) and record the outcome at the end of the runbook**
- [ ] **Step 3: Commit**

```bash
git add docs/neon-cutover.md
git commit -m "Runbook for moving Trail to Neon"
```
