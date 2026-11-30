-- A card is only a number under its account: it has no name, type or balance of its own.
UPDATE accounts SET nickname = NULL, kind = 'bank', is_savings = 0, balance_minor = NULL, balance_at = NULL
	WHERE linked_to IS NOT NULL;
