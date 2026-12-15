-- Jalankan dan COMMIT file ini sebelum 202612150002_single_record_transfers.sql.
-- Deteksi tipe kolom yang benar: database lama dapat menggunakan TEXT + CHECK,
-- sedangkan schema.sql menggunakan enum. Nilai enum baru harus di-commit dulu.
DO $$
DECLARE
  type_schema TEXT;
  type_name TEXT;
  type_kind "char";
BEGIN
  SELECT namespace.nspname, datatype.typname, datatype.typtype
    INTO type_schema, type_name, type_kind
  FROM pg_attribute attribute
  JOIN pg_type datatype ON datatype.oid = attribute.atttypid
  JOIN pg_namespace namespace ON namespace.oid = datatype.typnamespace
  WHERE attribute.attrelid = to_regclass('public.transactions')
    AND attribute.attname = 'type' AND NOT attribute.attisdropped;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kolom public.transactions.type tidak ditemukan. Periksa project dan schema database.';
  ELSIF type_kind = 'e' THEN
    EXECUTE format('ALTER TYPE %I.%I ADD VALUE IF NOT EXISTS %L', type_schema, type_name, 'transfer');
  ELSIF type_schema = 'pg_catalog' AND type_name IN ('text', 'varchar') THEN
    RAISE NOTICE 'Kolom type menggunakan %. Aturan CHECK diperbarui di migration kedua.', type_name;
  ELSE
    RAISE EXCEPTION 'Tipe kolom transaksi belum didukung: %.%', type_schema, type_name;
  END IF;
END;
$$;
