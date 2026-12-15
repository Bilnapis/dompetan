# Transfer satu record

Transfer baru disimpan sebagai `type = 'transfer'`, `account_id` asal dan
`to_account_id` tujuan. Saldo dihitung dari transaksi; tidak ada saldo tersimpan
yang perlu diubah secara terpisah. Transfer tidak masuk pemasukan/pengeluaran.

## Database yang sudah berjalan

1. Backup database dan hentikan sementara penulisan transaksi. Pastikan klien
   versi lama (termasuk tab/PWA yang masih terbuka) tidak menulis saat cutover.
2. Jalankan `migrations/202612150001_add_transfer_type.sql` dan commit dahulu.
   File ini mendeteksi tipe `transactions.type` yang sebenarnya. Untuk enum,
   termasuk enum dengan nama berbeda, nilai `transfer` ditambahkan. Untuk
   `text`/`varchar`, file ini hanya memeriksa tipe dan menampilkan NOTICE.
   Jangan gabungkan kedua migration dalam satu transaksi: enum PostgreSQL baru
   harus di-commit sebelum digunakan.
3. Jalankan `migrations/202612150002_single_record_transfers.sql`.
   Migration mengganti aturan `transactions_type_check` agar mengizinkan
   `income`, `expense`, dan `transfer` dalam satu transaksi dengan perubahan
   model transfer lainnya. Kolom kategori tetap hanya untuk `income`/`expense`.
   Tipe kolom yang sudah ada tidak dikonversi. Aturan nominal positif memakai
   `NOT VALID`: data lama dengan nominal nol/negatif tetap utuh dan saldo tetap
   sama, sedangkan setiap INSERT/UPDATE wajib memiliki nominal positif.
4. Jalankan `maintenance/review_legacy_transfers.sql`. Kandidat cocok berdasarkan
   pengguna, nominal, tanggal, catatan, timestamp pembuatan yang sama, dan dua
   dompet berbeda yang masih dimiliki pengguna. Ini hanya saran, bukan bukti
   hubungan: semua pasangan tetap harus ditinjau. Jumlah kandidat > 1 menunjukkan
   ambiguitas. Query kedua menampilkan baris lama tanpa pasangan yang cocok.
5. Isi UUID pasangan yang sudah ditinjau pada salinan
   `maintenance/merge_legacy_transfers.sql`, lalu jalankan sebagai administrator.
   Daftar kosong tidak mengubah transaksi. Script mempertahankan ID transaksi
   keluar, mencadangkan kedua record ke `private.transfer_migration_backups`,
   menghapus sisi masuk, dan mengubah sisi keluar menjadi transfer. Seluruh
   operasi dibatalkan jika validasi gagal atau saldo dompet berubah.
6. Jalankan aplikasi versi baru, muat ulang tab/PWA, periksa saldo dan CRUD,
   lalu aktifkan kembali penulisan.

Baris ambigu atau tanpa pasangan tetap utuh hingga diverifikasi. Jangan
menebak pasangan hanya berdasarkan nominal/tanggal atau menggabungkan
`Penyesuaian Saldo`. Jika data lama pernah diedit/dihapus sebagian, pulihkan
informasi pasangan terlebih dahulu sebelum migrasi. Selama belum dikonversi,
dua record lama tetap tampil sebagai transaksi pemasukan/pengeluaran terpisah.

Jika perlu pemulihan, gunakan backup database atau JSON record asli di tabel
private saat penulisan dihentikan. Jangan mengembalikan hanya salah satu sisi
atau menimpa transfer yang sudah diedit setelah migrasi.

## Database baru

Gunakan `schema.sql` yang sudah mencakup model transfer, validasi, view saldo,
dan view kandidat. Tidak perlu menjalankan ulang migration transfer di atas.

## Jika enum public.transaction_type tidak ditemukan

Database yang menggunakan `text` + CHECK tidak memerlukan enum baru. Jika
perintah `ALTER TYPE public.transaction_type ...` versi awal gagal, belum ada
perubahan dari perintah tersebut. Gunakan isi terbaru kedua file migration
di atas. Jangan membuat enum atau mengubah tipe kolom secara manual.

## Jika transactions_positive_amount_check ditolak oleh data lama

Migration versi awal memvalidasi seluruh riwayat dan gagal jika ada nominal
nol/negatif. Gunakan isi terbaru migration kedua yang memakai `CHECK (amount > 0)
NOT VALID`. Jika sesi masih berada dalam transaksi gagal, jalankan `ROLLBACK;`
terpisah dahulu, lalu jalankan ulang seluruh migration kedua.

Jalankan `maintenance/review_legacy_amounts.sql` untuk meninjau riwayat tersebut.
Migration tidak mengubah, menghapus, atau mengubah tanda nominal lama. Record
lama dengan nominal tidak positif hanya bisa diperbarui jika nominal barunya
positif; mengubah catatan saja pada record tersebut juga ditolak oleh CHECK.
Pasangan transfer lama dengan nominal tidak positif perlu ditinjau sebelum
digabungkan. Jangan gunakan `ABS(amount)` atau menghapus riwayat secara massal
karena dapat mengubah saldo.

Setelah seluruh nominal lama ditinjau dan diperbaiki berdasarkan transaksi
yang sebenarnya, administrator dapat memvalidasi constraint dengan:

```sql
ALTER TABLE public.transactions
  VALIDATE CONSTRAINT transactions_positive_amount_check;
```

## Pengujian lokal

Gunakan Node.js 22.18+ atau 24+. `npm test` menjalankan validasi payload dan pengujian PostgreSQL lokal melalui
PGlite (tanpa koneksi ke Supabase). Pengujian mencakup CRUD, saldo kedua dompet,
isolasi pengguna, penolakan penghapusan dompet, penghapusan pengguna beserta
datanya, serta migrasi dan rollback jika pasangan tidak valid atau saldo berubah.
