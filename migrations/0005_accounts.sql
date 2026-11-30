-- Accounts page: what kind of account it is, a card linked to the account it
-- draws from, and an optional balance the owner (or a statement) supplies.
ALTER TABLE accounts ADD COLUMN kind TEXT NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank','credit'));
ALTER TABLE accounts ADD COLUMN linked_to INTEGER REFERENCES accounts(id);
ALTER TABLE accounts ADD COLUMN balance_minor INTEGER;
ALTER TABLE accounts ADD COLUMN balance_at TEXT;

-- Which way the money moved, kept apart from the direction so a row that
-- becomes a transfer still counts the right way in an account's balance.
ALTER TABLE transactions ADD COLUMN flow TEXT CHECK (flow IN ('out','in'));
UPDATE transactions SET flow = CASE
	WHEN parsed_direction = 'debit' THEN 'out'
	WHEN parsed_direction IN ('credit','refund') THEN 'in'
	WHEN bank_ref LIKE 'stmt:%:out:%' THEN 'out'
	WHEN bank_ref LIKE 'stmt:%:in:%' THEN 'in'
END;
