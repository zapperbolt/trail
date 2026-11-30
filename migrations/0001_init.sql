-- Trail ledger v1.
-- Money is always INTEGER minor units. Sign comes from `direction`, never from the amount.

CREATE TABLE raw_emails (
	id            INTEGER PRIMARY KEY,
	gmail_id      TEXT NOT NULL UNIQUE,          -- primary dedupe key
	message_id    TEXT,                          -- RFC Message-ID, secondary
	body_sha256   TEXT NOT NULL,                 -- index only, never UNIQUE
	subject       TEXT,
	from_address  TEXT,
	received_at   TEXT NOT NULL,                 -- when the app stored it (UTC ISO)
	email_date    TEXT,                          -- Date header (UTC ISO)
	parse_status  TEXT NOT NULL DEFAULT 'stored' -- stored | parsed | review | no_amount | failed
	              CHECK (parse_status IN ('stored','parsed','review','no_amount','failed')),
	raw_ref       TEXT,                          -- KV key holding the raw body
	purge_after   TEXT                           -- set when the linked transaction is confirmed
);
CREATE INDEX raw_emails_body_sha ON raw_emails(body_sha256);

CREATE TABLE accounts (
	id           INTEGER PRIMARY KEY,
	last4        TEXT NOT NULL,
	institution  TEXT NOT NULL,                  -- dbs | trust | other
	nickname     TEXT,
	is_own       INTEGER NOT NULL DEFAULT 1,
	UNIQUE (institution, last4)
);

CREATE TABLE categories (
	id     INTEGER PRIMARY KEY,
	name   TEXT NOT NULL UNIQUE,
	kind   TEXT NOT NULL DEFAULT 'spend' CHECK (kind IN ('spend','income','both')),
	color  TEXT
);

CREATE TABLE rules (
	id           INTEGER PRIMARY KEY,
	pattern      TEXT NOT NULL,                  -- case-insensitive substring of counterparty
	action       TEXT NOT NULL CHECK (action IN ('category','ignore','mark_transfer')),
	category_id  INTEGER REFERENCES categories(id),
	created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE transactions (
	id                   INTEGER PRIMARY KEY,
	raw_email_id         INTEGER UNIQUE REFERENCES raw_emails(id),  -- NULL for manual entries
	source               TEXT NOT NULL DEFAULT 'email' CHECK (source IN ('email','manual')),
	bank_ref             TEXT,
	account_id           INTEGER REFERENCES accounts(id),
	received_at          TEXT NOT NULL,

	-- What the parser said. Re-parsing only ever writes these.
	parsed_direction     TEXT CHECK (parsed_direction IN ('debit','credit','transfer','refund')),
	parsed_amount_minor  INTEGER CHECK (parsed_amount_minor > 0),
	parsed_currency      TEXT,
	parsed_counterparty  TEXT,
	parsed_occurred_at   TEXT,
	parsed_category_id   INTEGER REFERENCES categories(id),

	-- What the owner corrected. Never touched by parsing or rules.
	user_direction       TEXT CHECK (user_direction IN ('debit','credit','transfer','refund')),
	user_amount_minor    INTEGER CHECK (user_amount_minor > 0),
	user_currency        TEXT,
	user_counterparty    TEXT,
	user_occurred_at     TEXT,
	user_category_id     INTEGER REFERENCES categories(id),
	note                 TEXT,

	-- Columns only for now: billed amount for foreign spend.
	settled_amount_minor INTEGER,
	settled_currency     TEXT,

	category_source      TEXT CHECK (category_source IN ('rule','user','llm')),
	rule_id              INTEGER REFERENCES rules(id),
	ignored              INTEGER NOT NULL DEFAULT 0,
	needs_review         INTEGER NOT NULL DEFAULT 0,
	review_reasons       TEXT,                    -- JSON array of strings
	possible_dup_of      INTEGER REFERENCES transactions(id),
	parse_path           TEXT,                    -- ai | fallback | manual
	excerpt              TEXT,                    -- <= 200 chars around the amount
	transfer_group_id    INTEGER,
	refund_of_id         INTEGER REFERENCES transactions(id),
	confirmed_at         TEXT
);
CREATE UNIQUE INDEX transactions_bank_ref ON transactions(account_id, bank_ref) WHERE bank_ref IS NOT NULL;

-- Effective values: the owner's correction wins over the parser.
CREATE VIEW ledger AS
SELECT
	t.id,
	t.source,
	t.account_id,
	COALESCE(t.user_direction, t.parsed_direction)        AS direction,
	COALESCE(t.user_amount_minor, t.parsed_amount_minor)  AS amount_minor,
	COALESCE(t.user_currency, t.parsed_currency)          AS currency,
	COALESCE(t.user_counterparty, t.parsed_counterparty)  AS counterparty,
	COALESCE(t.user_occurred_at, t.parsed_occurred_at, t.received_at) AS occurred_at,
	COALESCE(t.user_category_id, t.parsed_category_id)    AS category_id,
	t.note, t.ignored, t.needs_review, t.review_reasons, t.possible_dup_of,
	t.parse_path, t.excerpt, t.transfer_group_id, t.refund_of_id, t.confirmed_at
FROM transactions t;

CREATE INDEX transactions_occurred ON transactions(COALESCE(user_occurred_at, parsed_occurred_at, received_at));

INSERT INTO categories (name, kind) VALUES
	('Food & drink', 'spend'), ('Groceries', 'spend'), ('Transport', 'spend'),
	('Shopping', 'spend'), ('Bills & utilities', 'spend'), ('Entertainment', 'spend'),
	('Health', 'spend'), ('Other spend', 'spend'),
	('Salary', 'income'), ('Transfers in', 'income'), ('Refunds', 'both'), ('Other income', 'income');
