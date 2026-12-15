BEGIN;

-- Production may use TEXT with a CHECK instead of the enum in schema.sql.
-- Replace only the known type rule, keeping every other existing constraint.
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_type_check
  CHECK (type IN ('income', 'expense', 'transfer'));
-- Preserve legacy zero/negative amounts and their existing balance effects.
-- NOT VALID skips the historical scan, while enforcing every INSERT/UPDATE.
ALTER TABLE public.transactions ADD CONSTRAINT transactions_positive_amount_check
  CHECK (amount > 0) NOT VALID;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS to_account_id UUID
    CONSTRAINT transactions_to_account_id_fkey REFERENCES public.accounts(id) ON DELETE RESTRICT;

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.transactions ADD CONSTRAINT transactions_transfer_accounts_check CHECK (
  (type = 'transfer' AND account_id IS NOT NULL AND to_account_id IS NOT NULL
    AND account_id <> to_account_id AND category_id IS NULL)
  OR (type <> 'transfer' AND to_account_id IS NULL)
);

ALTER TABLE public.categories ADD CONSTRAINT categories_non_transfer_check CHECK (type <> 'transfer');
CREATE INDEX idx_transactions_to_account_id ON public.transactions(to_account_id) WHERE to_account_id IS NOT NULL;
CREATE INDEX idx_transactions_account_id ON public.transactions(account_id);

-- Invoker security preserves RLS; row locks also serialize concurrent account deletion.
CREATE OR REPLACE FUNCTION public.validate_transfer_accounts()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  owned_accounts INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.type = 'transfer' AND NEW.type <> 'transfer' THEN
      RAISE EXCEPTION 'Jenis transaksi transfer tidak dapat diubah';
    END IF;
  END IF;
  IF NEW.type = 'transfer' THEN
    SELECT count(*) INTO owned_accounts FROM (
      SELECT id FROM public.accounts
      WHERE id IN (NEW.account_id, NEW.to_account_id) AND user_id = NEW.user_id
      ORDER BY id FOR KEY SHARE
    ) AS owned;
    IF owned_accounts <> 2 THEN
      RAISE EXCEPTION 'Pilih dua dompet berbeda yang merupakan milik Anda';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_transfer_accounts
  BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.validate_transfer_accounts();

CREATE OR REPLACE FUNCTION public.prevent_transfer_account_deletion()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- auth.users ON DELETE CASCADE also removes transactions in this statement.
  -- Nested deletes remain protected by the foreign keys and transaction checks.
  IF pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.transactions
    WHERE type = 'transfer' AND (account_id = OLD.id OR to_account_id = OLD.id)
  ) THEN
    RAISE EXCEPTION 'Dompet masih digunakan oleh transfer. Ubah atau hapus transfer terkait terlebih dahulu.';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER prevent_transfer_account_deletion
  BEFORE DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_transfer_account_deletion();

-- Preserve the existing view column order, including sort_order if already present.
-- CREATE OR REPLACE VIEW cannot reorder existing columns in deployed databases.
DO $$
DECLARE
  view_columns TEXT;
  balance_expression TEXT := 'COALESCE((SELECT SUM(CASE
    WHEN t.type = ''transfer'' AND t.to_account_id = a.id THEN t.amount
    WHEN t.type IN (''expense'', ''transfer'') AND t.account_id = a.id THEN -t.amount
    WHEN t.type = ''income'' AND t.account_id = a.id THEN t.amount
    ELSE 0 END)
    FROM public.transactions t
    WHERE t.user_id = a.user_id AND (t.account_id = a.id OR t.to_account_id = a.id)), 0) AS balance';
BEGIN
  SELECT string_agg(
    CASE WHEN column_name = 'balance' THEN balance_expression ELSE format('a.%I', column_name) END,
    ', ' ORDER BY ordinal_position
  ) INTO view_columns FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'accounts_with_balance';
  IF view_columns IS NULL THEN
    view_columns := 'a.id, a.user_id, a.name, a.created_at, ' || balance_expression || ', a.sort_order';
  ELSIF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts_with_balance' AND column_name = 'sort_order'
  ) THEN
    view_columns := view_columns || ', a.sort_order';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.accounts_with_balance WITH (security_invoker = true) AS SELECT '
    || view_columns || ' FROM public.accounts a';
END;
$$;

-- Read-only suggestions, never an automatic merge. Equal timestamps are intentional:
-- the old bulk INSERT assigned the same now() timestamp to both sides.
CREATE VIEW public.legacy_transfer_candidates WITH (security_invoker = true) AS
SELECT
  outgoing.user_id,
  outgoing.id AS outgoing_id,
  incoming.id AS incoming_id,
  outgoing.account_id AS from_account_id,
  incoming.account_id AS to_account_id,
  outgoing.amount,
  outgoing.transaction_date,
  outgoing.created_at,
  CASE WHEN outgoing.note = 'Transfer Keluar' THEN NULL
    ELSE substring(outgoing.note FROM length('Transfer Keluar: ') + 1) END AS note,
  count(*) OVER (PARTITION BY outgoing.id) AS outgoing_candidate_count,
  count(*) OVER (PARTITION BY incoming.id) AS incoming_candidate_count
FROM public.transactions outgoing
JOIN public.transactions incoming ON
  incoming.user_id = outgoing.user_id
  AND incoming.type = 'income' AND incoming.category_id IS NULL
  AND incoming.amount = outgoing.amount
  AND incoming.transaction_date = outgoing.transaction_date
  AND incoming.created_at = outgoing.created_at
  AND incoming.account_id <> outgoing.account_id
  AND incoming.note = CASE WHEN outgoing.note = 'Transfer Keluar' THEN 'Transfer Masuk'
    ELSE 'Transfer Masuk: ' || substring(outgoing.note FROM length('Transfer Keluar: ') + 1) END
JOIN public.accounts source ON source.id = outgoing.account_id AND source.user_id = outgoing.user_id
JOIN public.accounts destination ON destination.id = incoming.account_id AND destination.user_id = outgoing.user_id
WHERE outgoing.type = 'expense' AND outgoing.category_id IS NULL
  AND (outgoing.note = 'Transfer Keluar' OR outgoing.note LIKE 'Transfer Keluar: %');

COMMIT;
