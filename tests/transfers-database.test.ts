import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const sql = (path: string) => readFile(new URL(`../supabase/${path}`, import.meta.url), 'utf8')
const userId = '11111111-1111-4111-8111-111111111111'
const otherUserId = '22222222-2222-4222-8222-222222222222'

// Minimal Supabase auth contract for an actual local PostgreSQL engine.
const authSchema = `
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT);
  CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE anon NOLOGIN;
`

// Legacy enum contract from the repository, before single-record transfers.
// Production's TEXT + CHECK variant is covered separately below.
const legacySchema = `
  CREATE TYPE transaction_type AS ENUM ('income', 'expense');
  CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, type transaction_type NOT NULL
  );
  CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    amount DECIMAL(15, 2) NOT NULL CHECK (amount > 0), type transaction_type NOT NULL,
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL, note TEXT,
    transaction_date DATE NOT NULL DEFAULT CURRENT_DATE, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
  ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own_accounts ON accounts FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  CREATE POLICY own_categories ON categories FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  CREATE POLICY own_transactions ON transactions FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  CREATE VIEW accounts_with_balance WITH (security_invoker = true) AS
    SELECT a.id, a.user_id, a.name, a.created_at,
      COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount WHEN t.type = 'expense' THEN -t.amount ELSE 0 END), 0) AS balance
    FROM accounts a LEFT JOIN transactions t ON a.id = t.account_id GROUP BY a.id;
`

async function balances(db: PGlite) {
  const { rows } = await db.query<{ id: string; balance: string }>('SELECT id, balance FROM accounts_with_balance ORDER BY id')
  return Object.fromEntries(rows.map(row => [row.id, Number(row.balance)]))
}

