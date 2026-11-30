-- Money a friend pays back lowers spending instead of counting as income. The
-- category that means "paid back" is remembered by id, so renaming it is safe.
INSERT INTO settings (key, value) SELECT 'paid_back_category', id FROM categories WHERE name = 'Paid back'
	ON CONFLICT(key) DO NOTHING;
UPDATE transactions SET parsed_direction = 'refund'
	WHERE parsed_direction = 'credit' AND user_direction IS NULL
	  AND COALESCE(user_category_id, parsed_category_id) = (SELECT id FROM categories WHERE name = 'Paid back');
UPDATE transactions SET user_direction = 'refund'
	WHERE user_direction = 'credit'
	  AND COALESCE(user_category_id, parsed_category_id) = (SELECT id FROM categories WHERE name = 'Paid back');

-- Something to save towards.
CREATE TABLE goals (
	id           INTEGER PRIMARY KEY,
	name         TEXT NOT NULL,
	target_minor INTEGER NOT NULL CHECK (target_minor > 0),
	saved_minor  INTEGER NOT NULL DEFAULT 0 CHECK (saved_minor >= 0),
	target_date  TEXT                          -- "YYYY-MM-DD", optional
);

-- Face ID / fingerprint / security key unlock. The private key never leaves the device.
CREATE TABLE passkeys (
	id          TEXT PRIMARY KEY,              -- credential id, base64url
	public_key  TEXT NOT NULL,                 -- SPKI, base64url
	counter     INTEGER NOT NULL DEFAULT 0,
	name        TEXT NOT NULL,
	created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
