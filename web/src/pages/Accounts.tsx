import { useState } from 'react'
import { accountBalance, accountCurrency, money } from '../calc'
import { useData } from '../data'
import { blank } from '../defaults'
import { store } from '../store'
import { ColorPicker, Dot, Field, Modal, useAction } from '../ui'
import type { Account } from '../types'

function AccountModal({ acc, onClose }: { acc?: Account; onClose: () => void }) {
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
      name: name.trim(),
      currency: currency.trim().toUpperCase() || null,
      color,
      includeInBalance: include ? 1 : 0,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!acc) return
    const used = d.transactions.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id).length
    if (!confirm(`Delete "${acc.name}" and its ${used} transactions? This cannot be undone.`)) return
    for (const t of d.transactions) {
      if (t.accountId === acc.id || t.toAccountId === acc.id) await store.remove('transactions', t.id)
    }
    await store.remove('accounts', acc.id)
    onClose()
  })

  return (
    <Modal title={acc ? 'Edit account' : 'New account'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Currency (e.g. SGD)"><input value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
      <Field label="Color"><ColorPicker value={color} onChange={setColor} /></Field>
      <label className="row" style={{ marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={include} onChange={(e) => setInclude(e.target.checked)} />
        Include in total balance
      </label>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{acc && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

export function Accounts() {
  const d = useData()
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  return (
    <div className="page">
      <div className="row between"><h2>Accounts</h2><button className="btn" onClick={() => setEditing('new')}>Add account</button></div>
      <div className="list">
        {d.accounts.map((a) => (
          <div className="item" key={a.id} onClick={() => setEditing(a)}>
            <Dot color={a.color} />
            <div className="grow">
              <div>{a.name}</div>
              <div className="muted" style={{ fontSize: 12 }}>{accountCurrency(a, d.ctx)}{a.includeInBalance ? '' : ' · not in total'}</div>
            </div>
            <div>{money(accountBalance(a, d.transactions), accountCurrency(a, d.ctx))}</div>
          </div>
        ))}
      </div>
      {editing && <AccountModal acc={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
