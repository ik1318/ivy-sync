import { useState } from 'react'
import { accountCurrency, money } from '../calc'
import { useData } from '../data'
import { blank } from '../defaults'
import { store } from '../store'
import { ColorPicker, Dot, Field, Modal, dateInput, fromDateInput, useAction } from '../ui'
import type { Loan, LoanRecord, LoanRecordType, LoanType } from '../types'

/** Same rules as the app: interest records are ignored; paid = decreases, total = amount + increases. */
function loanTotals(loan: Loan, records: LoanRecord[]) {
  let paid = 0
  let total = loan.amount
  for (const r of records) {
    if (r.interest) continue
    const v = r.convertedAmount ?? r.amount
    if (r.loanRecordType === 'DECREASE') paid += v
    else total += v
  }
  return { paid, total }
}

function LoanModal({ loan, onClose }: { loan?: Loan; onClose: () => void }) {
  const d = useData()
  const [name, setName] = useState(loan?.name ?? '')
  const [type, setType] = useState<LoanType>(loan?.type ?? 'BORROW')
  const [amount, setAmount] = useState(loan ? String(loan.amount) : '')
  const [color, setColor] = useState(loan?.color || -769226)
  const [accountId, setAccountId] = useState(loan?.accountId ?? '')
  const [note, setNote] = useState(loan?.note ?? '')
  const [when, setWhen] = useState(dateInput(loan?.dateTime ?? Date.now()))
  const { busy, error, run } = useAction()

  const save = () => run(async () => {
    if (!name.trim() || !(Number(amount) > 0)) throw new Error('Enter a name and an amount above 0')
    await store.save('loans', blank('loans', {
      ...(loan ?? { orderNum: d.loans.length }),
      name: name.trim(), type, amount: Number(amount), color,
      accountId: accountId || null, note: note.trim() || null, dateTime: fromDateInput(when),
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!loan || !confirm(`Delete loan "${loan.name}" and its records?`)) return
    for (const r of d.loanRecords) if (r.loanId === loan.id) await store.remove('loan_records', r.id)
    await store.remove('loans', loan.id)
    onClose()
  })
  return (
    <Modal title={loan ? 'Edit loan' : 'New loan'} onClose={onClose}>
      <div className="seg">
        <button className={type === 'BORROW' ? 'on' : ''} onClick={() => setType('BORROW')}>I borrowed</button>
        <button className={type === 'LEND' ? 'on' : ''} onClick={() => setType('LEND')}>I lent</button>
      </div>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Account (optional)">
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">None</option>
          {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Field>
      <Field label="Date"><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
      <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Field label="Color"><ColorPicker value={color} onChange={setColor} /></Field>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{loan && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

function RecordsModal({ loan, onClose }: { loan: Loan; onClose: () => void }) {
  const d = useData()
  const records = d.loanRecords.filter((r) => r.loanId === loan.id).sort((a, b) => b.dateTime - a.dateTime)
  const [amount, setAmount] = useState('')
  const [rtype, setRtype] = useState<LoanRecordType>('DECREASE')
  const [interest, setInterest] = useState(false)
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  const cur = accountCurrency(d.accountMap.get(loan.accountId ?? ''), d.ctx)
  const { paid, total } = loanTotals(loan, records)

  const add = () => run(async () => {
    if (!(Number(amount) > 0)) throw new Error('Enter an amount above 0')
    await store.save('loan_records', blank('loan_records', {
      loanId: loan.id, amount: Number(amount), note: note.trim() || null, dateTime: Date.now(),
      interest: interest ? 1 : 0, accountId: loan.accountId, loanRecordType: rtype,
    }))
    setAmount(''); setNote('')
  })
  return (
    <Modal title={loan.name} onClose={onClose}>
      <div className="muted">{money(paid, cur)} / {money(total, cur)} · left {money(total - paid, cur)}</div>
      <div className="list" style={{ margin: '12px 0' }}>
        {records.length === 0 && <div className="item muted">No records yet.</div>}
        {records.map((r) => (
          <div className="item" key={r.id} style={{ cursor: 'default' }}>
            <div className="grow">
              <div>{r.loanRecordType === 'DECREASE' ? 'Payment' : 'Added'}{r.interest ? ' (interest)' : ''}{r.note ? ` · ${r.note}` : ''}</div>
              <div className="muted" style={{ fontSize: 12 }}>{new Date(r.dateTime).toLocaleDateString()}</div>
            </div>
            <div>{money(r.amount, cur)}</div>
            <button className="btn danger" onClick={() => confirm('Delete record?') && store.remove('loan_records', r.id)}>×</button>
          </div>
        ))}
      </div>
      <div className="seg">
        <button className={rtype === 'DECREASE' ? 'on' : ''} onClick={() => setRtype('DECREASE')}>Payment</button>
        <button className={rtype === 'INCREASE' ? 'on' : ''} onClick={() => setRtype('INCREASE')}>Increase</button>
      </div>
      <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <label className="row" style={{ marginTop: 10 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={interest} onChange={(e) => setInterest(e.target.checked)} /> Interest
      </label>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" disabled={busy} onClick={add}>Add record</button>
      </div>
    </Modal>
  )
}

export function Loans() {
  const d = useData()
  const [editing, setEditing] = useState<Loan | 'new' | null>(null)
  const [viewing, setViewing] = useState<Loan | null>(null)
  return (
    <div className="page">
      <div className="row between"><h2>Loans</h2><button className="btn" onClick={() => setEditing('new')}>Add loan</button></div>
      <div className="list">
        {d.loans.length === 0 && <div className="item muted">No loans.</div>}
        {d.loans.map((l) => {
          const { paid, total } = loanTotals(l, d.loanRecords.filter((r) => r.loanId === l.id))
          const cur = accountCurrency(d.accountMap.get(l.accountId ?? ''), d.ctx)
          return (
            <div className="item" key={l.id} onClick={() => setViewing(l)}>
              <Dot color={l.color} />
              <div className="grow">
                <div>{l.name} <span className="pill">{l.type === 'BORROW' ? 'I owe' : 'I am owed'}</span></div>
                <div className="bar" style={{ marginTop: 6 }}><div style={{ width: `${total ? Math.min(100, (paid / total) * 100) : 0}%` }} /></div>
              </div>
              <div>{money(paid, cur)} / {money(total, cur)}</div>
              <button className="btn ghost" onClick={(e) => { e.stopPropagation(); setEditing(l) }}>Edit</button>
            </div>
          )
        })}
      </div>
      {editing && <LoanModal loan={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {viewing && <RecordsModal loan={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}
