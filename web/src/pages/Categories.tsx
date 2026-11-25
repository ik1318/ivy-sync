import { useMemo, useState } from 'react'
import { ALL_TIME, convert, accountCurrency, money } from '../calc'
import { useData } from '../data'
import { blank } from '../defaults'
import { store } from '../store'
import { ColorPicker, Dot, Field, Modal, useAction } from '../ui'
import type { Category } from '../types'

function CategoryModal({ cat, onClose }: { cat?: Category; onClose: () => void }) {
  const d = useData()
  const [name, setName] = useState(cat?.name ?? '')
  const [color, setColor] = useState(cat?.color ?? -14575885)
  const { busy, error, run } = useAction()
  const save = () => run(async () => {
    if (!name.trim()) throw new Error('Enter a name')
    await store.save('categories', blank('categories', {
      ...(cat ?? { orderNum: d.categories.length }), name: name.trim(), color,
    }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!cat || !confirm(`Delete "${cat.name}"? Its transactions keep existing but lose the category.`)) return
    for (const t of d.transactions) {
      if (t.categoryId === cat.id) await store.save('transactions', { ...t, categoryId: null })
    }
    await store.remove('categories', cat.id)
    onClose()
  })
  return (
    <Modal title={cat ? 'Edit category' : 'New category'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Color"><ColorPicker value={color} onChange={setColor} /></Field>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 18 }}>
        <div>{cat && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

export function Categories() {
  const d = useData()
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const spent = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of d.transactions) {
      if (t.type !== 'EXPENSE' || t.dateTime == null || !t.categoryId) continue
      const v = convert(t.amount, accountCurrency(d.accountMap.get(t.accountId), d.ctx), d.ctx.base, d.ctx)
      if (v != null) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + v)
    }
    return m
  }, [d.transactions, d.ctx])
  void ALL_TIME
  return (
    <div className="page">
      <div className="row between"><h2>Categories</h2><button className="btn" onClick={() => setEditing('new')}>Add category</button></div>
      <div className="list">
        {d.categories.map((c) => (
          <div className="item" key={c.id} onClick={() => setEditing(c)}>
            <Dot color={c.color} />
            <div className="grow">{c.name}</div>
            <div className="muted">spent {money(spent.get(c.id) ?? 0, d.ctx.base)}</div>
          </div>
        ))}
      </div>
      {editing && <CategoryModal cat={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
