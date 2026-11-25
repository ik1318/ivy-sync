import type { Account, ExchangeRate, Transaction } from './types'

/** Ivy stores colors as signed 32-bit ARGB ints. */
export function argb(n: number | null | undefined): string {
  if (n == null) return '#888'
  const u = n >>> 0
  return `rgb(${(u >> 16) & 255},${(u >> 8) & 255},${u & 255})`
}

export interface Ctx {
  base: string
  rates: ExchangeRate[]
}

/**
 * Same rules as the app: rates are stored as "1 base = rate X".
 * X -> base is amount / rate; base -> X is amount * rate; X -> Y goes through base.
 * Returns null when a needed rate is missing.
 */
export function convert(amount: number, from: string, to: string, ctx: Ctx): number | null {
  if (amount === 0) return 0
  if (from === to) return amount
  const rate = (cur: string) => {
    const r = ctx.rates.find((x) => x.baseCurrency === ctx.base && x.currency === cur)
    return r && r.rate > 0 ? r.rate : null
  }
  if (from === ctx.base) {
    const r = rate(to)
    return r == null ? null : amount * r
  }
  if (to === ctx.base) {
    const r = rate(from)
    return r == null ? null : amount / r
  }
  const rf = rate(from)
  const rt = rate(to)
  return rf == null || rt == null ? null : (amount / rf) * rt
}

export function accountCurrency(a: Account | undefined, ctx: Ctx): string {
  return a?.currency || ctx.base
}

/** Only transactions that have actually happened (dateTime set) count towards balances. */
export const isDone = (t: Transaction) => t.dateTime != null

export function accountBalance(acc: Account, txs: Iterable<Transaction>): number {
  let sum = 0
  for (const t of txs) {
    if (!isDone(t)) continue
    if (t.accountId === acc.id) {
      sum += t.type === 'INCOME' ? t.amount : -t.amount
    }
    if (t.type === 'TRANSFER' && t.toAccountId === acc.id) {
      sum += t.toAmount ?? t.amount
    }
  }
  return sum
}

export interface Range {
  from: number // inclusive, epoch ms
  to: number // exclusive
  label: string
}

export function monthRange(year: number, month: number): Range {
  const from = new Date(year, month, 1).getTime()
  const to = new Date(year, month + 1, 1).getTime()
  const label = new Date(year, month, 1).toLocaleString(undefined, { month: 'long', year: 'numeric' })
  return { from, to, label }
}

export const ALL_TIME: Range = { from: -Infinity, to: Infinity, label: 'All time' }

export const inRange = (t: Transaction, r: Range) =>
  t.dateTime != null && t.dateTime >= r.from && t.dateTime < r.to

export interface Stats {
  income: number
  expense: number
  missingRates: Set<string>
}

/** Income and expense in the base currency (transfers excluded). */
export function periodStats(
  txs: Iterable<Transaction>,
  range: Range,
  accounts: Map<string, Account>,
  ctx: Ctx,
  filter?: (t: Transaction) => boolean,
): Stats {
  const s: Stats = { income: 0, expense: 0, missingRates: new Set() }
  for (const t of txs) {
    if (!inRange(t, range) || t.type === 'TRANSFER') continue
    if (filter && !filter(t)) continue
    const cur = accountCurrency(accounts.get(t.accountId), ctx)
    const v = convert(t.amount, cur, ctx.base, ctx)
    if (v == null) {
      s.missingRates.add(cur)
      continue
    }
    if (t.type === 'INCOME') s.income += v
    else s.expense += v
  }
  return s
}

export function money(n: number, currency?: string): string {
  const v = Math.abs(n) < 0.005 ? 0 : n
  const s = v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return currency ? `${s} ${currency}` : s
}

export const splitIds = (s: string | null | undefined): string[] =>
  s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []

export function newId(): string {
  return crypto.randomUUID()
}
