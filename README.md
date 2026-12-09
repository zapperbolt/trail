# Trail

*Where'd it go.*

A personal money tracker at **https://trail.gripe**. Gmail forwards your bank's alert emails to a
private address on `trail.gripe`. Cloudflare Email Routing hands each email to this app, which
reads it into a transaction: spent or received, amount, merchant or payer, account and time.
Anything uncertain lands in a "To check" list.

It runs on Cloudflare Workers and installs to a phone's home screen. On a computer it opens as a
full-width app with a sidebar; on a phone it is a tab-bar app. Up to `MAX_USERS` people (500) can
use one deployment, sharing one database in which each person sees only their own rows.

Built with SvelteKit 2 (Svelte 5), Tailwind 4, Neon Postgres, Cloudflare KV, Workers AI and Email
Routing.

## How it fits together

```
Bank ──▶ Gmail ──(filter: auto-forward)──▶ alerts-…@trail.gripe
         Cloudflare Email Routing ──▶ Worker email() handler (worker/index.ts)
           1. only known bank senders accepted; anything else bounces
           2. store raw email first (database row + KV body); duplicates ignored
           3. find every amount → a known layout or a learned format reads the rest,
              otherwise Workers AI picks one + reads merchant/time
           4. gates: every value must literally appear in the email, else "To check"
           5. Postgres transactions (your edits live in user_* columns, never overwritten)
Phone or computer ──sign in──▶ Home · Activity · Calendar · Insights · Budgets · Accounts · To check · Settings
```

## What it does

**Money in and out**

- **Home:** spent this month, income, other money in, an estimate of what you have, today's
  spending, and repeating charges due soon.
- **Activity:** search by merchant or note, filter by category, account, amount and dates, and
  download the result as CSV.
- **Calendar:** spending for each day of the month.
- **Add by hand:** a spend, money in, or a move between your own accounts.
- **Splits:** move part of one transaction into another category.
- **Original email:** each transaction links to the bank's email as plain text, until it is purged.

**Categories**

- Each category has a type: Spending, Income, Other, Refund (or Mixed). Only Income categories
  count as income. Other covers allowance, cashback and the like. Refund lowers spending instead,
  so money a friend pays back is not income.
- A fixed "Other" category is always there to pick.
- **Rules that learn:** changing a category on a named transaction offers to remember it. A rule
  also fills in earlier transactions you have not confirmed.
- **Known shops:** common Singapore names (FairPrice, Grab, BUS/MRT, SP Services and so on) get a
  category without a rule. Your own rules win. The list is in `src/lib/server/merchants.ts`.
- **Sorting** (inside To check) lists each uncategorised name once, biggest first. Pick a category
  and every payment to that name is filed and remembered. The AI model can pre-fill guesses from
  the names (never amounts); nothing is filed until you save.

**Accounts**

- An account is a Bank, Savings or Credit card account with a name. Cards are just numbers (last 4
  digits) under the account they pay from; they are how card alerts find the right account.
- **Balance:** type one in (or read it from a statement) and Trail adds activity since then.
  Savings accounts are shown apart from money you can spend.
- **Move money** between your own accounts; credit card bill payments are treated the same way and
  never count as spending.
- **Banks:** Singapore's main banks are built in (DBS/POSB, UOB, OCBC, Citi, HSBC, Standard
  Chartered, Maybank, CIMB, Bank of China, American Express, Trust, GXS, MariBank). Settings →
  Banks shows the address to put in each Gmail filter. The list is in `src/lib/server/banks.ts`,
  and more banks can be added in Settings.

**Months, budgets and insights**

