-- Read-only. Run after migrations 202612150001 and 202612150002.
-- Every pair must be reviewed, even when there is only one candidate.
SELECT * FROM public.legacy_transfer_candidates
ORDER BY user_id, transaction_date, created_at, outgoing_id, incoming_id;

-- Old transfer-like rows without a candidate: missing side, edited details,
-- missing account, or different creation timestamps. Do not merge by guesswork.
SELECT t.* FROM public.transactions t
WHERE t.category_id IS NULL AND (
  (t.type = 'expense' AND (t.note = 'Transfer Keluar' OR t.note LIKE 'Transfer Keluar: %'))
  OR (t.type = 'income' AND (t.note = 'Transfer Masuk' OR t.note LIKE 'Transfer Masuk: %'))
) AND NOT EXISTS (
  SELECT 1 FROM public.legacy_transfer_candidates c
  WHERE c.outgoing_id = t.id OR c.incoming_id = t.id
)
ORDER BY t.user_id, t.transaction_date, t.created_at, t.id;
