import { useMemo } from 'react'
import { accountBalance, accountCurrency, convert, inRange, money, periodStats } from '../calc'
import { DueSection, IncomeExpense, PeriodNav, TxHistory } from '../components'
import { usePeriod } from '../compose'
import { useData } from '../data'
import { isOverdue, isUpcoming } from '../planned'

/** Mirrors the phone's Home tab: greeting, balance, period, income/expense, upcoming, overdue, history. */
export function Home() {
  const d = useData()
  const { range } = usePeriod()

  const balance = useMemo(() => {
    let sum = 0
    const missing = new Set<string>()
    for (const a of d.accounts) {
      if (!a.includeInBalance) continue
      const cur = accountCurrency(a, d.ctx)
      const v = convert(accountBalance(a, d.transactions), cur, d.ctx.base, d.ctx)
      if (v == null) missing.add(cur)
      else sum += v
    }
    return { sum, missing }
  }, [d.accounts, d.transactions, d.ctx])

  const stats = useMemo(() => periodStats(d.transactions, range, d.accountMap, d.ctx), [d.transactions, range.from, range.to, d.ctx])
  const byDue = (a: { dueDate: number | null }, b: { dueDate: number | null }) => (a.dueDate ?? 0) - (b.dueDate ?? 0)
  const upcoming = d.transactions.filter((t) => isUpcoming(t, range.from, range.to)).sort(byDue)
  const overdue = d.transactions.filter((t) => isOverdue(t, range.to)).sort(byDue)
  const history = useMemo(
    () => d.transactions.filter((t) => inRange(t, range)).sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0)),
    [d.transactions, range.from, range.to],
  )
  const missing = new Set([...balance.missing, ...stats.missingRates])
  const hour = new Date().getHours()
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="page">
      <div className="row between wrap home-top">
        <div className="hello">{hello}{d.settings?.name ? `, ${d.settings.name.split(' ')[0]}` : ''}</div>
        <PeriodNav />
      </div>

      <div className="hero">
        <div className="label">Balance</div>
        <div className="amount">{money(balance.sum)}<small>{d.ctx.base}</small></div>
      </div>
      {missing.size > 0 && (
        <div className="err center">No exchange rate for {[...missing].join(', ')}, so those amounts are left out. Add rates in Settings.</div>
      )}

      <IncomeExpense income={stats.income} expense={stats.expense} currency={d.ctx.base} />

      <DueSection title="Upcoming" txs={upcoming} defaultOpen={false} />
      <DueSection title="Overdue" txs={overdue} defaultOpen={true} tone="red" />

      <TxHistory txs={history} />
    </div>
  )
}
