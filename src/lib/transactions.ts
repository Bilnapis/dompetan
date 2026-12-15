import type { TransactionInsert, TransactionWithDetails } from '../types/database'

/** Validate complete payloads before writing; the database enforces these rules too. */
export function validateTransaction(data: TransactionInsert): string | null {
  if (!Number.isFinite(data.amount) || data.amount <= 0) {
    return 'Masukkan jumlah yang valid'
  }
  if (data.type === 'transfer') {
    if (!data.account_id || !data.to_account_id) return 'Pilih pos keuangan asal dan tujuan'
    if (data.account_id === data.to_account_id) return 'Pos keuangan asal dan tujuan tidak boleh sama'
    if (data.category_id != null) return 'Transfer tidak menggunakan kategori'
  } else if (data.to_account_id != null) {
    return 'Dompet tujuan hanya digunakan untuk transfer'
  }
  return null
}

export function getTransactionAccountLabel(transaction: TransactionWithDetails): string {
  if (transaction.type === 'transfer') {
    return `${transaction.account?.name ?? 'Dompet tidak tersedia'} → ${transaction.to_account?.name ?? 'Dompet tidak tersedia'}`
  }
  return transaction.account?.name ?? ''
}
