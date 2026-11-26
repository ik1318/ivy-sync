import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { accountCurrency, argb, convert, money } from './calc'
import { openComposer, usePeriod } from './compose'
import { useData } from './data'
import { pay, skip } from './planned'
import { HIDDEN, usePrefs } from './prefs'
import { useAction } from './ui'
import type { Transaction } from './types'

export function PeriodNav() {
  const p = usePeriod()
  return (
    <div className="period">
      <div className={'month' + (p.all ? ' all' : '')}>
        <button onClick={() => p.shift(-1)} aria-label="Previous month" disabled={p.all}>‹</button>
        <strong>{p.range.label}</strong>
        <button onClick={() => p.shift(1)} aria-label="Next month" disabled={p.all}>›</button>
      </div>
      <button className={'chip-toggle' + (p.all ? ' on' : '')} onClick={p.toggleAll}>All</button>
    </div>
  )
}

export function IncomeExpense({ income, expense, currency }: { income: number; expense: number; currency: string }) {
  const { hideIncome } = usePrefs()
  return (
    <div className="ie">
      <div className="stat inc"><div className="k">Income</div><div className="v">{hideIncome ? HIDDEN : <>+{money(income)}</>} <small>{currency}</small></div></div>
      <div className="stat exp"><div className="k">Expenses</div><div className="v">−{money(expense)} <small>{currency}</small></div></div>
    </div>
  )
}

function dayLabel(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const y = new Date(); y.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  })
}

/** One transaction row, styled like the phone (category badge, title, account, colored amount). */
export function TxRow({ t, planned }: { t: Transaction; planned?: boolean }) {
  const d = useData()
  const a = useAction()
  const { accountColors } = usePrefs()
  const acc = d.accountMap.get(t.accountId)
  const cat = t.categoryId ? d.categoryMap.get(t.categoryId) : undefined
  const name = t.title || cat?.name || (t.type === 'TRANSFER' ? 'Transfer' : 'Untitled')
  const color = t.type === 'TRANSFER' ? 'var(--gray)' : argb(cat?.color ?? acc?.color)
  const sign = t.type === 'INCOME' ? '+' : t.type === 'EXPENSE' ? '−' : ''
  const when = t.dateTime ?? t.dueDate
  return (
    <div className="item" onClick={() => openComposer({ tx: t })}>
      <div className="badge" style={{ background: color }}>{t.type === 'TRANSFER' ? '⇄' : (cat?.name ?? name)[0]?.toUpperCase()}</div>
      <div className="grow">
        <div className="title">{name}</div>
        <div className="sub">
          {cat && t.title ? `${cat.name} · ` : ''}{accountColors && acc ? <span style={{ color: argb(acc.color), fontWeight: 600 }}>{acc.name}</span> : acc?.name}
          {t.type === 'TRANSFER' && t.toAccountId ? ` → ${d.accountMap.get(t.toAccountId)?.name}` : ''}
          {planned && when ? ` · due ${new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
        </div>
      </div>
      {planned && (
        <div className="row" onClick={(e) => e.stopPropagation()}>
          <button className="chip-btn" disabled={a.busy} onClick={() => a.run(() => skip(t))}>Skip</button>
          <button className="chip-btn primary" disabled={a.busy} onClick={() => a.run(() => pay(t))}>Pay</button>
        </div>
      )}
      <div className={'amt ' + (t.type === 'INCOME' ? 'pos' : t.type === 'EXPENSE' ? 'neg' : 'muted')}>
        {sign}{money(t.amount)}
        <span>{accountCurrency(acc, d.ctx)}</span>
      </div>
    </div>
  )
}

/** History grouped by day with each day's total, newest first. */
export function TxHistory({ txs, empty = 'No transactions in this period.' }: { txs: Transaction[]; empty?: string }) {
  const d = useData()
  if (!txs.length) return <div className="card muted center">{empty}</div>
  const groups: { day: string; items: Transaction[]; total: number }[] = []
  for (const t of txs) {
    const day = t.dateTime ? dayLabel(t.dateTime) : 'No date'
    let g = groups[groups.length - 1]
    if (!g || g.day !== day) groups.push((g = { day, items: [], total: 0 }))
    g.items.push(t)
    if (t.type !== 'TRANSFER') {
      const v = convert(t.amount, accountCurrency(d.accountMap.get(t.accountId), d.ctx), d.ctx.base, d.ctx) ?? 0
      g.total += t.type === 'INCOME' ? v : -v
    }
  }
  return (
    <div className="list">
      {groups.map((g) => (
        <Fragment key={g.day}>
          <div className="day"><span>{g.day}</span><span className={g.total >= 0 ? 'pos' : ''}>{g.total >= 0 ? '+' : '−'}{money(Math.abs(g.total))} {d.ctx.base}</span></div>
          {g.items.map((t) => <TxRow key={t.id} t={t} />)}
        </Fragment>
      ))}
    </div>
  )
}

/** Collapsible "Upcoming" / "Overdue" block like the phone's home screen. */
export function DueSection({ title, txs, defaultOpen, tone }: { title: string; txs: Transaction[]; defaultOpen: boolean; tone?: 'red' }) {
  const d = useData()
  const [open, setOpen] = useState(defaultOpen)
  if (!txs.length) return null
  let inc = 0, exp = 0
  for (const t of txs) {
    const v = convert(t.amount, accountCurrency(d.accountMap.get(t.accountId), d.ctx), d.ctx.base, d.ctx) ?? 0
    if (t.type === 'INCOME') inc += v
    else if (t.type === 'EXPENSE') exp += v
  }
  return (
    <div className={'due ' + (tone ?? '')}>
      <button className="due-head" onClick={() => setOpen(!open)}>
        <span className="due-title">{title} <span className="count">{txs.length}</span></span>
        <span className="due-sum">
          {inc > 0 && <span className="pos">+{money(inc)}</span>}
          {exp > 0 && <span className="neg">−{money(exp)}</span>}
          <span className="chev">{open ? '▴' : '▾'}</span>
        </span>
      </button>
      {open && <div className="list flat">{txs.map((t) => <TxRow key={t.id} t={t} planned />)}</div>}
    </div>
  )
}

/** Small search icon; scoped to an account or category when given. */
export function SearchButton({ account, category, light }: { account?: string; category?: string; light?: boolean }) {
  const q = account ? `?account=${account}` : category ? `?category=${category}` : ''
  return (
    <Link to={`/search${q}`} className={'icon-btn' + (light ? ' light' : '')} title="Search" aria-label="Search">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
      </svg>
    </Link>
  )
}
