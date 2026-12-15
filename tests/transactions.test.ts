import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateTransaction, getTransactionAccountLabel } from '../src/lib/transactions.ts'
import type { TransactionInsert, TransactionWithDetails } from '../src/types/database.ts'

const transfer: TransactionInsert = {
  type: 'transfer', amount: 150000, account_id: 'bca', to_account_id: 'gopay',
  category_id: null, transaction_date: '2026-12-15', note: 'Isi dompet',
}

test('validates transfers and rejects invalid amounts or incomplete directions', () => {
  assert.equal(validateTransaction(transfer), null)
  for (const amount of [0, -1, NaN, Infinity, -Infinity]) {
    assert.ok(validateTransaction({ ...transfer, amount }))
  }
  for (const changes of [
    { account_id: null }, { to_account_id: null },
    { to_account_id: 'bca' }, { category_id: 'food' },
  ]) assert.ok(validateTransaction({ ...transfer, ...changes }))
})

test('balance adjustments and ordinary income/expense do not require a destination', () => {
  for (const type of ['income', 'expense'] as const) {
    assert.equal(validateTransaction({ type, amount: 50000, account_id: 'bca', note: 'Penyesuaian Saldo' }), null)
    assert.ok(validateTransaction({ type, amount: 50000, to_account_id: 'gopay' }))
  }
})

test('account label shows both sides only for transfers, including missing account fallback', () => {
  const transaction = {
    ...transfer, account: { name: 'BCA' }, to_account: { name: 'GoPay' },
  } as TransactionWithDetails
  assert.equal(getTransactionAccountLabel(transaction), 'BCA → GoPay')
  assert.equal(getTransactionAccountLabel({ ...transaction, type: 'income' }), 'BCA')
  assert.equal(getTransactionAccountLabel({ ...transaction, to_account: null }), 'BCA → Dompet tidak tersedia')
})
