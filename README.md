# Dompetan

Aplikasi pencatatan keuangan pribadi dengan React, TypeScript, Vite, dan Supabase.

## Menjalankan project lokal

Jalankan perintah dari folder yang berisi `package.json` (folder `dompetan`):

```sh
npm install
cp .env.example .env
```

Edit `.env` dan isi konfigurasi project Supabase kamu:

```dotenv
VITE_SUPABASE_URL=https://PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=ANON_KEY_PROJECT_KAMU
```

Ganti kedua contoh nilai di atas dengan URL project dan anon key dari pengaturan API
project Supabase. Gunakan anon key untuk aplikasi browser, bukan service role key.
File `.env` sudah diabaikan oleh Git.

```sh
npm run dev
```

Buka URL `Local` yang tampil di terminal, biasanya **http://localhost:5173/**.
Jika port tersebut sedang digunakan, Vite dapat memilih port lain.
Setelah mengubah `.env`, restart server development.

## Mengatasi halaman blank

Jika variabel Supabase belum diisi, aplikasi menampilkan petunjuk konfigurasi.
Sebelumnya, konfigurasi yang kosong menyebabkan error saat modul Supabase dimuat,
sehingga React belum sempat menampilkan halaman.

## Pemeriksaan

```sh
npm run build
npm run lint
```
