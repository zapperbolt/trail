-- Brings a database with 0001 applied to the shape the code expects: the D1
-- migrations 0011–0013 (what money in counts as, savings accounts, one Other
-- category), and money columns and the passkey counter 64-bit as SQLite's were.
-- 0001 is never edited: the Neon project's main branch already has it applied.

-- What money coming in counts as: earned (the only Income), other (not
-- earned), offset (lowers spending, like paid back or cashback). Spending
-- categories and Other leave it empty.
ALTER TABLE categories ADD COLUMN money_in TEXT CHECK (money_in IN ('earned','other','offset'));

-- A savings account: a bank account whose money is put aside.
ALTER TABLE accounts ADD COLUMN is_savings INTEGER NOT NULL DEFAULT 0;

-- The views read transactions' amount columns, so they come down while the
-- columns widen and go back up as 0001 made them. The one change: SUM of a
-- bigint is numeric, so the split total is cast back and amount_minor stays bigint.
DROP VIEW ledger_parts;
DROP VIEW ledger;

ALTER TABLE accounts         ALTER COLUMN balance_minor        TYPE bigint;
ALTER TABLE transactions     ALTER COLUMN parsed_amount_minor  TYPE bigint,
                             ALTER COLUMN user_amount_minor    TYPE bigint,
                             ALTER COLUMN settled_amount_minor TYPE bigint;
ALTER TABLE budgets          ALTER COLUMN amount_minor         TYPE bigint;
ALTER TABLE splits           ALTER COLUMN amount_minor         TYPE bigint;
ALTER TABLE manual_recurring ALTER COLUMN amount_minor         TYPE bigint;
ALTER TABLE goals            ALTER COLUMN target_minor         TYPE bigint,
                             ALTER COLUMN saved_minor          TYPE bigint;
ALTER TABLE passkeys         ALTER COLUMN counter              TYPE bigint;

-- Effective values: the owner's correction wins over the parser (D14).
-- security_invoker so the reader's row-level security applies through the view.
CREATE VIEW ledger WITH (security_invoker = true) AS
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

-- One row per category part: the remainder of each transaction, plus one row
-- per split. Category totals and budgets read this instead of `ledger`.
CREATE VIEW ledger_parts WITH (security_invoker = true) AS
SELECT l.id AS transaction_id, l.direction, l.currency, l.occurred_at, l.ignored,
       l.possible_dup_of, l.confirmed_at, l.category_id,
       l.amount_minor - COALESCE((SELECT SUM(s.amount_minor) FROM splits s WHERE s.transaction_id = l.id), 0)::bigint AS amount_minor
FROM ledger l
UNION ALL
SELECT l.id AS transaction_id, l.direction, l.currency, l.occurred_at, l.ignored,
       l.possible_dup_of, l.confirmed_at, s.category_id, s.amount_minor
FROM splits s JOIN ledger l ON l.id = s.transaction_id;

-- The app only reads the views.
GRANT SELECT ON ledger, ledger_parts TO trail_app;

-- A new person's starting categories and settings. Runs for app_user().
-- Replacing it keeps 0001's EXECUTE grant to trail_app.
CREATE OR REPLACE FUNCTION seed_user() RETURNS void
	LANGUAGE sql
	AS $$
	-- In the order a D1 database got them from migrations 0001–0013 (seed.test.ts checks).
	INSERT INTO categories (name, kind, money_in) VALUES
		('Food & drink', 'spend', NULL), ('Groceries', 'spend', NULL), ('Transport', 'spend', NULL),
		('Shopping', 'spend', NULL), ('Bills & utilities', 'spend', NULL), ('Entertainment', 'spend', NULL),
		('Health', 'spend', NULL), ('Other', 'both', NULL),
		('Salary', 'income', 'earned'), ('Transfers in', 'income', 'other'), ('Refunds', 'both', NULL),
		('Other income', 'income', 'earned'),
		('Allowance', 'income', 'other'), ('Paid back', 'income', 'offset'), ('Cashback', 'income', 'offset'),
		('Cash', 'spend', NULL);
	INSERT INTO settings (key, value)
		SELECT 'paid_back_category', id::text FROM categories WHERE name = 'Paid back' AND user_id = app_user();
	$$;
