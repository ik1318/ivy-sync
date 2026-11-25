import { Fragment, useMemo, useState } from 'react'
import { ALL_TIME, accountBalance, accountCurrency, argb, convert, inRange, money, monthRange, periodStats } from '../calc'
import { useData } from '../data'
import { TxModal } from '../TxModal'
import type { Transaction, TxType } from '../types'

function dayLabel(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const y = new Date(); y.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

/** Transactions grouped by day, like the phone's history. Expects newest first. */
export function TxList({ txs, onPick }: { txs: Transaction[]; onPick: (t: Transaction) => void }) {
  const d = useData()
  if (!txs.length) return <div className="card muted">No transactions.</div>
  let lastDay = ''
  return (
    <div className="list">
      {txs.map((t) => {
        const when = t.dateTime ?? t.dueDate
        const day = when ? dayLabel(when) : 'No date'
        const header = day !== lastDay
        lastDay = day
        const acc = d.accountMap.get(t.accountId)
        const cat = t.categoryId ? d.categoryMap.get(t.categoryId) : undefined
        const cur = accountCurrency(acc, d.ctx)
        const name = t.title || cat?.name || (t.type === 'TRANSFER' ? 'Transfer' : 'Untitled')
        const color = t.type === 'TRANSFER' ? 'var(--gray)' : argb(cat?.color ?? acc?.color)
        return (
          <Fragment key={t.id}>
            {header && <div className="day">{day}</div>}
            <div className="item" onClick={() => onPick(t)}>
              <div className="badge" style={{ background: color }}>{t.type === 'TRANSFER' ? '⇄' : name[0]?.toUpperCase()}</div>
              <div className="grow">
                <div className="title">
                  {name}
                  {t.dateTime == null && <span className="pill" style={{ marginLeft: 8 }}>planned</span>}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {cat?.name ? `${cat.name} · ` : ''}{acc?.name}
                  {t.type === 'TRANSFER' && t.toAccountId ? ` → ${d.accountMap.get(t.toAccountId)?.name}` : ''}
                  {when ? ` · ${new Date(when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                </div>
              </div>
              <div style={{ fontWeight: 700, textAlign: 'right' }} className={t.type === 'INCOME' ? 'pos' : t.type === 'EXPENSE' ? 'neg' : 'muted'}>
                {t.type === 'INCOME' ? '+' : t.type === 'EXPENSE' ? '−' : ''}{money(t.amount)}
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>{cur}</div>
              </div>
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

export function Home() {
  const d = useData()
  const now = new Date()
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<Transaction | { newType: TxType } | null>(null)
  const range = all ? ALL_TIME : monthRange(ym.y, ym.m)

  const stats = useMemo(
    () => periodStats(d.transactions, range, d.accountMap, d.ctx),
    [d.transactions, range.from, range.to],
  )
  const total = useMemo(() => {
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

  const list = useMemo(
    () =>
      d.transactions
        .filter((t) => (all ? true : inRange(t, range)))
        .sort((a, b) => (b.dateTime ?? b.dueDate ?? 0) - (a.dateTime ?? a.dueDate ?? 0)),
    [d.transactions, range.from, range.to],
  )
  const upcoming = d.transactions.filter((t) => t.dateTime == null && t.dueDate != null)
    .sort((a, b) => (a.dueDate ?? 0) - (b.dueDate ?? 0))

  const shift = (n: number) => {
    const dt = new Date(ym.y, ym.m + n, 1)
    setYm({ y: dt.getFullYear(), m: dt.getMonth() })
  }
  const missing = new Set([...total.missing, ...stats.missingRates])
  const isNew = editing && 'newType' in editing

  return (
    <div className="page">
      <div className="hero">
        <div className="label">Balance</div>
        <div className="amount">{money(total.sum)}<small>{d.ctx.base}</small></div>
        <div className="month">
          {!all && <button onClick={() => shift(-1)}>‹</button>}
          <strong>{range.label}</strong>
          {!all && <button onClick={() => shift(1)}>›</button>}
          <button style={{ width: 'auto', padding: '0 14px', fontSize: 13, fontWeight: 700 }} onClick={() => setAll(!all)}>
            {all ? 'By month' : 'All time'}
          </button>
        </div>
      </div>
      {missing.size > 0 && (
        <div className="err" style={{ textAlign: 'center' }}>No exchange rate for {[...missing].join(', ')}; those amounts are left out. Add rates in Settings.</div>
      )}

      <div className="grid" style={{ margin: '8px 0 6px' }}>
        <div className="stat inc"><div className="k">Income</div><div className="v">{money(stats.income)}</div></div>
        <div className="stat exp"><div className="k">Expenses</div><div className="v">{money(stats.expense)}</div></div>
        <div className="stat net"><div className="k">Net</div><div className="v">{money(stats.income - stats.expense)}</div></div>
      </div>

      <h3>Accounts</h3>
      <div className="carousel">
        {d.accounts.map((a) => (
          <div className="acc" key={a.id} style={{ background: `linear-gradient(135deg, ${argb(a.color)}, color-mix(in srgb, ${argb(a.color)} 70%, #000))` }}>
            <div className="n">{a.name}</div>
            <div className="b">{money(accountBalance(a, d.transactions))} <span style={{ fontSize: 13, opacity: .85 }}>{accountCurrency(a, d.ctx)}</span></div>
          </div>
        ))}
      </div>

      {upcoming.length > 0 && (
        <>
          <h3>Upcoming</h3>
          <TxList txs={upcoming} onPick={setEditing} />
        </>
      )}

      <h3>Transactions</h3>
      <TxList txs={list} onPick={setEditing} />

      <div className="dock">
        <button className="btn green" onClick={() => setEditing({ newType: 'INCOME' })}>+ Income</button>
        <button className="btn red" onClick={() => setEditing({ newType: 'EXPENSE' })}>− Expense</button>
        <button className="btn" onClick={() => setEditing({ newType: 'TRANSFER' })}>⇄ Transfer</button>
      </div>
      {editing && (
        <TxModal
          tx={isNew ? undefined : (editing as Transaction)}
          initialType={isNew ? (editing as { newType: TxType }).newType : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