for (const setup of [
  'fresh schema',
  'upgraded legacy schema',
  'upgraded view with existing sort_order',
  'upgraded production text with CHECK constraints',
  'upgraded enum with a different name',
] as const) {
  test(setup, async t => {
    const db = new PGlite()
    try {
      await db.exec(authSchema)
      if (setup === 'fresh schema') {
        await db.exec(await sql('schema.sql'))
      } else {
        const existingSchema = setup.includes('production text')
          ? legacySchema
            .replace("CREATE TYPE transaction_type AS ENUM ('income', 'expense');", '')
            .replaceAll('type transaction_type NOT NULL', "type TEXT NOT NULL CHECK (type IN ('income', 'expense'))")
            .replace(' CHECK (amount > 0)', '')
          : setup.includes('different name')
            ? legacySchema.replaceAll('transaction_type', 'financial_entry_type')
            : legacySchema
        await db.exec(existingSchema)
        if (setup.includes('existing sort_order')) {
          await db.exec(`ALTER TABLE accounts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
            CREATE OR REPLACE VIEW accounts_with_balance WITH (security_invoker = true) AS
              SELECT a.id, a.user_id, a.name, a.created_at,
                COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) AS balance,
                a.sort_order FROM accounts a LEFT JOIN transactions t ON a.id = t.account_id GROUP BY a.id;`)
        }
        // Existing records, including balance adjustments, must survive migration.
        const seedUser = '33333333-3333-4333-8333-333333333333'
        await db.query('INSERT INTO auth.users (id) VALUES ($1)', [seedUser])
        const { rows: [{ id: seedAccount }] } = await db.query<{ id: string }>(
          `INSERT INTO accounts (user_id, name) VALUES ($1, 'Existing account') RETURNING id`, [seedUser],
        )
        await db.query(`INSERT INTO transactions (user_id, account_id, type, amount, note) VALUES
          ($1, $2, 'income', 1000000, 'Penyesuaian Saldo'), ($1, $2, 'expense', 250000, 'Existing expense')`, [seedUser, seedAccount])
        if (setup.includes('production text')) {
          await db.query(`INSERT INTO transactions (user_id, account_id, type, amount, note) VALUES
            ($1, $2, 'income', -50000, 'Historical negative amount'),
            ($1, $2, 'expense', 0, 'Historical zero amount')`, [seedUser, seedAccount])
        }
        const balancesBeforeUpgrade = await balances(db)
        const recordsBeforeUpgrade = await db.query('SELECT id, user_id, type, amount, note FROM transactions ORDER BY id')
        // Type preparation and use intentionally run as separate committed operations.
        await db.exec(await sql('migrations/202612150001_add_transfer_type.sql'))
        await db.exec(await sql('migrations/202612150002_single_record_transfers.sql'))
        assert.deepEqual(await balances(db), balancesBeforeUpgrade)
        assert.deepEqual((await db.query('SELECT id, user_id, type, amount, note FROM transactions ORDER BY id')).rows, recordsBeforeUpgrade.rows)
        if (setup.includes('production text')) {
          assert.equal((await db.query<{ type_name: string | null }>("SELECT to_regtype('public.transaction_type')::text AS type_name")).rows[0].type_name, null)
          assert.equal((await db.query<{ data_type: string }>(`SELECT data_type FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'type'`)).rows[0].data_type, 'text')
          await assert.rejects(db.query(`INSERT INTO transactions (user_id, type, amount) VALUES ($1, 'unknown', 100)`, [seedUser]))
          await assert.rejects(db.query(`INSERT INTO transactions (user_id, type, amount) VALUES ($1, 'income', 0)`, [seedUser]))
          await assert.rejects(db.query(`INSERT INTO transactions (user_id, type, amount) VALUES ($1, 'expense', -1)`, [seedUser]))
          const historicalAmounts = await db.exec(await sql('maintenance/review_legacy_amounts.sql'))
          assert.equal(historicalAmounts[0].rows.length, 2)
          const constraint = await db.query<{ convalidated: boolean }>(`SELECT convalidated FROM pg_constraint
            WHERE conrelid = 'public.transactions'::regclass AND conname = 'transactions_positive_amount_check'`)
          assert.equal(constraint.rows[0].convalidated, false)
          await assert.rejects(db.query(`UPDATE transactions SET note = 'Edited' WHERE amount <= 0`), /transactions_positive_amount_check/)
          await assert.rejects(db.exec(`ALTER TABLE transactions VALIDATE CONSTRAINT transactions_positive_amount_check`), /transactions_positive_amount_check/)
          assert.deepEqual(await balances(db), balancesBeforeUpgrade)
          assert.deepEqual((await db.query('SELECT id, user_id, type, amount, note FROM transactions ORDER BY id')).rows, recordsBeforeUpgrade.rows)
        }
        await db.query('DELETE FROM auth.users WHERE id = $1', [seedUser])
      }
      await db.query('INSERT INTO auth.users (id) VALUES ($1), ($2)', [userId, otherUserId])
      const { rows: accounts } = await db.query<{ id: string }>(
        `INSERT INTO accounts (user_id, name) VALUES ($1, 'BCA'), ($1, 'GoPay'), ($1, 'Tunai'), ($2, 'Other') RETURNING id`,
        [userId, otherUserId],
      )
      const [a, b, c, foreign] = accounts.map(row => row.id)
      const insert = async (from = a, to: string | null = b, amount = 150000, owner = userId) =>
        db.query<{ id: string }>(
          `INSERT INTO transactions (user_id, type, account_id, to_account_id, amount)
           VALUES ($1, 'transfer', $2, $3, $4) RETURNING id`, [owner, from, to, amount],
        )

      await t.test('one record CRUD updates both balances and preserves the total', async () => {
        const before = await balances(db)
        const { rows: [{ id }] } = await insert()
        assert.equal((await db.query('SELECT * FROM transactions WHERE id = $1', [id])).rows.length, 1)
        assert.deepEqual(await balances(db), { ...before, [a]: -150000, [b]: 150000 })
        await db.query(`UPDATE transactions SET amount = 225000, note = 'Edited', transaction_date = '2026-12-14' WHERE id = $1`, [id])
        assert.deepEqual(await balances(db), { ...before, [a]: -225000, [b]: 225000 })
        await db.query('UPDATE transactions SET account_id = $2, to_account_id = $3 WHERE id = $1', [id, b, c])
        assert.deepEqual(await balances(db), { ...before, [b]: -225000, [c]: 225000 })
        await assert.rejects(db.query(`UPDATE transactions SET type = 'expense', to_account_id = NULL WHERE id = $1`, [id]), /Jenis transaksi transfer/)
        await assert.rejects(db.query('DELETE FROM accounts WHERE id = $1', [b]), /Dompet masih digunakan/)
        await assert.rejects(db.query('DELETE FROM accounts WHERE id = $1', [c]), /Dompet masih digunakan/)
        await db.query('DELETE FROM transactions WHERE id = $1', [id])
        assert.deepEqual(await balances(db), before)
      })

      await t.test('rejects missing/same/foreign wallets, category, nonpositive amounts and invalid destinations', async () => {
        await assert.rejects(insert(a, a))
        await assert.rejects(insert(a, null))
        await assert.rejects(insert(foreign, b))
        await assert.rejects(insert(a, foreign))
        await assert.rejects(insert(a, b, 0))
        await assert.rejects(insert(a, b, -1))
        await assert.rejects(db.query(`INSERT INTO transactions (user_id, type, account_id, to_account_id, amount)
          VALUES ($1, 'income', $2, $3, 100)`, [userId, a, b]))
        await assert.rejects(db.query(`INSERT INTO categories (user_id, name, type) VALUES ($1, 'Invalid', 'transfer')`, [userId]))
        const { rows: [{ id: category }] } = await db.query<{ id: string }>(
          `INSERT INTO categories (user_id, name, type) VALUES ($1, 'Food', 'expense') RETURNING id`, [userId],
        )
        await assert.rejects(db.query(`INSERT INTO transactions (user_id, type, account_id, to_account_id, amount, category_id)
          VALUES ($1, 'transfer', $2, $3, 100, $4)`, [userId, a, b, category]))
        const { rows: [{ id }] } = await insert()
        await assert.rejects(db.query('UPDATE transactions SET to_account_id = $2 WHERE id = $1', [id, foreign]))
        await db.query('DELETE FROM transactions WHERE id = $1', [id])
      })

      await t.test('income, expense and uncategorized balance adjustments keep existing balances', async () => {
        const before = await balances(db)
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO transactions (user_id, type, account_id, amount, note)
           VALUES ($1, 'income', $2, 1000000, 'Penyesuaian Saldo'), ($1, 'expense', $2, 100000, 'Food') RETURNING id`,
          [userId, a],
        )
        const { rows: [{ id }] } = await insert()
        assert.deepEqual(await balances(db), { ...before, [a]: 750000, [b]: 150000 })
        await db.query('DELETE FROM transactions WHERE id = ANY($1::uuid[])', [[...rows.map(row => row.id), id]])
      })

      await t.test('RLS prevents another user reading, changing or deleting a transfer or using foreign wallets', async () => {
        const { rows: [{ id }] } = await insert()
        await db.exec(`GRANT USAGE ON SCHEMA public, auth TO authenticated;
          GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;`)
        await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [otherUserId])
        await db.exec('SET ROLE authenticated')
        try {
          assert.equal((await db.query('SELECT * FROM transactions WHERE id = $1', [id])).rows.length, 0)
          assert.equal((await db.query('UPDATE transactions SET amount = 1 WHERE id = $1 RETURNING id', [id])).rows.length, 0)
          assert.equal((await db.query('DELETE FROM transactions WHERE id = $1 RETURNING id', [id])).rows.length, 0)
          const visibleAccounts = await db.query<{ user_id: string }>('SELECT * FROM accounts_with_balance')
          assert.ok(visibleAccounts.rows.length > 0)
          assert.ok(visibleAccounts.rows.every(account => account.user_id === otherUserId))
          assert.equal((await db.query('SELECT * FROM legacy_transfer_candidates')).rows.length, 0)
          await assert.rejects(insert(foreign, a, 100, otherUserId))
          await assert.rejects(insert(a, b, 100, userId))
        } finally {
          await db.exec('RESET ROLE')
        }
        await db.query('DELETE FROM transactions WHERE id = $1', [id])
      })

      await t.test('review detects ambiguity, leaves adjustments/unmatched rows alone, and merge retains balances and backups', async () => {
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO transactions (user_id, type, account_id, amount, note, created_at) VALUES
           ($1, 'expense', $2, 50000, 'Transfer Keluar: Test', '2026-12-10T10:00:00Z'),
           ($1, 'income', $3, 50000, 'Transfer Masuk: Test', '2026-12-10T10:00:00Z'),
           ($1, 'expense', $2, 70000, 'Transfer Keluar', '2026-12-11T10:00:00Z'),
           ($1, 'expense', $2, 70000, 'Transfer Keluar', '2026-12-11T10:00:00Z'),
           ($1, 'income', $3, 70000, 'Transfer Masuk', '2026-12-11T10:00:00Z'),
           ($1, 'income', $3, 70000, 'Transfer Masuk', '2026-12-11T10:00:00Z'),
           ($1, 'income', $2, 90000, 'Penyesuaian Saldo', '2026-12-12T10:00:00Z'),
           ($1, 'expense', $2, 12345, 'Transfer Keluar', '2026-12-13T10:00:00Z') RETURNING id`,
          [userId, a, b],
        )
        const [outgoing, incoming] = rows.map(row => row.id)
        const { rows: candidates } = await db.query<{ outgoing_id: string; outgoing_candidate_count: number; incoming_candidate_count: number }>('SELECT * FROM legacy_transfer_candidates')
        assert.equal(candidates.length, 5)
        assert.equal(Number(candidates.find(row => row.outgoing_id === outgoing)!.outgoing_candidate_count), 1)
        assert.ok(candidates.filter(row => row.outgoing_id !== outgoing).every(row => Number(row.outgoing_candidate_count) === 2 && Number(row.incoming_candidate_count) === 2))
        const review = await db.exec(await sql('maintenance/review_legacy_transfers.sql'))
        assert.equal(review[1].rows.length, 1)
        const before = await balances(db)
        const merge = await sql('maintenance/merge_legacy_transfers.sql')
        // The shipped empty review list must not silently merge anything.
        await db.exec(merge)
        assert.equal((await db.query('SELECT * FROM transactions')).rows.length, 8)
        const approved = merge.replace('-- INSERT INTO reviewed_transfer_pairs (outgoing_id, incoming_id) VALUES\n--   (\'reviewed-outgoing-uuid\', \'reviewed-incoming-uuid\');',
          `INSERT INTO reviewed_transfer_pairs VALUES ('${outgoing}', '${incoming}');`)
        await db.exec(approved)
        assert.deepEqual(await balances(db), before)
        const { rows: [converted] } = await db.query<{ type: string; to_account_id: string; note: string }>('SELECT * FROM transactions WHERE id = $1', [outgoing])
        assert.equal(converted.type, 'transfer')
        assert.equal(converted.to_account_id, b)
        assert.equal(converted.note, 'Test')
        assert.equal((await db.query('SELECT * FROM transactions WHERE id = $1', [incoming])).rows.length, 0)
        assert.equal((await db.query('SELECT * FROM private.transfer_migration_backups')).rows.length, 1)
        assert.equal((await db.query('SELECT * FROM legacy_transfer_candidates')).rows.length, 4)

        // An invalid second pair must roll back an otherwise valid first pair.
        const invalidMerge = merge.replace('-- INSERT INTO reviewed_transfer_pairs (outgoing_id, incoming_id) VALUES\n--   (\'reviewed-outgoing-uuid\', \'reviewed-incoming-uuid\');',
          `INSERT INTO reviewed_transfer_pairs VALUES ('${rows[2].id}', '${rows[4].id}'), ('${rows[7].id}', '${rows[6].id}');`)
        await assert.rejects(db.exec(invalidMerge), /Pasangan transfer tidak valid/)
        await db.exec('ROLLBACK')
        assert.deepEqual(await balances(db), before)
        assert.equal((await db.query('SELECT * FROM transactions')).rows.length, 7)
        assert.equal((await db.query('SELECT * FROM private.transfer_migration_backups')).rows.length, 1)

        // Unexpected database side effects must trip the balance invariant too.
        await db.exec(`CREATE FUNCTION corrupt_merge_balance() RETURNS TRIGGER LANGUAGE plpgsql AS $$
          BEGIN
            INSERT INTO transactions (user_id, type, account_id, amount) VALUES (NEW.user_id, 'expense', NEW.account_id, 1);
            RETURN NEW;
          END; $$;
          CREATE TRIGGER corrupt_merge_balance AFTER UPDATE ON transactions
          FOR EACH ROW WHEN (NEW.type = 'transfer') EXECUTE FUNCTION corrupt_merge_balance();`)
        const corruptMerge = merge.replace('-- INSERT INTO reviewed_transfer_pairs (outgoing_id, incoming_id) VALUES\n--   (\'reviewed-outgoing-uuid\', \'reviewed-incoming-uuid\');',
          `INSERT INTO reviewed_transfer_pairs VALUES ('${rows[2].id}', '${rows[4].id}');`)
        await assert.rejects(db.exec(corruptMerge), /Saldo berubah saat migrasi/)
        await db.exec('ROLLBACK; DROP TRIGGER corrupt_merge_balance ON transactions; DROP FUNCTION corrupt_merge_balance();')
        assert.deepEqual(await balances(db), before)
        assert.equal((await db.query('SELECT * FROM private.transfer_migration_backups')).rows.length, 1)

        await db.exec('SET ROLE authenticated')
        try {
          await assert.rejects(db.query('SELECT * FROM private.transfer_migration_backups'), /permission denied/)
        } finally {
          await db.exec('RESET ROLE')
        }
      })

      await t.test('auth user cascade deletion removes their transfers without affecting other users', async () => {
        await db.query('DELETE FROM auth.users WHERE id = $1', [userId])
        assert.equal((await db.query('SELECT * FROM transactions WHERE user_id = $1', [userId])).rows.length, 0)
        assert.equal((await db.query('SELECT * FROM accounts WHERE user_id = $1', [userId])).rows.length, 0)
        assert.ok((await db.query('SELECT * FROM accounts WHERE user_id = $1', [otherUserId])).rows.length > 0)
      })
    } finally {
      await db.close()
    }
  })
}
