-- Marks a refund Trail made itself (netPaidBack): money in the owner saved as "money in",
-- under a category that lowers spending. When that category changes type or is deleted,
-- only these turn back into money in; a refund the owner chose by hand stays a refund.
--
-- Rows from before this migration are not marked, so they stay as they are.
-- Same table, so the existing row-level security policy and grants cover it.
ALTER TABLE transactions ADD COLUMN auto_refund boolean NOT NULL DEFAULT false;
