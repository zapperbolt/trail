-- Sign-in limits and "sign out everywhere".
--
-- auth_limits: counters for wrong sign-in tries (per address, per email, and one for the
-- host passcode) and the passkey challenges already used. They were in the key-value
-- store, where a counter could lose hits that arrived together and every try cost a
-- write from a small daily allowance. No row-level security: like login_codes, these
-- are read before anyone is signed in. Rows are removed once expires_at has passed.
CREATE TABLE auth_limits (
	key        text PRIMARY KEY,
	n          integer NOT NULL,
	-- UTC ISO text, compared as text like every other timestamp here.
	expires_at text NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth_limits TO trail_app;

-- Which sign-in round a person is on. A session cookie carries the round it was made in;
-- raising this signs every older cookie out.
ALTER TABLE users ADD COLUMN session_epoch integer NOT NULL DEFAULT 0;
