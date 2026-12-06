# Moving Trail from D1 to Neon

Trail moves from one Cloudflare D1 database per person to one shared Neon Postgres database with
row-level security. The D1 databases are the 9 Trail ones: `monion` (the host and the list of
people) and `trail-u1` to `trail-u8`. Steps marked **(human)** create accounts, set secrets or
deploy; the person running the cutover does those, not an agent.

**Never touch `trail-u9`.** It was freed on 2026-11-30 and now belongs to Alfred
(alfred.trail.gripe). It is not Trail's: do not copy from it, roll back onto it, or delete it. The
copy script refuses to run if any Trail user still points at it.

Placeholders: `<owner connection string>` is the Neon owner role's URL (`MIGRATE_URL`, local shell
only). `<trail_app_login connection string>` is the pooled URL for the login role (`DATABASE_URL`).
Never commit either, and never paste a real one into this file.

## 1. Neon project (done)

Already set up:

- Project `trail`, id `rough-night-96444665`, region `aws-ap-southeast-1` (Singapore).
- A login role `trail_app_login`, created with SQL (not in the console), with a password the human
  chose. It is not in the repo and never goes in it.
- A branch `rehearsal`, which is reset from main before each rehearsal (step 4).

Copy the main branch's owner connection string (direct, not pooled) into your shell only:

```
export MIGRATE_URL='<owner connection string>'
```

## 2. Migrate the schema

```
npm run db:migrate
```

Expect `applying 0001_baseline.sql` then `up to date`. Running it again prints only `up to date`.

Check the database sorts text by code point, as SQLite did (lists of names and the ISO timestamps
the app compares as text rely on it):

```sql
SELECT datcollate FROM pg_database WHERE datname = current_database();
-- expect C or C.UTF-8
```

Anything else (say `en_US.UTF-8`): stop. Name lists are pinned with `COLLATE "C"`, but timestamp
comparisons are not.

## 3. (human) Check the login role, as the owner

The migration creates `trail_app`, the role the app runs as. `trail_app_login` must be a member of it
and of nothing else. If the role was created before the first migration, grant it now, connected with
`MIGRATE_URL` (Neon SQL editor or `psql`):

```sql
GRANT trail_app TO trail_app_login;
```

Verify. Both queries must match exactly:

```sql
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'trail_app_login';
-- expect: trail_app_login | f | f

SELECT r.rolname AS member_of
FROM pg_auth_members m
JOIN pg_roles r ON r.oid = m.roleid
JOIN pg_roles u ON u.oid = m.member
WHERE u.rolname = 'trail_app_login';
-- expect exactly one row: trail_app
```

`rolbypassrls` and `rolsuper` must be `false`, and `trail_app` must be the only membership (no
`neon_superuser`: console-created roles get it, which is why this one was made with SQL). If not,
stop and fix before going on. The pooled connection string for this role is `DATABASE_URL`.

## 4. Rehearsal on the `rehearsal` branch

Cutover is blocked until this is done and recorded at the bottom of this file.

1. **(human)** Confirm the right Cloudflare account. `wrangler.jsonc` has no `account_id` on purpose.
   ```
   npx wrangler login
   npx wrangler whoami
   ```
   Expect the personal account (never a work account). Fix this before any copy.
2. **(human)** Reset `rehearsal` from main in the Neon console (Branches → rehearsal → Reset from
   parent), so it starts migrated and empty. Roles come with the branch; check with the step 3
   queries. Point `MIGRATE_URL` at the branch's owner URL and run `npm run db:migrate` (expect
   `up to date`).
