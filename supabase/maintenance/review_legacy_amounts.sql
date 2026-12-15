-- Read-only: historical zero/negative amounts need review, never automatic ABS.
-- Can be run before or after the transfer migration.
SELECT id, user_id, type, amount, account_id, category_id, note, transaction_date
FROM public.transactions
WHERE amount <= 0
ORDER BY user_id, transaction_date, id;
