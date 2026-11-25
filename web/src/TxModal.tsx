import { useState } from 'react'
import { blank } from './defaults'
import { useData } from './data'
import { store } from './store'
import { Field, Modal, dateInput, fromDateInput, useAction } from './ui'
import type { Transaction, TxType } from './types'

/** Add or edit a transaction (income, expense or transfer, done or planned). */
export function TxModal({ tx, initialType, onClose }: { tx?: Transaction; initialType?: TxType; onClose: () => void }) {
  const d = useData()
  const [type, setType] = useState<TxType>(tx?.type ?? initialType ?? 'EXPENSE')
  const [accountId, setAccountId] = useState(tx?.accountId ?? d.accounts[0]?.id ?? '')
  const [toAccountId, setToAccountId] = useState(tx?.toAccountId ?? '')
  const [amount, setAmount] = useState(tx ? String(tx.amount) : '')
  const [toAmount, setToAmount] = useState(tx?.toAmount != null ? String(tx.toAmount) : '')
  const [title, setTitle] = useState(tx?.title ?? '')
  const [description, setDescription] = useState(tx?.description ?? '')
  const [categoryId, setCategoryId] = useState(tx?.categoryId ?? '')
  const planned = tx ? tx.dateTime == null : false
  const [isPlanned, setPlanned] = useState(planned)
  const [when, setWhen] = useState(dateInput(tx?.dateTime ?? tx?.dueDate ?? Date.now()))
  const { busy, error, run } = useAction()

  const fromAcc = d.accountMap.get(accountId)
  const toAcc = d.accountMap.get(toAccountId)
  const crossCurrency =
    type === 'TRANSFER' && fromAcc && toAcc &&
    (fromAcc.currency || d.ctx.base) !== (toAcc.currency || d.ctx.base)

  const save = () =>
    run(async () => {
      const amt = Number(amount)
      if (!accountId) throw new Error('Pick an account')
      if (!(amt > 0)) throw new Error('Enter an amount above 0')
      if (type === 'TRANSFER' && (!toAccountId || toAccountId === accountId)) {
        throw new Error('Pick a different destination account')
      }
      const ms = fromDateInput(when) ?? Date.now()
      const row = blank('transactions', {
        ...(tx ?? {}),
        accountId,
        type,
        amount: amt,
        toAccountId: type === 'TRANSFER' ? toAccountId : null,
        toAmount: type === 'TRANSFER' ? (crossCurrency ? Number(toAmount) || amt : amt) : null,
        title: title.trim() || null,
        description: description.trim() || null,
        categoryId: type === 'TRANSFER' ? null : categoryId || null,
        dateTime: isPlanned ? null : ms,
        dueDate: isPlanned ? ms : null,
      })
      await store.save('transactions', row)
      onClose()
    })

  const remove = () =>
    run(async () => {
      if (!tx || !confirm('Delete this transaction?')) return
      await store.remove('transactions', tx.id)
      onClose()
    })

  return (
    <Modal title={tx ? 'Edit transaction' : 'New transaction'} onClose={onClose}>
      <div className={"seg " + (type === "EXPENSE" ? "exp" : type === "INCOME" ? "inc" : "")}>
        {(['EXPENSE', 'INCOME', 'TRANSFER'] as TxType[]).map((t) => (
          <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>
            {t[0] + t.slice(1).toLowerCase()}
          </button>
        ))}
      </div>
      <Field label="Amount">
        <input type="number" inputMode="decimal" step="0.01" value={amount} autoFocus
          onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={type === 'TRANSFER' ? 'From account' : 'Account'}>
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency || d.ctx.base})</option>)}
        </select>
      </Field>
      {type === 'TRANSFER' ? (
        <>
          <Field label="To account">
            <select value={toAccountId} onChange={(e) => setToAccountId(e.target.value)}>
              <option value="">Select…</option>
              {d.accounts.filter((a) => a.id !== accountId).map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.currency || d.ctx.base})</option>
              ))}
            </select>
          </Field>
          {crossCurrency && (
            <Field label={`Amount received (${toAcc?.currency || d.ctx.base})`}>
              <input type="number" step="0.01" value={toAmount} onChange={(e) => setToAmount(e.target.value)} />
            </Field>
          )}
        </>
      ) : (
        <Field label="Category">
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">None</option>
            {d.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Title">
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Description">
        <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={isPlanned ? 'Due date' : 'Date and time'}>
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </Field>
      <label className="row" style={{ marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={isPlanned}
          onChange={(e) => setPlanned(e.target.checked)} />
        Planned (upcoming, not counted in balance yet)
      </label>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{tx && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}
