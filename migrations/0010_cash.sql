-- ATM withdrawals get a category of their own instead of sitting uncategorised.
INSERT OR IGNORE INTO categories (name, kind) VALUES ('Cash', 'spend');
UPDATE transactions SET parsed_category_id = (SELECT id FROM categories WHERE name = 'Cash'), category_source = 'rule'
	WHERE parsed_category_id IS NULL AND user_category_id IS NULL AND parsed_direction = 'debit'
	  AND (lower(parsed_counterparty) LIKE 'atm withdrawal%' OR lower(parsed_counterparty) LIKE 'atm cash%' OR lower(parsed_counterparty) LIKE 'cash withdrawal%');
