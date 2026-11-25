import { useMemo } from 'react'
import type { Ctx } from './calc'
import { useStore } from './hooks'

/** Sorted, ready-to-render views of the store. Re-renders whenever the data changes. */
export function useData() {
  const s = useStore()
  const m = s.maps
  const version = s.version
  return useMemo(() => {
    const settings = [...m.settings.values()][0]
    const base = settings?.currency || 'SGD'
    const ctx: Ctx = { base, rates: [...m.exchange_rates.values()] }
    const byOrder = <T extends { orderNum?: number; orderId?: number }>(a: T, b: T) =>
      (a.orderNum ?? a.orderId ?? 0) - (b.orderNum ?? b.orderId ?? 0)
    return {
      settings,
      ctx,
      accounts: [...m.accounts.values()].sort(byOrder),
      categories: [...m.categories.values()].sort(byOrder),
      transactions: [...m.transactions.values()],
      budgets: [...m.budgets.values()].sort(byOrder),
      rules: [...m.planned_payment_rules.values()],
      loans: [...m.loans.values()].sort(byOrder),
      loanRecords: [...m.loan_records.values()],
      accountMap: m.accounts,
      categoryMap: m.categories,
      ready: s.ready,
      error: s.error,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])
}
