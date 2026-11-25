import { useState } from 'react'
import { accountCurrency, money } from '../calc'
import { useData } from '../data'
import { blank } from '../defaults'
import { store } from '../store'
import { Field, Modal, dateInput, fromDateInput, useAction } from '../ui'
import type { IntervalType, PlannedPaymentRule, TxType } from '../types'

function addInterval(ms: number, n: number, type: IntervalType, times: number): number {
  const d = new Date(ms)
  const k = n * times
  if (type === 'DAY') d.setDate(d.getDate() + k)
  else if (type === 'WEEK') d.setDate(d.getDate() + 7 * k)
  else if (type === 'MONTH') d.setMonth(d.getMonth() + k)
  else d.setFullYear(d.getFullYear() + k)
  return d.getTime()
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

function RuleModal({ rule, onClose }: { rule?: PlannedPaymentRule; onClose: () => void }) {
  const d = useData()
  const [type, setType] = useState<TxType>(rule?.type ?? 'EXPENSE')
  const [accountId, setAccountId] = useState(rule?.accountId ?? d.accounts[0]?.id ?? '')
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '')
  const [amount, setAmount] = useState(rule ? String(rule.amount) : '')
  const [title, setTitle] = useState(rule?.title ?? '')
  const [start, setStart] = useState(dateInput(rule?.startDate ?? Date.now()))
  const [oneTime, setOneTime] = useState(rule ? !!rule.oneTime : false)
  const [n, setN] = useState(String(rule?.intervalN ?? 1))
  const [it, setIt] = useState<IntervalType>(rule?.intervalType ?? 'MONTH')
  const { busy, error, run } = useAction()

  const save = () => run(async () => {
    if (!(Number(amount) > 0) || !accountId) throw new Error('Pick an account and enter an amount above 0')
    await store.save('planned_payment_rules', blank('planned_payment_rules', {
      ...(rule ?? {}),
      type, accountId, amount: Number(amount),
      categoryId: categoryId || null,
      title: title.trim() || null,
      startDate: fromDateInput(start),
      oneTime: oneTime ? 1 : 0,
      intervalN: oneTime ? null : Math.max(1, Number(n) || 1),
      intervalType: oneTime ? null : it,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!rule || !confirm('Delete this planned payment?')) return
    await store.remove('planned_payment_rules', rule.id)
    onClose()
  })

  return (
    <Modal title={rule ? 'Edit planned payment' : 'New planned payment'} onClose={onClose}>
      <div className="seg">
        {(['EXPENSE', 'INCOME'] as TxType[]).map((t) => (
          <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t[0] + t.slice(1).toLowerCase()}</button>
        ))}
      </div>
      <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Account">
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Field>
      <Field label="Category">
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">None</option>
          {d.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="First date"><input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <label className="row" style={{ marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={oneTime} onChange={(e) => setOneTime(e.target.checked)} />
        One time only
      </label>
      {!oneTime && (
        <div className="row" style={{ marginTop: 6 }}>
          <span>Every</span>
          <input type="number" min={1} style={{ width: 80 }} value={n} onChange={(e) => setN(e.target.value)} />
          <select value={it} onChange={(e) => setIt(e.target.value as IntervalType)}>
            {(['DAY', 'WEEK', 'MONTH', 'YEAR'] as IntervalType[]).map((x) => <option key={x} value={x}>{x.toLowerCase()}(s)</option>)}
          </select>
        </div>
      )}
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{rule && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

export function Planned() {
  const d = useData()
  const [editing, setEditing] = useState<PlannedPaymentRule | 'new' | null>(null)
  const { error, run } = useAction()
  const now = Date.now()
  const horizon = addInterval(now, 1, 'MONTH', 1)

  // Upcoming and overdue occurrences that have not been paid yet.
  const due = d.rules.flatMap((r) => {
    if (r.startDate == null) return []
    const paid = d.transactions.filter((t) => t.recurringRuleId === r.id && t.paidForDateTime != null)
    const out: { rule: PlannedPaymentRule; at: number }[] = []
    const max = r.oneTime ? 1 : 400
    for (let i = 0; i < max; i++) {
      const at = r.oneTime || !r.intervalN || !r.intervalType ? r.startDate : addInterval(r.startDate, r.intervalN, r.intervalType, i)
      if (at > horizon) break
      if (!paid.some((p) => sameDay(p.paidForDateTime!, at))) out.push({ rule: r, at })
      if (r.oneTime) break
    }
    return out
  }).sort((a, b) => a.at - b.at)

  const pay = (r: PlannedPaymentRule, at: number) => run(() =>
    store.save('transactions', blank('transactions', {
      accountId: r.accountId, type: r.type, amount: r.amount, title: r.title, description: r.description,
      categoryId: r.categoryId, dateTime: Date.now(), recurringRuleId: r.id, paidForDateTime: at,
    })))

  return (
    <div className="page">
      <div className="row between"><h2>Planned payments</h2><button className="btn" onClick={() => setEditing('new')}>Add</button></div>
      {error && <div className="err">{error}</div>}
      <h3>Due now and next 30 days</h3>
      <div className="list">
        {due.length === 0 && <div className="item muted">Nothing due.</div>}
        {due.map(({ rule, at }) => (
          <div className="item" key={rule.id + at} style={{ cursor: 'default' }}>
            <div className="grow">
              <div>{rule.title || 'Planned payment'} {at < now && <span className="pill neg">overdue</span>}</div>
              <div className="muted" style={{ fontSize: 12 }}>{new Date(at).toLocaleDateString()} · {d.accountMap.get(rule.accountId)?.name}</div>
            </div>
            <div className={rule.type === 'INCOME' ? 'pos' : 'neg'}>
              {rule.type === 'INCOME' ? '+' : '−'} {money(rule.amount, accountCurrency(d.accountMap.get(rule.accountId), d.ctx))}
            </div>
            <button className="btn ghost" onClick={() => pay(rule, at)}>Mark paid</button>
          </div>
        ))}
      </div>
      <h3>Rules</h3>
      <div className="list">
        {d.rules.map((r) => (
          <div className="item" key={r.id} onClick={() => setEditing(r)}>
            <div className="grow">
              <div>{r.title || 'Planned payment'}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {r.oneTime ? 'one time' : `every ${r.intervalN} ${r.intervalType?.toLowerCase()}(s)`}
                {r.startDate ? ` · from ${new Date(r.startDate).toLocaleDateString()}` : ''}
              </div>
            </div>
            <div>{money(r.amount, accountCurrency(d.accountMap.get(r.accountId), d.ctx))}</div>
          </div>
        ))}
      </div>
      {editing && <RuleModal rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
