import { blank } from './defaults'
import { store as defaultStore, type Store } from './store'
import type { Loan, LoanRecord, TxType } from './types'

/**
 * Loan-linked transactions, same rules as the phone (LoanTransactionsCore):
 *  - a loan with an account can create its main transaction: BORROW -> income, LEND -> expense;
 *  - a loan record can create one too: a payment (DECREASE) is the opposite direction, an
 *    INCREASE the same direction as the loan;
 *  - the transaction goes into a category whose name contains "loan" (created as "Loans" if missing);
 *  - deleting a loan or record deletes its linked transactions.
 */

function txType(loan: Loan, record?: LoanRecord): TxType {
  const repayment = record && record.loanRecordType !== 'INCREASE'
  if (repayment) return loan.type === 'BORROW' ? 'EXPENSE' : 'INCOME'
  return loan.type === 'BORROW' ? 'INCOME' : 'EXPENSE'
}

async function loanCategoryId(store: Store): Promise<string> {
  const existing = [...store.maps.categories.values()].find((c) => c.name.toLowerCase().includes('loan'))
  if (existing) return existing.id
  const cat = blank('categories', { name: 'Loans', icon: 'loan', orderNum: 0 })
  await store.save('categories', cat)
  return cat.id
}

/** Create, update or remove the transaction linked to a loan (no record) or to one of its records. */
export async function syncLoanTransaction(opts: {
  loan: Loan
  record?: LoanRecord
  create: boolean
  accountId: string | null
  amount: number
  time: number
  title?: string | null
}, store: Store = defaultStore) {
  const { loan, record } = opts
  const existing = [...store.maps.transactions.values()].find((t) =>
    record ? t.loanRecordId === record.id : t.loanId === loan.id && !t.loanRecordId)
  if (!opts.create || !opts.accountId) {
    if (existing) await store.remove('transactions', existing.id)
    return null
  }
  const row = blank('transactions', {
    ...(existing ?? {}),
    accountId: opts.accountId,
    type: txType(loan, record),
    amount: opts.amount,
    dateTime: opts.time,
    categoryId: existing?.categoryId ?? (await loanCategoryId(store)),
    title: opts.title ?? existing?.title ?? loan.name,
    loanId: loan.id,
    loanRecordId: record?.id ?? null,
    toAccountId: null,
    toAmount: null,
  })
  await store.save('transactions', row)
  return row
}

export async function deleteLoan(loan: Loan, store: Store = defaultStore) {
  const txIds = [...store.maps.transactions.values()].filter((t) => t.loanId === loan.id).map((t) => t.id)
  const recIds = [...store.maps.loan_records.values()].filter((r) => r.loanId === loan.id).map((r) => r.id)
  await store.removeMany('transactions', txIds)
  await store.removeMany('loan_records', recIds)
  await store.remove('loans', loan.id)
}

export async function deleteLoanRecord(record: LoanRecord, store: Store = defaultStore) {
  const txIds = [...store.maps.transactions.values()].filter((t) => t.loanRecordId === record.id).map((t) => t.id)
  await store.removeMany('transactions', txIds)
  await store.remove('loan_records', record.id)
}
