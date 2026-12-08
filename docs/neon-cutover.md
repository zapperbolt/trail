# Moving Trail from D1 to Neon

**Status: done.** Trail has run on Neon main since 2026-12-07; see the Cutover record at the end.
The steps below are kept as the record of how it was done and for a rollback.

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

The Neon project's main branch already has `0001_baseline.sql` to `0004_email_templates.sql`
applied (0002 on 2026-12-06, see the Rehearsal record; 0004 as it was before the sightings table,
which is why that table is in 0006), so there it must print exactly:

```
applying 0005_seed_twice.sql
applying 0006_template_sightings.sql
up to date
```

If it also prints `applying 0003_sign_in_limits.sql` first, that is fine.

(A database made from nothing prints `applying 0001_baseline.sql` and
`applying 0002_main_catch_up.sql` first.) If it prints `applying 0002_main_catch_up.sql` on main,
stop: main is not in the state this file describes. Running it again prints only `up to date`. `schema_migrations` keeps a sha256 of each file it applied, and the script stops
with "has changed since it was applied" if an applied file was edited, or "was applied but is not
in" if one was removed. Either one: stop, and do not edit `schema_migrations` to get past it.

Required check, as the owner: the columns the app needs are there.

```sql
SELECT count(*) FROM information_schema.columns
WHERE table_name IN ('categories','accounts') AND column_name IN ('money_in','is_savings');
-- expect 2
```

Anything other than 2: stop. The app reads both columns on every page.

And what 0003, 0004 and 0006 add is there:

```sql
SELECT to_regclass('auth_limits') IS NOT NULL AS limits,
       to_regclass('email_templates') IS NOT NULL AS templates,
       to_regclass('email_template_sightings') IS NOT NULL AS sightings,
       (SELECT count(*) FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'session_epoch') AS epoch;
-- expect: t | t | t | 1
```

Anything else: stop. Sign-in reads `auth_limits` and `users.session_epoch` before anyone is signed
in, and reading an alert looks in `email_templates`. None of the three new tables has row-level
security, on purpose: `auth_limits` is read before sign-in (like `login_codes`), `email_templates`
holds only wording two different people have taught, and `email_template_sightings` holds a hash of
wording one person has taught, with that person's id. The copy script does not touch any of them;
all start empty.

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

Cutover was meant to wait for this. In the end the click-through was skipped (see the Cutover record).

1. **(human)** Confirm the right Cloudflare account. `wrangler.jsonc` has no `account_id` on purpose.
   ```
   npx wrangler login
   npx wrangler whoami
   ```
   Expect the personal account (never a work account). Fix this before any copy.
2. **(human)** Reset `rehearsal` from main in the Neon console (Branches → rehearsal → Reset from
   parent), after main is migrated (step 2), so it starts migrated and empty. Required before every
   practice copy: the branch holds 3 test users from earlier work, and the copy refuses (or would
   mix people up) when Neon already has someone under a D1 user's id or email. Roles come with the
   branch; check with the step 3 queries. Point `MIGRATE_URL` at the branch's owner URL and run
   `npm run db:migrate` (expect only `up to date`), then the step 2 checks (columns: expect 2;
   0003 and 0004: expect `t | t | t | 1`) and `SELECT count(*) FROM users;` (expect 0).

   A branch made before main had 0003 to 0006 (`rehearsal-2` is one) prints an `applying` line
   for each of those it lacks here instead. That is
   fine on a rehearsal branch and keeps the data already copied into it.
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
6. Test alert: do not email one. `cf:dev` runs on localhost, which Cloudflare Email Routing cannot
   deliver to, and a real alert sent now would go to the live D1 build instead. Hand a made-up
   alert (no real card or account numbers) straight to the local email handler, addressed to a test
   user's inbox (Settings shows it), as in the README:
   ```
   curl -X POST "http://localhost:8787/cdn-cgi/handler/email?from=ibanking.alert@dbs.com&to=<test user's inbox>" --data-binary @alert.eml
   ```
   Confirm it appears in that user's Activity (it lands in "To check": Workers AI is not available
   locally). Real delivery through Email Routing is checked after deploy, by the test alert in
   step 5.8.
7. Any page error is an app bug: fix it, add a test, reset the branch and rehearse again from step 2.
8. Fill in the Rehearsal record at the end of this file.

## 5. (human) Cutover, at night in Singapore

Use the real database (Neon main branch), not the rehearsal branch. Nobody may edit transactions
from step 4 until step 9 is done. The copy only adds new rows and fixes self-references: edits made
in D1 after the first copy are not carried over, and Neon must take no writes between the first copy
and the re-run except through the new deploy. Do not run the copy against a Neon that people have
been using for hours.

