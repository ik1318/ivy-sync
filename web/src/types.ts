// Row shapes as stored by the Android app (raw SQLite values):
// UUIDs are strings, dates are epoch milliseconds, booleans are 0/1, enums are their names.

export type TxType = 'INCOME' | 'EXPENSE' | 'TRANSFER'
export type LoanType = 'BORROW' | 'LEND'
export type LoanRecordType = 'INCREASE' | 'DECREASE'
export type IntervalType = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'

export interface Account {
  id: string
  name: string
  currency: string | null
  color: number
  icon: string | null
  orderNum: number
  includeInBalance: number
}

export interface Category {
  id: string
  name: string
  color: number
  icon: string | null
  orderNum: number
}

export interface Transaction {
  id: string
  accountId: string
  type: TxType
  amount: number
  toAccountId: string | null
  toAmount: number | null
  title: string | null
  description: string | null
  dateTime: number | null // null while still a planned (upcoming) payment
  categoryId: string | null
  dueDate: number | null
  recurringRuleId: string | null
  paidForDateTime: number | null
  attachmentUrl: string | null
  loanId: string | null
  loanRecordId: string | null
}

export interface Budget {
  id: string
  name: string
  amount: number
  categoryIdsSerialized: string | null // "uuid,uuid"
  accountIdsSerialized: string | null
  orderId: number
}

export interface PlannedPaymentRule {
  id: string
  startDate: number | null
  intervalN: number | null
  intervalType: IntervalType | null
  oneTime: number
  type: TxType
  accountId: string
  amount: number
  categoryId: string | null
  title: string | null
  description: string | null
}

export interface Settings {
  id: string
  theme: string
  currency: string
  bufferAmount: number
  name: string
}

export interface ExchangeRate {
  baseCurrency: string
  currency: string
  rate: number
  manualOverride: number
}

export interface Loan {
  id: string
  name: string
  amount: number
  type: LoanType
  color: number
  icon: string | null
  orderNum: number
  accountId: string | null
  note: string | null
  dateTime: number | null
}

export interface LoanRecord {
  id: string
  loanId: string
  amount: number
  note: string | null
  dateTime: number
  interest: number
  accountId: string | null
  convertedAmount: number | null
  loanRecordType: LoanRecordType
}

export interface Tag {
  id: string
  name: string
  description: string | null
  color: number
  icon: string | null
  orderNum: number
  dateTime: number
  isDeleted: number
  lastSyncedTime: number
}

export interface TagAssociation {
  tagId: string
  associatedId: string
  lastSyncedTime: number
  isDeleted: number
}

/** server table name -> row type */
export interface TableMap {
  accounts: Account
  categories: Category
  transactions: Transaction
  budgets: Budget
  planned_payment_rules: PlannedPaymentRule
  settings: Settings
  exchange_rates: ExchangeRate
  loans: Loan
  loan_records: LoanRecord
  tags: Tag
  tags_association: TagAssociation
}
export type TableName = keyof TableMap

export const TABLES: TableName[] = [
  'accounts', 'categories', 'transactions', 'budgets', 'planned_payment_rules',
  'settings', 'exchange_rates', 'loans', 'loan_records', 'tags', 'tags_association',
]

/** Record id for a row (composite keys are joined with '|', same as the phone). */
export function rowId<T extends TableName>(table: T, row: TableMap[T]): string {
  const r = row as unknown as Record<string, unknown>
  if (table === 'exchange_rates') return `${r.baseCurrency}|${r.currency}`
  if (table === 'tags_association') return `${r.tagId}|${r.associatedId}`
  return String(r.id)
}
