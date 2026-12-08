-- Changes how alert formats are learned (0004 made email_templates).
--
-- The wording around a payee can hold something of the person's, such as their name in
-- "from MR EXAMPLE to". So a row is written to email_templates only once two different
-- people have taught the very same wording: what two people's alerts share is the bank's.
-- `seen` there now counts people, and a row is written at 2 and used from 2.
--
-- Until then the wording waits here. Nothing readable: a SHA-256 of the sender, subject,
-- direction and wording, and who taught it, so that the same person teaching it again
-- does not count as a second. The row goes when a second person teaches the same wording
-- (it is then written to email_templates), or with the person. No row-level security: it
-- is read to see whether someone else came first.
CREATE TABLE email_template_sightings (
	wording_sha256 text PRIMARY KEY,
	user_id        bigint NOT NULL DEFAULT app_user() REFERENCES users(id) ON DELETE CASCADE,
	created_at     text NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
);
GRANT SELECT, INSERT, UPDATE, DELETE ON email_template_sightings TO trail_app;