3. Copy the real D1 data into the branch. This is the first run of the wrangler-based reader against
   remote D1, so the clean check table below is what proves it works.
   ```
   node scripts/d1-to-neon.mjs --dry-run     # optional first look
   node scripts/d1-to-neon.mjs
   ```
   Expect the check table (D1 vs Neon counts per person and table, plus each person's ledger sum)
   with no mismatches and exit code 0. It refuses to run if D1 slot 0's user is not id 1, if anyone
   points at `trail-u9`, or if Neon already has a different person under a D1 user's id or email.
   It warns if no one is in slot 0. Any mismatch is a bug: do not continue.
4. Isolation smoke test. Connect as `trail_app_login` (its branch URL) and run:
   ```sql
   SELECT count(*) FROM transactions;
   -- expect 0: no app.user_id is set, so row-level security hides every row
   ```
5. Put the branch's `trail_app_login` URL in `.dev.vars` as `DATABASE_URL` (see `.dev.vars.example`
   for the other values), then `npm run cf:dev` (http://localhost:8787). Click through every page:
   Home; Activity (list, detail, email, raw); Add (spend, money in, move between accounts); To check
   and Sort; Calendar; Budgets and goals; Subscriptions; Insights; Accounts (balance, savings, cards
   under an account); Statement import; Export and backup; Settings (appearance, month starts on pay
   day, category types, banks, invite, passkey, email change, delete-all on a test user, then sign
   in again as that user); Login (code and passkey).
6. Send one test bank alert to a test user's inbox and confirm it appears as a transaction.
7. Any page error is an app bug: fix it, add a test, reset the branch and rehearse again from step 2.
8. Fill in the Rehearsal record at the end of this file.

## 5. (human) Cutover, at night in Singapore

Use the real database (Neon main branch), not the rehearsal branch. Nobody may edit transactions
from step 4 until step 9 is done. The copy only adds new rows and fixes self-references: edits made
in D1 after the first copy are not carried over, and Neon must take no writes between the first copy
and the re-run except through the new deploy. Do not run the copy against a Neon that people have
been using for hours.

1. Tell people there will be a 15-minute pause (no edits).
2. **Pause sign-ups and invites** for the whole window, from step 4 until step 9. Send no invites in
   Settings → People, and ask anyone with an open invite to wait. A person who signs up on the old
   build after the first copy gets a user id in D1 that the new build can hand to someone else in
   Neon, and the re-run would then file one person's rows under the other. The copy script refuses
   to run when it sees such a clash, but the cutover then stops halfway, so avoid it.
3. `MIGRATE_URL='<owner connection string>'` is set for Neon main, schema migrated, login role
   verified (steps 1 to 3). Run `npx wrangler whoami` again.
4. First copy:
   ```
   node scripts/d1-to-neon.mjs
   ```
   Expect a clean check table, exit 0.
5. Straight away, set the secret and deploy:
   ```
   npx wrangler secret put DATABASE_URL     # paste <trail_app_login connection string>
   npm run build && npx wrangler deploy
   ```
   `MAX_USERS` is a var in `wrangler.jsonc` (currently `100`); change it there before deploying if
   needed.
6. Right away, re-run the copy to pick up alerts that arrived while you deployed:
   ```
   node scripts/d1-to-neon.mjs
   ```
   The check table must show no mismatches (exit 0). If the second run reports a mismatch or
   refuses, stop and see Rollback.

   By now the new build is writing to Neon, and those rows are expected. The copy moved every id
   sequence to 100000000000, above every person's copied range, so a row the app makes never takes
   an id a late D1 row needs. The check leaves them out: tables with ids count only each person's
   copied range (and the ledger sum only those transactions). `budgets`, `dismissed_matches`,
   `hidden_recurring`, `settings` and the directory tables have no per-person id, so they cannot be
   split; there, more rows in Neon than in D1 prints `warn` and does not fail. That is expected after
   deploy. Fewer rows in Neon than in D1 is still a mismatch (look first: someone may have removed a
   budget in the new build since deploy).
7. Isolation smoke test, required. Connect to Neon main as `trail_app_login` (the `DATABASE_URL` you
   just set) and run:
   ```sql
   SELECT count(*) FROM transactions;
   -- expect 0: no app.user_id is set, so row-level security hides every row
   ```
   Anything other than 0 means the app's role can see everyone's rows: roll back now (see Rollback)
   and fix the role (step 3) before trying again. The app also refuses to serve (503 "can't reach
   its database") if `DATABASE_URL`'s role is a superuser, has `BYPASSRLS` or owns the tables.
8. Smoke test on https://trail.gripe: sign in as the host, open Home and Activity, check the totals
   match what the check table printed, and send one test alert.
9. Tell people the pause is over. Invites and sign-ups can start again.

## 6. Rollback (first 30 days)

Puts the D1 version back:

```
git checkout 11c398e && npm run build && npx wrangler deploy
```

`11c398e` ("Remove the daily budget") is the last D1 commit on `main`. It binds `DB` (`monion`) and
`DB1` to `DB8` (`trail-u1` to `trail-u8`). Anything written to Neon after cutover is lost, so roll
back only within hours. Return to the working branch afterwards.

The `DATABASE_URL` secret can stay set: the old build ignores it. The old build binds the 9 D1
databases, so do not delete any of them before the 30 days are up, or a rollback has nothing to run
on.

After 30 days without a rollback, **(human)** delete the 9 Trail D1 databases: `monion`,
`trail-u1`, `trail-u2`, `trail-u3`, `trail-u4`, `trail-u5`, `trail-u6`, `trail-u7`, `trail-u8`
(`npx wrangler d1 delete <name>` for each). This cannot be undone. Not `trail-u9`: that is Alfred's.

## 7. Known effects

- People other than the host get new row ids, so their old `/transactions/<id>` links from earlier
  emails stop working.
- Sign-in codes sent before cutover stop working (ask for a new one).
- The nightly job now gives each person the hour `(id - 1) % 24` after 03:00 Singapore time, instead
  of one hour each in the order they joined. The host keeps 03:00.

## Rehearsal record

Not yet rehearsed: cutover is blocked until this section is filled in.

- Date: ____________
- Who: ____________
- Wrangler account confirmed (`whoami`): ____________
- `rehearsal` reset from main and migrated: ____________
- Collation (`C` or `C.UTF-8`): ____________
- Copy against real D1 into the branch, check table clean: ____________
- Isolation smoke test (count = 0): ____________
- Role verification (`rolsuper` f, `rolbypassrls` f, member of `trail_app` only): ____________
- Pages clicked through, delete-all then sign-in again, test alert received: ____________
- Result: ____________
