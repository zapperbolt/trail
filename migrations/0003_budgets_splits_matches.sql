-- Budgets, split transactions and dismissed match suggestions.

-- One budget per category. The overall monthly budget lives in settings
-- under the key 'budget_overall' (minor units, SGD).
CREATE TABLE budgets (
	category_id   INTEGER PRIMARY KEY REFERENCES categories(id),
	amount_minor  INTEGER NOT NULL CHECK (amount_minor > 0)
);

-- A split carves part of a transaction out into another category. Whatever is
-- left stays in the transaction's own category, so the parts always add up to
-- the amount the bank reported.
CREATE TABLE splits (
	id              INTEGER PRIMARY KEY,
	transaction_id  INTEGER NOT NULL REFERENCES transactions(id),
	category_id     INTEGER REFERENCES categories(id),
	amount_minor    INTEGER NOT NULL CHECK (amount_minor > 0),
	note            TEXT
);
CREATE INDEX splits_transaction ON splits(transaction_id);

-- Transfer and refund pairs are suggestions the owner confirms. A pair
-- the owner said no to is remembered here so it is not suggested again.
CREATE TABLE dismissed_matches (
	kind  TEXT NOT NULL CHECK (kind IN ('transfer','refund','double')),
	a_id  INTEGER NOT NULL,
	b_id  INTEGER NOT NULL,
	PRIMARY KEY (kind, a_id, b_id)
);

-- One row per category part: the remainder of each transaction, plus one row
-- per split. Category totals and budgets read this instead of `ledger`.
CREATE VIEW ledger_parts AS
SELECT l.id AS transaction_id, l.direction, l.currency, l.occurred_at, l.ignored,
       l.possible_dup_of, l.confirmed_at, l.category_id,
       l.amount_minor - COALESCE((SELECT SUM(s.amount_minor) FROM splits s WHERE s.transaction_id = l.id), 0) AS amount_minor
FROM ledger l
UNION ALL
SELECT l.id AS transaction_id, l.direction, l.currency, l.occurred_at, l.ignored,
       l.possible_dup_of, l.confirmed_at, s.category_id, s.amount_minor
FROM splits s JOIN ledger l ON l.id = s.transaction_id;
