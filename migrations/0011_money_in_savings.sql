-- What money coming in counts as, per category:
--   earned  income you earn (salary, pay): the only thing shown as Income
--   other   money in that is not earned (allowance, gifts, transfers in)
--   offset  money that lowers spending instead (paid back, cashback)
-- Spending categories leave it empty.
ALTER TABLE categories ADD COLUMN money_in TEXT CHECK (money_in IN ('earned','other','offset'));
UPDATE categories SET money_in = 'earned' WHERE kind = 'income' AND name IN ('Salary', 'Other income');
UPDATE categories SET money_in = 'offset'
	WHERE name = 'Cashback' OR id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'paid_back_category');
UPDATE categories SET money_in = 'other' WHERE kind = 'income' AND money_in IS NULL;

-- Money already filed under an offset category (cashback until now) lowers spending like a refund.
UPDATE transactions SET parsed_direction = 'refund'
	WHERE parsed_direction = 'credit' AND user_direction IS NULL
	  AND COALESCE(user_category_id, parsed_category_id) IN (SELECT id FROM categories WHERE money_in = 'offset');
UPDATE transactions SET user_direction = 'refund'
	WHERE user_direction = 'credit'
	  AND COALESCE(user_category_id, parsed_category_id) IN (SELECT id FROM categories WHERE money_in = 'offset');

-- A savings account: a bank account whose money is put aside.
ALTER TABLE accounts ADD COLUMN is_savings INTEGER NOT NULL DEFAULT 0;
