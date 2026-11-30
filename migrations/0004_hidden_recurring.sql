-- Repeating charges the owner said are not subscriptions (for example a weekly
-- grocery shop that happens to be regular). `key` is the folded merchant name.
CREATE TABLE hidden_recurring (
	key        TEXT PRIMARY KEY,
	name       TEXT NOT NULL,
	hidden_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
