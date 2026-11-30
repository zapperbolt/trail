-- Subscriptions the owner adds by hand, for ones the alerts have not shown yet.
CREATE TABLE manual_recurring (
	id           INTEGER PRIMARY KEY,
	name         TEXT NOT NULL,
	amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
	cadence      TEXT NOT NULL CHECK (cadence IN ('weekly','monthly','yearly')),
	-- A day it is charged, "YYYY-MM-DD". Later dates are worked out from it.
	anchor_date  TEXT NOT NULL
);
