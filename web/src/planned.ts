import { blank } from './defaults'
import { store as defaultStore, type Store } from './store'
import type { IntervalType, PlannedPaymentRule, Transaction } from './types'

/**
 * Planned payments work exactly like the phone app:
 *  - a rule generates real "planned" transactions (dateTime = null, dueDate set),
 *  - Pay turns one into a normal transaction, Skip deletes it,
 *  - a one-time rule is deleted once its payment is paid or skipped.
 */

const GENERATED_LIMIT = 72
const HORIZON_MS = 94_608_000 * 1000 // ~3 years, as in the app

export function addInterval(ms: number, n: number, type: IntervalType): number {
  const d = new Date(ms)
  if (type === 'DAY') d.setDate(d.getDate() + n)
  else if (type === 'WEEK') d.setDate(d.getDate() + 7 * n)
  else if (type === 'MONTH') d.setMonth(d.getMonth() + n)
  else d.setFullYear(d.getFullYear() + n)
  return d.getTime()
}

const ruleTx = (rule: PlannedPaymentRule, due: number): Transaction =>
  blank('transactions', {
    type: rule.type, accountId: rule.accountId, recurringRuleId: rule.id, categoryId: rule.categoryId,
    amount: rule.amount, title: rule.title, description: rule.description, dueDate: due, dateTime: null,
  })

/** Re-create the not-yet-paid transactions of a rule (same algorithm as the phone's generator). */
export async function regenerate(rule: PlannedPaymentRule, store: Store = defaultStore) {
  const all = [...store.maps.transactions.values()].filter((t) => t.recurringRuleId === rule.id)
  await store.removeMany('transactions', all.filter((t) => t.dateTime == null).map((t) => t.id))
  const paid = all.filter((t) => t.dateTime != null).length
  if (rule.startDate == null) return
  const rows: Transaction[] = []
  if (rule.oneTime) {
    if (paid === 0) rows.push(ruleTx(rule, rule.startDate))
  } else if (rule.intervalN && rule.intervalType) {
    let date = rule.startDate
    const end = rule.startDate + HORIZON_MS
    let skip = paid
    while (date < end && rows.length < GENERATED_LIMIT) {
      if (skip > 0) skip--
      else rows.push(ruleTx(rule, date))
      date = addInterval(date, rule.intervalN, rule.intervalType)
    }
  }
  await store.saveMany('transactions', rows)
}

export async function saveRule(rule: PlannedPaymentRule, store: Store = defaultStore) {
  await store.save('planned_payment_rules', rule)
  await regenerate(rule, store)
}

export async function deleteRule(rule: PlannedPaymentRule, store: Store = defaultStore) {
  const unpaid = [...store.maps.transactions.values()].filter((t) => t.recurringRuleId === rule.id && t.dateTime == null)
  await store.removeMany('transactions', unpaid.map((t) => t.id))
  await store.remove('planned_payment_rules', rule.id)
}

async function dropOneTimeRule(tx: Transaction, store: Store) {
  const rule = tx.recurringRuleId ? store.maps.planned_payment_rules.get(tx.recurringRuleId) : undefined
  if (rule?.oneTime) await store.remove('planned_payment_rules', rule.id)
}

export async function pay(tx: Transaction, store: Store = defaultStore) {
  if (tx.dateTime != null) return
  await store.save('transactions', { ...tx, paidForDateTime: tx.dueDate, dueDate: null, dateTime: Date.now() })
  await dropOneTimeRule(tx, store)
}

export async function skip(tx: Transaction, store: Store = defaultStore) {
  if (tx.dateTime != null) return
  await store.remove('transactions', tx.id)
  await dropOneTimeRule(tx, store)
}

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Upcoming: due today or later, inside the selected period. */
export const isUpcoming = (t: Transaction, from: number, to: number) =>
  t.dateTime == null && t.dueDate != null && t.dueDate >= startOfToday() && t.dueDate >= from && t.dueDate < to

/** Overdue: due before today (up to the end of the selected period). */
export const isOverdue = (t: Transaction, to: number) =>
  t.dateTime == null && t.dueDate != null && t.dueDate < startOfToday() && t.dueDate < to
