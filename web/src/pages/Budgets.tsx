import { useState } from 'react'
import { accountCurrency, convert, currentPeriodMonth, money, monthRange, splitIds } from '../calc'
import { usePrefs } from '../prefs'
import { useData } from '../data'
import { blank } from '../defaults'
import { store } from '../store'
import { Field, Modal, useAction } from '../ui'
import type { Budget } from '../types'

function BudgetModal({ b, onClose }: { b?: Budget; onClose: () => void }) {
  const d = useData()
  const [name, setName] = useState(b?.name ?? '')
  const [amount, setAmount] = useState(b ? String(b.amount) : '')
  const [cats, setCats] = useState<string[]>(splitIds(b?.categoryIdsSerialized))
  const [accs, setAccs] = useState<string[]>(splitIds(b?.accountIdsSerialized))
  const { busy, error, run } = useAction()
  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  const save = () => run(async () => {
    if (!name.trim() || !(Number(amount) > 0)) throw new Error('Enter a name and an amount above 0')
    await store.save('budgets', blank('budgets', {
      ...(b ?? { orderId: d.budgets.length }),
      name: name.trim(),
      amount: Number(amount),
      categoryIdsSerialized: cats.length ? cats.join(',') : null,
      accountIdsSerialized: accs.length ? accs.join(',') : null,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!b || !confirm(`Delete budget "${b.name}"?`)) return
    await store.remove('budgets', b.id)
    onClose()
  })
  return (
    <Modal title={b ? 'Edit budget' : 'New budget'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label={`Monthly limit (${d.ctx.base})`}>
        <input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Categories (none selected = all)">
        <div className="row wrap">
          {d.categories.map((c) => (
            <button key={c.id} type="button" className={'btn ' + (cats.includes(c.id) ? '' : 'ghost')}
              onClick={() => toggle(cats, setCats, c.id)}>{c.name}</button>
          ))}
        </div>
      </Field>
      <Field label="Accounts (none selected = all)">
        <div className="row wrap">
          {d.accounts.map((a) => (
            <button key={a.id} type="button" className={'btn ' + (accs.includes(a.id) ? '' : 'ghost')}
              onClick={() => toggle(accs, setAccs, a.id)}>{a.name}</button>
          ))}
        </div>
      </Field>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{b && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

export function Budgets() {
  const d = useData()
  const [editing, setEditing] = useState<Budget | 'new' | null>(null)
  usePrefs()
  const cur = currentPeriodMonth()
  const range = monthRange(cur.y, cur.m)

  const spentOf = (b: Budget) => {
    const cats = splitIds(b.categoryIdsSerialized)
    const accs = splitIds(b.accountIdsSerialized)
    let sum = 0
    for (const t of d.transactions) {
      if (t.type !== 'EXPENSE' || t.dateTime == null || t.dateTime < range.from || t.dateTime >= range.to) continue
      if (cats.length && !(t.categoryId && cats.includes(t.categoryId))) continue
      if (accs.length && !accs.includes(t.accountId)) continue
      const v = convert(t.amount, accountCurrency(d.accountMap.get(t.accountId), d.ctx), d.ctx.base, d.ctx)
      if (v != null) sum += v
    }
    return sum
  }

  return (
    <div className="page">
      <div className="row between"><h2>Budgets · {range.label}</h2><button className="btn" onClick={() => setEditing('new')}>Add budget</button></div>
      <div className="list">
        {d.budgets.length === 0 && <div className="item muted">No budgets yet.</div>}
        {d.budgets.map((b) => {
          const spent = spentOf(b)
          const pct = b.amount > 0 ? Math.min(100, (spent / b.amount) * 100) : 0
          return (
            <div className="item" key={b.id} onClick={() => setEditing(b)} style={{ display: 'block' }}>
              <div className="row between"><strong>{b.name}</strong>
                <span className={spent > b.amount ? 'neg' : ''}>{money(spent)} / {money(b.amount, d.ctx.base)}</span></div>
              <div className="bar" style={{ marginTop: 8 }}>
                <div style={{ width: `${pct}%`, background: spent > b.amount ? 'var(--red)' : undefined }} />
              </div>
            </div>
          )
        })}
      </div>
      {editing && <BudgetModal b={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
