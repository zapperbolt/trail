-- More than one person. These tables are only used in the first database,
-- which doubles as the directory of who has an account; each person's money
-- data lives in a database of their own.
CREATE TABLE users (
	id          INTEGER PRIMARY KEY,
	email       TEXT NOT NULL UNIQUE,
	-- Which database holds this person's data: 0 is the first one, n is DBn.
	db_slot     INTEGER NOT NULL UNIQUE,
	-- The private address their bank alerts are forwarded to.
	inbox       TEXT NOT NULL UNIQUE,
	is_admin    INTEGER NOT NULL DEFAULT 0,
	created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Addresses the host has invited. An account is made the first time one signs in.
CREATE TABLE invites (
	email       TEXT PRIMARY KEY,
	created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One-time sign-in codes. Only a hash of the code is kept.
CREATE TABLE login_codes (
	email        TEXT PRIMARY KEY,
	code_hash    TEXT NOT NULL,
	expires_at   TEXT NOT NULL,
	tries        INTEGER NOT NULL DEFAULT 0,
	sent         INTEGER NOT NULL DEFAULT 1,
	window_start TEXT NOT NULL
);

ALTER TABLE passkeys ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;
