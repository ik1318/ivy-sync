import { unzipSync } from 'fflate'
import { newId } from './calc'
import type { TableMap, TableName } from './types'

/**
 * Complete column sets (what the phone's SQLite tables hold). Rows written by the web app must
 * contain every column: the phone inserts them as-is and several columns are NOT NULL.
 */
const TEMPLATES: { [T in TableName]: Record<string, unknown> } = {
  accounts: {
    name: '', currency: null, color: -15414114, icon: null, orderNum: 0,
    includeInBalance: 1, isSynced: 0, isDeleted: 0,
  },
  categories: { name: '', color: -15414114, icon: null, orderNum: 0, isSynced: 0, isDeleted: 0 },
  transactions: {
    accountId: '', type: 'EXPENSE', amount: 0, toAccountId: null, toAmount: null, title: null,
    description: null, dateTime: null, categoryId: null, dueDate: null, recurringRuleId: null,
    paidForDateTime: null, attachmentUrl: null, loanId: null, loanRecordId: null,
    isSynced: 0, isDeleted: 0,
  },
  budgets: {
    name: '', amount: 0, categoryIdsSerialized: null, accountIdsSerialized: null,
    isSynced: 0, isDeleted: 0, orderId: 0,
  },
  planned_payment_rules: {
    startDate: null, intervalN: null, intervalType: null, oneTime: 1, type: 'EXPENSE',
    accountId: '', amount: 0, categoryId: null, title: null, description: null,
    isSynced: 0, isDeleted: 0,
  },
  settings: { theme: 'AUTO', currency: 'SGD', bufferAmount: 0, name: '', isSynced: 0, isDeleted: 0 },
  exchange_rates: { baseCurrency: '', currency: '', rate: 1, manualOverride: 0 },
  loans: {
    name: '', amount: 0, type: 'BORROW', color: 0, icon: null, orderNum: 0, accountId: null,
    note: null, isSynced: 0, isDeleted: 0, dateTime: null,
  },
  loan_records: {
    loanId: '', amount: 0, note: null, dateTime: 0, interest: 0, accountId: null,
    convertedAmount: null, loanRecordType: 'DECREASE', isSynced: 0, isDeleted: 0,
  },
  tags: {
    name: '', description: null, color: -15414114, icon: null, orderNum: 0, dateTime: 0,
    isDeleted: 0, lastSyncedTime: 0,
  },
  tags_association: { tagId: '', associatedId: '', lastSyncedTime: 0, isDeleted: 0 },
}

const HAS_ID: TableName[] = [
  'accounts', 'categories', 'transactions', 'budgets', 'planned_payment_rules', 'settings',
  'loans', 'loan_records', 'tags',
]

/** A complete new row of `table`, with defaults filled in. */
export function blank<T extends TableName>(table: T, partial: Partial<TableMap[T]>): TableMap[T] {
  const row: Record<string, unknown> = { ...TEMPLATES[table], ...partial }
  if (HAS_ID.includes(table) && !row.id) row.id = newId()
  return row as unknown as TableMap[T]
}

// ---- Ivy backup (zip with one UTF-16 JSON file) -> complete rows ----

type Json = Record<string, unknown>

const BACKUP_KEYS: [string, TableName][] = [
  ['accounts', 'accounts'],
  ['categories', 'categories'],
  ['transactions', 'transactions'],
  ['budgets', 'budgets'],
  ['plannedPaymentRules', 'planned_payment_rules'],
  ['settings', 'settings'],
  ['loans', 'loans'],
  ['loanRecords', 'loan_records'],
  ['tags', 'tags'],
  ['tagAssociations', 'tags_association'],
]

// The backup uses JSON names; the database columns have different names for two tables.
const RENAMES: Partial<Record<TableName, Record<string, string>>> = {
  tags: { creationTime: 'dateTime', lastSyncTime: 'lastSyncedTime' },
  tags_association: { lastSyncTime: 'lastSyncedTime' },
}

function decodeBackupText(bytes: Uint8Array): string {
  // The app writes UTF-16 (usually little-endian with a BOM); fall back to UTF-8 for other tools.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  if (bytes[1] === 0x00) return new TextDecoder('utf-16le').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

export function parseBackupFile(buf: ArrayBuffer): Json {
  const bytes = new Uint8Array(buf)
  let json = bytes
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes)
    const name = Object.keys(files).find((n) => n.toLowerCase().endsWith('.json'))
    if (!name) throw new Error('No JSON file inside the zip')
    json = files[name]
  }
  return JSON.parse(decodeBackupText(json).replace(/^﻿/, ''))
}

export interface ImportPlan {
  rows: { [T in TableName]?: TableMap[T][] }
  counts: Record<string, number>
}

export function planImport(backup: Json): ImportPlan {
  const rows: ImportPlan['rows'] = {}
  const counts: Record<string, number> = {}
  for (const [key, table] of BACKUP_KEYS) {
    const list = (backup[key] as Json[] | undefined) ?? []
    counts[table] = list.length
    const rename = RENAMES[table] ?? {}
    ;(rows as Record<string, unknown>)[table] = list.map((raw) => {
      const row: Record<string, unknown> = { ...TEMPLATES[table] }
      for (const [k, v] of Object.entries(raw)) {
        row[rename[k] ?? k] = typeof v === 'boolean' ? (v ? 1 : 0) : v
      }
      return row
    })
  }
  return { rows, counts }
}