- **Month starts on pay day:** Settings → Month starts. Pick a date, or the first or last working
  day, and whether a date on a day off moves to the working day before or after. A day off is a
  weekend or Singapore public holiday (`src/lib/payday.ts` holds the holidays for 2024 to 2027;
  add each new year's list when the Ministry of Manpower publishes it). Spending, budgets, the
  calendar and emails all follow it.
- **Budgets:** one monthly number and optional per-category budgets, a month-end
  forecast and savings goals.
- **Insights:** a six-month trend of money in against spending, a comparison with the same point
  last month, plain-language notes, top merchants, when you spend and small spends.
- **Subscriptions:** every repeating charge with its next date, monthly and yearly cost and price
  rises. Anything that is not really a subscription can be hidden, and one can be added by hand.

**Checking and importing**

- **To check:** unsure emails, plus suggested pairs: moves between your own accounts, refunds and
  possible double charges. Nothing is applied until you confirm it.
- **Statement import:** upload a DBS or POSB consolidated statement PDF (Settings → Your data) to
  bring in older transactions. Every entry is shown first; ones a bank alert already brought in
  are left out, and the same statement can never be imported twice. The PDF is not kept.

**Signing in, people and data**

- **Sign in** with a code emailed to you, or a passkey (Face ID, a fingerprint or a security key).
  The host also has a passcode, which must be 12 characters or more. Settings can sign you out
  on every device.
- **More than one person:** the host invites people by email in Settings. Each person gets a
  private forwarding address. Everyone shares one Neon Postgres database, kept apart by row-level
  security. The host can remove a person (their data is erased and the place freed); anyone can change their email or delete their own account.
  `/privacy` says in plain words what is kept.
- **Emails to you:** a Monday summary and a nudge at 80% and 100% of the budget, each switched on
  in Settings.
- **Settings:** light, dark or system appearance, colour themes, hide amounts, a full JSON backup,
  and delete all data.

**Housekeeping.** A cron runs every 5 minutes. Each person gets one 5-minute slot a day, from 03:00 Singapore time:
person `id` runs `(id - 1) % 288` slots after it, so the host keeps 03:00 and a run serves at most 2 of 500 people
(every database call counts against the Worker's limit on calls per run). It deletes raw email bodies 90 days after a transaction
is confirmed, sends the emails they switched on, and on Mondays writes a backup of the ledger
without raw emails. Backups go to KV, keeping the last 8, until an R2 bucket is bound: see the
comment in `wrangler.jsonc`.

## Gmail forwarding (one time per person, in Gmail on a computer)

1. In Gmail, open Settings → See all settings → Forwarding and POP/IMAP → Add a forwarding address,
   and enter the address shown in Trail → Settings.
2. Gmail sends a confirmation email to that address. Trail catches it: open Trail → Settings →
   Bank emails and tap "Confirm forwarding in Gmail", then click Confirm on Google's page.
3. Create a filter: Search mail → From: the address Trail → Settings → Banks shows for your bank
   (join several banks with `OR`) → Create filter → tick Forward it to the Trail address.

Gmail only forwards new mail. Older alerts can be forwarded by hand; duplicates are ignored.

## Develop locally

Needs Node 24 or newer.

```
npm install
npm test                         # runs on an in-process Postgres (PGlite); no Neon needed
cp .dev.vars.example .dev.vars   # then fill in values, including DATABASE_URL (a Neon dev branch)
MIGRATE_URL='<owner connection string of that branch>' npm run db:migrate
npm run cf:dev                   # http://localhost:8787
```

To simulate an inbound email locally:

```
curl -X POST "http://localhost:8787/cdn-cgi/handler/email?from=ibanking.alert@dbs.com&to=<inbox>" --data-binary @alert.eml
```

Workers AI is not available offline, so locally every email takes the fallback path and lands
in "To check".

### Where things are

| Path | What |
|---|---|
| `worker/index.ts` | The Worker: wraps the SvelteKit build, adds the `email()` handler and the cron |
| `src/routes/` | Pages and their form actions |
| `src/lib/server/ledger.ts` | Transactions, categories, accounts, months and totals |
| `src/lib/server/parse/` | Reading a bank email into a transaction, with sample emails in `fixtures/` |
| `src/lib/server/tenant.ts` | People, invites, and whose rows each request may reach |
| `src/lib/server/database.ts`, `pg.ts`, `neon.ts` | The Neon connection, behind the same `prepare/bind/run` shape D1 had |
| `src/lib/payday.ts`, `src/lib/server/period.ts` | When a person's month starts |
| `src/lib/server/banks.ts` | Built-in banks and their alert senders |
| `pg/migrations/` | Postgres schema, with row-level security (`npm run db:migrate`). Never edit an applied file: add a new one |
| `migrations/` | The old D1 schema, kept for the rollback build and the copy script's tests |
| `scripts/d1-to-neon.mjs` | One-time copy of every D1 database into Neon (`docs/neon-cutover.md`) |

## Deploy

```
npm run build
npx wrangler deploy
MIGRATE_URL='<owner connection string>' npm run db:migrate   # only when pg/migrations/ changed; before deploying
```

`DATABASE_URL` (the pooled `trail_app_login` connection string) is a Worker secret:
`npx wrangler secret put DATABASE_URL`. `db:migrate` uses the owner connection string, kept in your
shell only, never the app's. Moving from the old D1 setup, and rolling back, are in
`docs/neon-cutover.md`.

`npm run build` writes the SvelteKit worker to `.svelte-kit/cloudflare/_worker.js` (the adapter
reads `wrangler.adapter.jsonc`). `wrangler deploy` uses `wrangler.jsonc`, whose `main`,
`worker/index.ts`, wraps that build. Never point the adapter at `wrangler.jsonc`, or it overwrites
`worker/index.ts`.

## Live setup

| Item | Value |
|---|---|
| App | https://trail.gripe (the workers.dev address is switched off) |
| Cloudflare account | personal, never a work account |
| Database | Neon project `trail` (`aws-ap-southeast-1`): one Postgres database for everyone, reached as `trail_app_login` through `DATABASE_URL`. The old D1 databases (`monion`, `trail-u1` to `trail-u8`) are kept, unbound, for 30 days after cutover as the rollback copy. `trail-u9` is Alfred's, not Trail's |
| Storage | KV `RAW`: raw email bodies and backups |
| Inbox address | The host's is the `INBOX_ADDRESS` secret; each person's own is shown in their Settings |
| Email Routing | `trail.gripe`, with a catch-all rule sending mail to this Worker so every person's address is delivered |
| Sending email | The `MAIL` send binding. On the free plan it only reaches addresses verified under Email Routing |
| Secrets | `SESSION_SECRET`, `PASSCODE`, `OWNER_EMAIL`, `INBOX_ADDRESS`, `DATABASE_URL` (set each with `npx wrangler secret put <NAME>`) |
| Vars | `MAX_USERS` in `wrangler.jsonc` (`"500"`): how many people and open invites there can be |

### People and places

All page, email and cron code runs through `tenantEnv` in `src/lib/server/tenant.ts`, so it can
only reach the signed-in person's data. Postgres enforces the same thing: every per-person table has
a `user_id` and a row-level security policy, and the app's role cannot bypass it. The number of
places is `MAX_USERS` in `wrangler.jsonc`; people plus open invites can't go past it.

To invite someone:

1. Verify their email under Email Routing → Destination addresses, so sign-in codes reach them.
2. Invite them in Trail → Settings → People.
3. They sign in, then set up Gmail forwarding as above with their own address and bank.

To allow more people, raise `MAX_USERS` in `wrangler.jsonc`, then build and deploy.

## Still to do

- Real-sample fixtures: DBS alerts are covered (anonymised, in `src/lib/server/parse/fixtures`).
  Other banks are recognised by sender, but have no sample emails yet.
- Statement import reads DBS/POSB consolidated statements only.
- A spend in a foreign currency does not lower an account's balance.
- Bind an R2 bucket for the weekly backup. Until then it is kept in KV.
- Not built: natural-language questions.
- Never route bank data through company infrastructure, and never put a work Cloudflare account
  in the config.
