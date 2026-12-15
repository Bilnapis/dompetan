import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Load the app only after checking configuration: its imports initialize Supabase.
const App = lazy(() => import('./App.tsx'))
const missingVariables = [
  !import.meta.env.VITE_SUPABASE_URL && 'VITE_SUPABASE_URL',
  !import.meta.env.VITE_SUPABASE_ANON_KEY && 'VITE_SUPABASE_ANON_KEY',
].filter((name): name is string => typeof name === 'string')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {missingVariables.length > 0 ? (
      <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-bold">Konfigurasi Supabase belum lengkap</h1>
        <p className="text-dark-300">
          Buat file <code>.env</code> di folder project yang berisi <code>package.json</code>
          {' '}dengan menyalin <code>.env.example</code>.
        </p>
        <p className="text-dark-300">
          Isi variabel berikut dengan konfigurasi project Supabase kamu:
        </p>
        <ul className="list-inside list-disc">
          {missingVariables.map((name) => <li key={name}><code>{name}</code></li>)}
        </ul>
        <p className="text-dark-300">
          Setelah disimpan, hentikan server lalu jalankan kembali <code>npm run dev</code>.
        </p>
      </main>
    ) : (
      <Suspense fallback={<p role="status" className="p-6">Memuat Dompetan…</p>}>
        <App />
      </Suspense>
    )}
  </StrictMode>,
)
