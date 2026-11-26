import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { accountBalance, accountCurrency, argb, convert, inRange, money, periodStats } from '../calc'
import { IncomeExpense, PeriodNav, SearchButton, TxHistory } from '../components'
import { openComposer, usePeriod } from '../compose'
import { useData } from '../data'
import { blank } from '../defaults'
import { usePrefs } from '../prefs'
import { store } from '../store'
import { ColorPicker, Field, Modal, useAction } from '../ui'
import type { Account } from '../types'

export function AccountModal({ acc, onClose, onDeleted }: { acc?: Account; onClose: () => void; onDeleted?: () => void }) {
  const d = useData()
  const [name, setName] = useState(acc?.name ?? '')
  const [currency, setCurrency] = useState(acc?.currency ?? d.ctx.base)
  const [color, setColor] = useState(acc?.color ?? -15414114)
  const [include, setInclude] = useState(acc ? !!acc.includeInBalance : true)
  const { busy, error, run } = useAction()

  const save = () => run(async () => {
    if (!name.trim()) throw new Error('Enter a name')
    await store.save('accounts', blank('accounts', {
      ...(acc ?? { orderNum: d.accounts.length }),
      name: name.trim(), currency: currency.trim().toUpperCase() || null, color, includeInBalance: include ? 1 : 0,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!acc) return
    const ids = d.transactions.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id).map((t) => t.id)
    if (!confirm(`Delete "${acc.name}" and its ${ids.length} transactions? This cannot be undone.`)) return
    await store.removeMany('transactions', ids)
    await store.remove('accounts', acc.id)
    onDeleted?.()
    onClose()
  })

  return (
    <Modal title={acc ? 'Edit account' : 'New account'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && save()} /></Field>
      <Field label="Currency"><input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="SGD" /></Field>
      <Field label="Color"><ColorPicker value={color} onChange={setColor} /></Field>
      <label className="check"><input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} /> Include in total balance</label>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 20 }}>
        <div>{acc && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

/** Accounts tab: one card per account with balance and this period's income/expense. */
export function Accounts() {
  const d = useData()
  const { range } = usePeriod()
  const prefs = usePrefs()
  const [adding, setAdding] = useState(false)
  const total = d.accounts.reduce((s, a) => {
    if (!a.includeInBalance) return s
    return s + (convert(accountBalance(a, d.transactions), accountCurrency(a, d.ctx), d.ctx.base, d.ctx) ?? 0)
  }, 0)

  return (
    <div className="page">
      <div className="row between wrap">
        <div>
          <h2>Accounts</h2>
          {!prefs.hideTotalBalance && <div className="muted">Total {money(total)} {d.ctx.base}</div>}
        </div>
        <div className="row"><PeriodNav /><SearchButton /><button className="btn" onClick={() => setAdding(true)}>+ Account</button></div>
      </div>
      <div className={'acc-grid' + (prefs.compactAccounts ? ' compact' : '')}>
        {d.accounts.map((a) => {
          const s = periodStats(d.transactions, range, d.accountMap, d.ctx, (t) => t.accountId === a.id)
          const cur = accountCurrency(a, d.ctx)
          return (
            <Link to={`/accounts/${a.id}`} className="acc-card" key={a.id}>
              <div className="acc-head" style={{ background: argb(a.color) }}>
                <span className="acc-name">{a.name}</span>
                <span className="acc-cur">{cur}</span>
              </div>
              <div className="acc-body">
                <div className="acc-bal">{money(accountBalance(a, d.transactions))} <small>{cur}</small></div>
                <div className="acc-ie"><span className="pos">+{money(s.income)}</span><span className="neg">−{money(s.expense)}</span></div>
                {!a.includeInBalance && <div className="pill" style={{ marginTop: 8 }}>not in total</div>}
              </div>
            </Link>
          )
        })}
      </div>
      {adding && <AccountModal onClose={() => setAdding(false)} />}
    </div>
  )
}

/** Account detail (the phone's account screen): balance, period stats and its transactions. */
export function AccountDetail() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const d = useData()
  const { range } = usePeriod()
  const [editing, setEditing] = useState(false)
  const acc = d.accountMap.get(id)
  const txs = useMemo(
    () => d.transactions.filter((t) => (t.accountId === id || t.toAccountId === id) && inRange(t, range)).sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0)),
    [d.transactions, id, range.from, range.to],
  )
  if (!acc) return <div className="page"><Link to="/accounts" className="back">‹ Accounts</Link><div className="card muted">This account no longer exists.</div></div>
  const cur = accountCurrency(acc, d.ctx)
  let income = 0, expense = 0
  for (const t of txs) {
    if (t.type === 'INCOME') income += t.amount
    else if (t.type === 'EXPENSE') expense += t.amount
  }
  return (
    <div className="page">
      <div className="detail-head" style={{ background: `linear-gradient(135deg, ${argb(acc.color)}, color-mix(in srgb, ${argb(acc.color)} 65%, #000))` }}>
        <div className="row between">
          <Link to="/accounts" className="back light">‹ Accounts</Link>
          <div className="row"><SearchButton account={id} light /><button className="btn glass" onClick={() => setEditing(true)}>Edit</button></div>
        </div>
        <div className="detail-name">{acc.name}</div>
        <div className="detail-bal">{money(accountBalance(acc, d.transactions))} <small>{cur}</small></div>
      </div>
      <div className="row between wrap" style={{ margin: '18px 0 4px' }}>
        <PeriodNav />
        <div className="row">
          <button className="btn green sm" onClick={() => openComposer({ type: 'INCOME', accountId: id })}>+ Income</button>
          <button className="btn red sm" onClick={() => openComposer({ type: 'EXPENSE', accountId: id })}>− Expense</button>
          <button className="btn sm" onClick={() => openComposer({ type: 'TRANSFER', accountId: id })}>⇄ Transfer</button>
        </div>
      </div>
      <IncomeExpense income={income} expense={expense} currency={cur} />
      <TxHistory txs={txs} />
      {editing && <AccountModal acc={acc} onClose={() => setEditing(false)} onDeleted={() => nav('/accounts')} />}
    </div>
  )
}
