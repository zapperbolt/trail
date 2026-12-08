-- seed_user() can be asked for twice at once: two first sign-ins arriving together both
-- find no categories yet. The second used to fail on the unique name and that sign-in
-- showed an error. Now what is already there is left alone, so running it again is harmless.
-- Replacing it keeps 0001's EXECUTE grant to trail_app. Same rows in the same order as 0002.
CREATE OR REPLACE FUNCTION seed_user() RETURNS void
	LANGUAGE sql
	AS $$
	INSERT INTO categories (name, kind, money_in) VALUES
		('Food & drink', 'spend', NULL), ('Groceries', 'spend', NULL), ('Transport', 'spend', NULL),
		('Shopping', 'spend', NULL), ('Bills & utilities', 'spend', NULL), ('Entertainment', 'spend', NULL),
		('Health', 'spend', NULL), ('Other', 'both', NULL),
		('Salary', 'income', 'earned'), ('Transfers in', 'income', 'other'), ('Refunds', 'both', NULL),
		('Other income', 'income', 'earned'),
		('Allowance', 'income', 'other'), ('Paid back', 'income', 'offset'), ('Cashback', 'income', 'offset'),
		('Cash', 'spend', NULL)
	ON CONFLICT DO NOTHING;
	INSERT INTO settings (key, value)
		SELECT 'paid_back_category', id::text FROM categories WHERE name = 'Paid back' AND user_id = app_user()
	ON CONFLICT DO NOTHING;
	$$;