1. Tell people there will be a 15-minute pause (no edits).
2. **Pause sign-ups, invite redemptions and email changes** for the whole window, from step 4 until
   step 9, on both builds. Send no new invites in Settings → People, ask anyone with an open invite
   not to sign in with it yet, and change no one's email (Settings → email change). A person who
   signs up on the old build after the first copy gets a user id in D1 that the new build can hand
   to someone else in Neon, and the re-run would then file one person's rows under the other. An
   email changed in D1 after the first copy is not carried over (the copy never updates a row), and
   an invite redeemed on the new build makes Neon's invite count drop below D1's. The copy script
   refuses to run on an id or email clash, but the cutover then stops halfway, so avoid it.

   On the re-copy (step 6) the invites may only go down: revoking an invite in between is fine
   (D1 then has fewer than Neon, which prints `warn`), but a new invite or a redeemed one is not.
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
- Wrong sign-in tries and used passkey challenges are counted in Postgres (`auth_limits`), no longer
  in the key-value store. Counts held there at cutover are not carried over, so an address that was
  locked out gets a fresh five tries.
- Learned alert formats (`email_templates`) start empty: nothing in D1 feeds them. A format is
  learned only once two different people have confirmed an alert in it.

## Rehearsal record

Partly rehearsed: the data copy passed. The click-through was never done; the owner chose to go ahead without it.

- Date: 2026-12-06
- Who: Claude, on the project owner's instruction
- Wrangler account confirmed (`whoami`): yes, the personal account
- `rehearsal` reset from main and migrated: used a fresh branch `rehearsal-2` from main after 0002 was applied (the old `rehearsal` branch still holds a partial earlier copy and can be deleted)
- Collation (`C` or `C.UTF-8`): C.UTF-8
- Copy against real D1 into the branch, check table clean: yes, 582 rows, every table and ledger total matched; a second run inserted 0 rows and matched again
- Isolation smoke test (count = 0): not run as `trail_app_login` yet (no password set); role settings verified instead
- Role verification (`rolsuper` f, `rolbypassrls` f, member of `trail_app` only): yes
- Branch held no users after reset (`SELECT count(*) FROM users` = 0): yes (main had 0 users when `rehearsal-2` was made)
- `money_in` / `is_savings` column check (= 2): yes, on main
- Schema at the time: 0001 and 0002 only. 0003 and 0004 were written afterwards, so the copy was not rehearsed against them and the 0003/0004 check (`t | t | t | 1`) has not been run anywhere. Migrate the branch (step 4.2) before the click-through
- Pages clicked through, delete-all then sign-in again, made-up alert through the local email handler appeared: not yet (needs `trail_app_login`'s password in `.dev.vars`)
- Result: data copy rehearsed; click-through pending

## Cutover record

- Switched to Neon: 2026-12-07, by the project owner. The live Worker was deployed with
  `DATABASE_URL` set three times that day, the last at 09:54 UTC, and has written to Neon main
  since. That deploy was not written down here at the time; it was found on 2026-12-08 from
  `wrangler deployments list` and the rows in main.
- Click-through on a branch (step 4.5 to 4.6): skipped.
- 2026-12-08, by the project owner with Claude:
  - `npm run db:migrate` on main applied `0005_seed_twice.sql` and `0006_template_sightings.sql`
    (0003 and 0004 were already applied). The first try stopped because 0004 had been edited
    after main applied it; 0004 was put back byte for byte and the change moved to 0006.
  - Step 2 checks on main: columns 2; `t | t | t | 1`; collation `C.UTF-8`.
  - Step 3 role checks: `trail_app_login | f | f`, member of `trail_app` only.
  - Copy re-run against main: 0 rows inserted, every table and ledger total matched D1. One
    `warn`: user 1 `hidden_recurring` 0 in D1, 2 in Neon (hidden in the app after the switch).
  - Main held 3 users and 7 transactions made by the app (ids from 100000000000), the newest
    from that morning.
  - Deployed today's code: version `aebc71b9-821d-40e0-bb31-2e5ebd81f03f`.
  - Isolation check as `trail_app_login` (`SELECT count(*) FROM transactions`): 0.
  - On trail.gripe: sign-in with an emailed code worked; sign-in with a passkey on a phone worked.
- Rollback: the D1 build (`11c398e`) would lose everything written to Neon since 2026-12-07, so it
  is no longer a quick undo. If a deploy breaks, redeploy the previous Neon version instead
  (Cloudflare dashboard → trail → Deployments).
- The 9 Trail D1 databases can be deleted (human) from 2027-01-06, 30 days after the switch.
  Never `trail-u9`. After that, also delete the old `rehearsal` and `rehearsal-2` Neon branches.
