import { useState } from 'react'
import { accountCurrency, argb, money } from '../calc'
import { useData } from '../data'
import { blank } from '../defaults'
import { deleteRule, saveRule } from '../planned'
import { Field, Modal, dateInput, fromDateInput, useAction } from '../ui'
import type { IntervalType, PlannedPaymentRule, TxType } from '../types'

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
    await saveRule(blank('planned_payment_rules', {
      ...(rule ?? {}),
      type, accountId, amount: Number(amount), categoryId: categoryId || null, title: title.trim() || null,
      startDate: fromDateInput(start), oneTime: oneTime ? 1 : 0,
      intervalN: oneTime ? null : Math.max(1, Number(n) || 1), intervalType: oneTime ? null : it,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!rule || !confirm('Delete this planned payment and its unpaid upcoming entries?')) return
    await deleteRule(rule)
    onClose()
  })

  return (
    <Modal title={rule ? 'Edit planned payment' : 'New planned payment'} onClose={onClose}>
      <div className={'seg ' + (type === 'EXPENSE' ? 'exp' : 'inc')}>
        {(['EXPENSE', 'INCOME'] as TxType[]).map((t) => (
          <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t[0] + t.slice(1).toLowerCase()}</button>
        ))}
      </div>
      <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
      <label>Account</label>
      <div className="chips">
        {d.accounts.map((a) => (
          <button key={a.id} className={'chip ' + (a.id === accountId ? 'on' : '')} onClick={() => setAccountId(a.id)}
            style={a.id === accountId ? { background: argb(a.color), borderColor: argb(a.color) } : undefined}>{a.name}</button>
        ))}
      </div>
      <label>Category</label>
      <div className="chips">
        {d.categories.map((c) => (
          <button key={c.id} className={'chip ' + (c.id === categoryId ? 'on' : '')} onClick={() => setCategoryId(c.id === categoryId ? '' : c.id)}
            style={c.id === categoryId ? { background: argb(c.color), borderColor: argb(c.color) } : undefined}>
            <i style={{ background: argb(c.color) }} />{c.name}
          </button>
        ))}
      </div>
      <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label={oneTime ? 'Date' : 'First payment'}><input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <div className="seg" style={{ marginTop: 14 }}>
        <button className={!oneTime ? 'on' : ''} onClick={() => setOneTime(false)}>Repeating</button>
        <button className={oneTime ? 'on' : ''} onClick={() => setOneTime(true)}>One time</button>
      </div>
      {!oneTime && (
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">Every</span>
          <input type="number" min={1} style={{ width: 80 }} value={n} onChange={(e) => setN(e.target.value)} />
          <select value={it} onChange={(e) => setIt(e.target.value as IntervalType)}>
            {(['DAY', 'WEEK', 'MONTH', 'YEAR'] as IntervalType[]).map((x) => <option key={x} value={x}>{x.toLowerCase()}(s)</option>)}
          </select>
        </div>
      )}
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 20 }}>
        <div>{rule && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

/** Planned payments screen: the rules, split into repeating and one-time, like the phone. */
export function Planned() {
  const d = useData()
  const [editing, setEditing] = useState<PlannedPaymentRule | 'new' | null>(null)
  const groups: [string, PlannedPaymentRule[]][] = [
    ['Repeating', d.rules.filter((r) => !r.oneTime)],
    ['One time', d.rules.filter((r) => r.oneTime)],
  ]
  return (
    <div className="page">
      <div className="row between">
        <h2>Planned payments</h2>
        <button className="btn" onClick={() => setEditing('new')}>+ Planned payment</button>
      </div>
      <p className="muted" style={{ marginTop: -8 }}>Due payments show on Home under Upcoming and Overdue, with Pay and Skip.</p>
      {groups.map(([label, rules]) => rules.length > 0 && (
        <div key={label}>
          <h3>{label}</h3>
          <div className="list">
            {rules.map((r) => {
              const acc = d.accountMap.get(r.accountId)
              const cat = r.categoryId ? d.categoryMap.get(r.categoryId) : undefined
              const next = d.transactions.filter((t) => t.recurringRuleId === r.id && t.dateTime == null && t.dueDate)
                .sort((a, b) => (a.dueDate ?? 0) - (b.dueDate ?? 0))[0]
              return (
                <div className="item" key={r.id} onClick={() => setEditing(r)}>
                  <div className="badge" style={{ background: argb(cat?.color ?? acc?.color) }}>{(r.title || cat?.name || 'P')[0].toUpperCase()}</div>
                  <div className="grow">
                    <div className="title">{r.title || cat?.name || 'Planned payment'}</div>
                    <div className="sub">
                      {r.oneTime ? 'One time' : `Every ${r.intervalN === 1 ? '' : r.intervalN + ' '}${r.intervalType?.toLowerCase()}${r.intervalN === 1 ? '' : 's'}`}
                      {' · '}{acc?.name}
                      {next?.dueDate ? ` · next ${new Date(next.dueDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                    </div>
                  </div>
                  <div className={'amt ' + (r.type === 'INCOME' ? 'pos' : 'neg')}>
                    {r.type === 'INCOME' ? '+' : '−'}{money(r.amount)}<span>{accountCurrency(acc, d.ctx)}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {d.rules.length === 0 && <div className="card muted center">No planned payments yet.</div>}
      {editing && <RuleModal rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
