-- Run as database administrator, in a maintenance window, after review.
-- Populate ONLY reviewed pairs below. An empty list changes no transactions.
-- Backups are private and retain both original records and the surviving ID.
BEGIN;

CREATE TEMP TABLE reviewed_transfer_pairs (
  outgoing_id UUID PRIMARY KEY,
  incoming_id UUID NOT NULL UNIQUE,
  CHECK (outgoing_id <> incoming_id)
) ON COMMIT DROP;

-- INSERT INTO reviewed_transfer_pairs (outgoing_id, incoming_id) VALUES
--   ('reviewed-outgoing-uuid', 'reviewed-incoming-uuid');

-- Block concurrent writes while validating pairs, taking snapshots, and merging.
LOCK TABLE public.accounts, public.transactions IN SHARE ROW EXCLUSIVE MODE;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS private.transfer_migration_backups (
  outgoing_id UUID PRIMARY KEY,
  incoming_id UUID NOT NULL UNIQUE,
  transfer_id UUID NOT NULL,
  outgoing_record JSONB NOT NULL,
  incoming_record JSONB NOT NULL,
  migrated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON private.transfer_migration_backups FROM PUBLIC;
ALTER TABLE private.transfer_migration_backups ENABLE ROW LEVEL SECURITY;

CREATE TEMP TABLE balances_before_transfer_merge ON COMMIT DROP AS
SELECT id, user_id, balance FROM public.accounts_with_balance;

DO $$
DECLARE
  pair RECORD;
  candidate RECORD;
BEGIN
  FOR pair IN SELECT * FROM reviewed_transfer_pairs LOOP
    SELECT * INTO candidate FROM public.legacy_transfer_candidates
    WHERE outgoing_id = pair.outgoing_id AND incoming_id = pair.incoming_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pasangan transfer tidak valid atau sudah berubah: %, %', pair.outgoing_id, pair.incoming_id;
    END IF;

    INSERT INTO private.transfer_migration_backups (
      outgoing_id, incoming_id, transfer_id, outgoing_record, incoming_record
    ) SELECT outgoing.id, incoming.id, outgoing.id, to_jsonb(outgoing), to_jsonb(incoming)
      FROM public.transactions outgoing, public.transactions incoming
      WHERE outgoing.id = pair.outgoing_id AND incoming.id = pair.incoming_id;

    DELETE FROM public.transactions WHERE id = pair.incoming_id;
    UPDATE public.transactions SET
      type = 'transfer', to_account_id = candidate.to_account_id, note = candidate.note
    WHERE id = pair.outgoing_id;
  END LOOP;

  IF EXISTS (
    (SELECT id, user_id, balance FROM balances_before_transfer_merge
     EXCEPT SELECT id, user_id, balance FROM public.accounts_with_balance)
    UNION ALL
    (SELECT id, user_id, balance FROM public.accounts_with_balance
     EXCEPT SELECT id, user_id, balance FROM balances_before_transfer_merge)
  ) THEN
    RAISE EXCEPTION 'Saldo berubah saat migrasi. Seluruh penggabungan dibatalkan.';
  END IF;
END;
$$;

COMMIT;
