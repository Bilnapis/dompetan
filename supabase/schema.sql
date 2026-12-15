-- =============================================
-- Dompetan - Database Schema
-- Jalankan skrip ini di Supabase SQL Editor
-- =============================================

-- ── 1. Create Custom Enum Type ──────────

CREATE TYPE transaction_type AS ENUM ('income', 'expense', 'transfer');

-- ── 2. Create Tables ────────────────────

-- Tabel Pengaturan Pengguna
CREATE TABLE user_settings (
  user_id           UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  month_start_date  INTEGER NOT NULL DEFAULT 1 CHECK (month_start_date BETWEEN 1 AND 31),
  weekend_behavior  TEXT NOT NULL DEFAULT 'none' CHECK (weekend_behavior IN ('none', 'previous_friday', 'next_monday')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tabel Pos Keuangan / Dompet
CREATE TABLE accounts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tabel Kategori
CREATE TABLE categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  type        transaction_type NOT NULL CHECK (type <> 'transfer'),
  budget_limit DECIMAL(15, 2) NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tabel Transaksi
CREATE TABLE transactions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount            DECIMAL(15, 2) NOT NULL CHECK (amount > 0),
  type              transaction_type NOT NULL,
  account_id        UUID REFERENCES accounts(id) ON DELETE SET NULL,
  to_account_id     UUID CONSTRAINT transactions_to_account_id_fkey REFERENCES accounts(id) ON DELETE RESTRICT,
  category_id       UUID REFERENCES categories(id) ON DELETE SET NULL,
  note              TEXT,
  transaction_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT transactions_transfer_accounts_check CHECK (
    (type = 'transfer' AND account_id IS NOT NULL AND to_account_id IS NOT NULL
      AND account_id <> to_account_id AND category_id IS NULL)
    OR (type <> 'transfer' AND to_account_id IS NULL)
  )
);

-- Tabel Budget per Kategori (Per Bulan)
CREATE TABLE category_budgets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  month       TEXT NOT NULL, -- Format: 'YYYY-MM'
  amount      DECIMAL(15, 2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, category_id, month)
);

-- ── 3. Create Indexes ───────────────────

-- Index untuk query per user
CREATE INDEX idx_accounts_user_id ON accounts(user_id);
CREATE INDEX idx_categories_user_id ON categories(user_id);
CREATE INDEX idx_transactions_user_id ON transactions(user_id);

-- Index untuk query transaksi berdasarkan tanggal
CREATE INDEX idx_transactions_date ON transactions(transaction_date DESC);

-- Index untuk filter transaksi per user + tanggal (composite)
CREATE INDEX idx_transactions_user_date ON transactions(user_id, transaction_date DESC);

-- Index untuk filter berdasarkan tipe transaksi
CREATE INDEX idx_transactions_user_type ON transactions(user_id, type);
CREATE INDEX idx_transactions_account_id ON transactions(account_id);
CREATE INDEX idx_transactions_to_account_id ON transactions(to_account_id) WHERE to_account_id IS NOT NULL;

-- ── 4. Enable Row Level Security ────────

ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE category_budgets ENABLE ROW LEVEL SECURITY;

-- ── 5. RLS Policies - Settings ──────────

CREATE POLICY "Users can view own settings" ON user_settings FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own settings" ON user_settings FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own settings" ON user_settings FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ── 6. RLS Policies - Accounts ──────────

-- User hanya bisa melihat akun miliknya
CREATE POLICY "Users can view own accounts"
  ON accounts FOR SELECT USING (auth.uid() = user_id);

-- User hanya bisa membuat akun untuk dirinya sendiri
CREATE POLICY "Users can create own accounts"
  ON accounts FOR INSERT WITH CHECK (auth.uid() = user_id);

-- User hanya bisa mengubah akun miliknya
CREATE POLICY "Users can update own accounts"
  ON accounts FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- User hanya bisa menghapus akun miliknya
CREATE POLICY "Users can delete own accounts"
  ON accounts FOR DELETE USING (auth.uid() = user_id);

-- ── 7. RLS Policies - Categories ────────

-- User hanya bisa melihat kategori miliknya
CREATE POLICY "Users can view own categories"
  ON categories
  FOR SELECT
  USING (auth.uid() = user_id);

-- User hanya bisa membuat kategori untuk dirinya sendiri
CREATE POLICY "Users can create own categories"
  ON categories
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- User hanya bisa mengubah kategori miliknya
CREATE POLICY "Users can update own categories"
  ON categories
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- User hanya bisa menghapus kategori miliknya
CREATE POLICY "Users can delete own categories"
  ON categories
  FOR DELETE
  USING (auth.uid() = user_id);

-- ── 8. RLS Policies - Transactions ──────

-- User hanya bisa melihat transaksi miliknya
CREATE POLICY "Users can view own transactions"
  ON transactions
  FOR SELECT
  USING (auth.uid() = user_id);

-- User hanya bisa membuat transaksi untuk dirinya sendiri
CREATE POLICY "Users can create own transactions"
  ON transactions
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- User hanya bisa mengubah transaksi miliknya
CREATE POLICY "Users can update own transactions"
  ON transactions
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- User hanya bisa menghapus transaksi miliknya
CREATE POLICY "Users can delete own transactions"
  ON transactions
  FOR DELETE
  USING (auth.uid() = user_id);

-- ── 9. RLS Policies - Category Budgets ──

CREATE POLICY "Users can manage their own category budgets"
  ON category_budgets
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ── 9. Default Categories & Account (Optional) ───
-- Fungsi untuk membuat kategori dan dompet default saat user baru mendaftar

CREATE OR REPLACE FUNCTION create_default_categories()
RETURNS TRIGGER AS $$
DECLARE
  new_account_id UUID;
BEGIN
  -- Buat Pengaturan Default
  INSERT INTO user_settings (user_id, month_start_date, weekend_behavior) VALUES (NEW.id, 1, 'none');

  -- Buat Dompet/Account Default
  INSERT INTO accounts (user_id, name) VALUES (NEW.id, 'Tunai') RETURNING id INTO new_account_id;

  -- Kategori Pemasukan Default
  INSERT INTO categories (user_id, name, type) VALUES
    (NEW.id, 'Gaji', 'income'),
    (NEW.id, 'Freelance', 'income'),
    (NEW.id, 'Investasi', 'income'),
    (NEW.id, 'Lainnya', 'income');

  -- Kategori Pengeluaran Default
  INSERT INTO categories (user_id, name, type) VALUES
    (NEW.id, 'Makanan & Minuman', 'expense'),
    (NEW.id, 'Transportasi', 'expense'),
    (NEW.id, 'Belanja', 'expense'),
    (NEW.id, 'Tagihan & Utilitas', 'expense'),
    (NEW.id, 'Hiburan', 'expense'),
    (NEW.id, 'Kesehatan', 'expense'),
    (NEW.id, 'Pendidikan', 'expense'),
    (NEW.id, 'Lainnya', 'expense');

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger: jalankan saat user baru mendaftar
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION create_default_categories();

-- Transfer validation, account balances, and legacy review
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
