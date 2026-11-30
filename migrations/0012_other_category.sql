-- One "Other" category that fits money out and money in, so every category
-- list has it. "Other spend" becomes it where it still exists; anything filed
-- there stays filed. Money in under Other is not income.
UPDATE categories SET name = 'Other', kind = 'both', money_in = NULL
	WHERE name = 'Other spend' AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Other');
INSERT OR IGNORE INTO categories (name, kind) VALUES ('Other', 'both');
UPDATE categories SET kind = 'both', money_in = NULL WHERE name = 'Other';
