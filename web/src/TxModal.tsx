import { useEffect, useMemo, useRef, useState } from 'react'
import { usePrefs } from './prefs'
import { accountCurrency, argb } from './calc'
import { closeComposer, type ComposeRequest } from './compose'
import { useData } from './data'
import { blank } from './defaults'
import { store } from './store'
import { Modal, dateInput, fromDateInput, useAction } from './ui'
import type { TxType } from './types'

const LAST_ACCOUNT = 'ivy-last-account'
/** The account used last time, like the phone app; falls back to the first account. */
const lastAccount = (ids: string[]) => {
  const last = localStorage.getItem(LAST_ACCOUNT)
  return last && ids.includes(last) ? last : ids[0] ?? ''
}

/** Add / edit a transaction. Opened from anywhere via openComposer(). */
export function TxModal({ req }: { req: ComposeRequest }) {
  const d = useData()
  const tx = req.tx
  const prefs = usePrefs()
  const pastTitles = useMemo(() => {
    const seen = new Set<string>()
    for (const t of [...d.transactions].sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0))) {
      if (t.title) seen.add(t.title)
      if (seen.size >= 200) break
    }
    return [...seen]
  }, [d.transactions])
  const [type, setType] = useState<TxType>(tx?.type ?? req.type ?? 'EXPENSE')
  const [accountId, setAccountId] = useState(tx?.accountId ?? req.accountId ?? lastAccount(d.accounts.map((a) => a.id)))
  const [toAccountId, setToAccountId] = useState(tx?.toAccountId ?? '')
  const [amount, setAmount] = useState(tx ? String(tx.amount) : '')
  const [toAmount, setToAmount] = useState(tx?.toAmount != null ? String(tx.toAmount) : '')
  const [title, setTitle] = useState(tx?.title ?? '')
  const [description, setDescription] = useState(tx?.description ?? '')
  const [categoryId, setCategoryId] = useState(tx?.categoryId ?? req.categoryId ?? '')
  const [planned, setPlanned] = useState(tx ? tx.dateTime == null : !!req.planned)
  const [when, setWhen] = useState(dateInput(tx?.dateTime ?? tx?.dueDate ?? Date.now()))
  const [showMore, setShowMore] = useState(!!tx?.description)
  const amountRef = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()
  useEffect(() => { amountRef.current?.focus() }, [])

  const fromAcc = d.accountMap.get(accountId)
  const toAcc = d.accountMap.get(toAccountId)
  const cur = accountCurrency(fromAcc, d.ctx)
  const crossCurrency = type === 'TRANSFER' && fromAcc && toAcc && cur !== accountCurrency(toAcc, d.ctx)

  const save = () => run(async () => {
    const amt = Number(amount)
    if (!accountId) throw new Error('Pick an account')
    if (!(amt > 0)) throw new Error('Enter an amount above 0')
    if (type === 'TRANSFER' && (!toAccountId || toAccountId === accountId)) throw new Error('Pick a different destination account')
    const ms = fromDateInput(when) ?? Date.now()
    await store.save('transactions', blank('transactions', {
      ...(tx ?? {}),
      accountId, type, amount: amt,
      toAccountId: type === 'TRANSFER' ? toAccountId : null,
      toAmount: type === 'TRANSFER' ? (crossCurrency ? Number(toAmount) || amt : amt) : null,
      title: title.trim() || null,
      description: description.trim() || null,
      categoryId: type === 'TRANSFER' ? null : categoryId || null,
      dateTime: planned ? null : ms,
      dueDate: planned ? ms : null,
    }))
    localStorage.setItem(LAST_ACCOUNT, accountId)
    closeComposer()
  })

  const remove = () => run(async () => {
    if (!tx || !confirm('Delete this transaction?')) return
    await store.remove('transactions', tx.id)
    closeComposer()
  })

  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void save() } }
  const heading = tx ? 'Edit transaction' : type === 'INCOME' ? 'New income' : type === 'TRANSFER' ? 'New transfer' : 'New expense'

  return (
    <Modal title={heading} onClose={closeComposer}>
      <div className={'seg ' + (type === 'EXPENSE' ? 'exp' : type === 'INCOME' ? 'inc' : '')}>
        {(['EXPENSE', 'INCOME', 'TRANSFER'] as TxType[]).map((t) => (
          <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t[0] + t.slice(1).toLowerCase()}</button>
        ))}
      </div>

      <div className={'amount-in ' + (type === 'INCOME' ? 'inc' : type === 'EXPENSE' ? 'exp' : '')}>
        <input ref={amountRef} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00"
          value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={enter} />
        <span>{cur}</span>
      </div>

      <label>{type === 'TRANSFER' ? 'From account' : 'Account'}</label>
      <div className="chips">
        {d.accounts.map((a) => (
          <button key={a.id} className={'chip ' + (a.id === accountId ? 'on' : '')} onClick={() => setAccountId(a.id)}
            style={a.id === accountId ? { background: argb(a.color), borderColor: argb(a.color) } : undefined}>
            {a.name}
          </button>
        ))}
      </div>

      {type === 'TRANSFER' ? (
        <>
          <label>To account</label>
          <div className="chips">
            {d.accounts.filter((a) => a.id !== accountId).map((a) => (
              <button key={a.id} className={'chip ' + (a.id === toAccountId ? 'on' : '')} onClick={() => setToAccountId(a.id)}
                style={a.id === toAccountId ? { background: argb(a.color), borderColor: argb(a.color) } : undefined}>
                {a.name}
              </button>
            ))}
          </div>
          {crossCurrency && (
            <>
              <label>Amount received ({accountCurrency(toAcc, d.ctx)})</label>
              <input type="number" step="0.01" value={toAmount} onChange={(e) => setToAmount(e.target.value)} onKeyDown={enter} />
            </>
          )}
        </>
      ) : (
        <>
          <label>Category</label>
          <div className="chips">
            {(prefs.sortCategoriesAz ? [...d.categories].sort((a, b) => a.name.localeCompare(b.name)) : d.categories).map((c) => (
              <button key={c.id} className={'chip ' + (c.id === categoryId ? 'on' : '')} onClick={() => setCategoryId(c.id === categoryId ? '' : c.id)}
                style={c.id === categoryId ? { background: argb(c.color), borderColor: argb(c.color) } : undefined}>
                <i style={{ background: argb(c.color) }} />{c.name}
              </button>
            ))}
          </div>
        </>
      )}

      <label>Title</label>
      <input value={title} placeholder="What was it for?" onChange={(e) => setTitle(e.target.value)} onKeyDown={enter}
        list={prefs.titleSuggestions ? 'title-suggestions' : undefined} />
      {prefs.titleSuggestions && <datalist id="title-suggestions">{pastTitles.map((x) => <option key={x} value={x} />)}</datalist>}

      <div className="row" style={{ gap: 10, marginTop: 2 }}>
        <div style={{ flex: 1 }}>
          <label>{planned ? 'Due date' : 'Date & time'}</label>
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </div>
        <label className="check" style={{ marginTop: 34 }}>
          <input type="checkbox" checked={planned} onChange={(e) => setPlanned(e.target.checked)} /> Planned
        </label>
      </div>

      {showMore ? (
        <>
          <label>Description</label>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </>
      ) : (
        <button className="link" onClick={() => setShowMore(true)}>+ Add description</button>
      )}

      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 20 }}>
        <div>{tx && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={closeComposer}>Cancel</button>
          <button className={'btn ' + (type === 'INCOME' ? 'green' : type === 'EXPENSE' ? 'red' : '')} disabled={busy} onClick={save}>
            {tx ? 'Save' : 'Add'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
