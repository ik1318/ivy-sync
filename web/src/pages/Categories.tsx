import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { argb, inRange, money, periodStats } from '../calc'
import { IncomeExpense, PeriodNav, SearchButton, TxHistory } from '../components'
import { openComposer, usePeriod } from '../compose'
import { useData } from '../data'
import { blank } from '../defaults'
import { usePrefs } from '../prefs'
import { store } from '../store'
import { ColorPicker, Field, Modal, useAction } from '../ui'
import type { Category } from '../types'

function CategoryModal({ cat, onClose, onDeleted }: { cat?: Category; onClose: () => void; onDeleted?: () => void }) {
  const d = useData()
  const [name, setName] = useState(cat?.name ?? '')
  const [color, setColor] = useState(cat?.color ?? -14575885)
  const { busy, error, run } = useAction()
  const save = () => run(async () => {
    if (!name.trim()) throw new Error('Enter a name')
    await store.save('categories', blank('categories', { ...(cat ?? { orderNum: d.categories.length }), name: name.trim(), color }))
    onClose()
  })
  const remove = () => run(async () => {
    if (!cat || !confirm(`Delete "${cat.name}"? Its transactions stay but lose the category.`)) return
    const used = d.transactions.filter((t) => t.categoryId === cat.id).map((t) => ({ ...t, categoryId: null }))
    await store.saveMany('transactions', used)
    await store.remove('categories', cat.id)
    onDeleted?.()
    onClose()
  })
  return (
    <Modal title={cat ? 'Edit category' : 'New category'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && save()} /></Field>
      <Field label="Color"><ColorPicker value={color} onChange={setColor} /></Field>
      {error && <div className="err">{error}</div>}
      <div className="row between" style={{ marginTop: 20 }}>
        <div>{cat && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}

/** Categories: each with this period's spending, sorted by spend, like the phone. */
export function Categories() {
  const d = useData()
  const { range } = usePeriod()
  const prefs = usePrefs()
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const rows = useMemo(() => d.categories
    .filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()))
    .map((c) => ({ c, s: periodStats(d.transactions, range, d.accountMap, d.ctx, (t) => t.categoryId === c.id) }))
    .sort((a, b) => b.s.expense - a.s.expense), [d.categories, d.transactions, range.from, range.to, q])
  const max = Math.max(1, ...rows.map((r) => r.s.expense))
  return (
    <div className="page">
      <div className="row between wrap">
        <h2>Categories</h2>
        <div className="row"><PeriodNav /><SearchButton /><button className="btn" onClick={() => setAdding(true)}>+ Category</button></div>
      </div>
      {prefs.categorySearch && <input className="search-in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search categories" style={{ marginTop: 14 }} />}
      <div className={'list' + (prefs.compactCategories ? ' compact' : '')}>
        {rows.map(({ c, s }) => (
          <Link to={`/categories/${c.id}`} className="item" key={c.id}>
            <div className="badge" style={{ background: argb(c.color) }}>{c.name[0]?.toUpperCase()}</div>
            <div className="grow">
              <div className="title">{c.name}</div>
              {!prefs.compactCategories && <div className="bar thin" style={{ marginTop: 6 }}><div style={{ width: `${(s.expense / max) * 100}%`, background: argb(c.color) }} /></div>}
            </div>
            <div className="amt">
              {s.expense > 0 ? <span className="neg">−{money(s.expense)}</span> : s.income > 0 ? <span className="pos">+{money(s.income)}</span> : <span className="muted">0.00</span>}
              <span>{d.ctx.base}</span>
            </div>
          </Link>
        ))}
      </div>
      {adding && <CategoryModal onClose={() => setAdding(false)} />}
    </div>
  )
}

export function CategoryDetail() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const d = useData()
  const { range } = usePeriod()
  const [editing, setEditing] = useState(false)
  const cat = d.categoryMap.get(id)
  const txs = useMemo(
    () => d.transactions.filter((t) => t.categoryId === id && inRange(t, range)).sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0)),
    [d.transactions, id, range.from, range.to],
  )
  if (!cat) return <div className="page"><Link to="/categories" className="back">‹ Categories</Link><div className="card muted">This category no longer exists.</div></div>
  const s = periodStats(d.transactions, range, d.accountMap, d.ctx, (t) => t.categoryId === id)
  return (
    <div className="page">
      <div className="detail-head" style={{ background: `linear-gradient(135deg, ${argb(cat.color)}, color-mix(in srgb, ${argb(cat.color)} 65%, #000))` }}>
        <div className="row between">
          <Link to="/categories" className="back light">‹ Categories</Link>
          <div className="row"><SearchButton category={id} light /><button className="btn glass" onClick={() => setEditing(true)}>Edit</button></div>
        </div>
        <div className="detail-name">{cat.name}</div>
        <div className="detail-bal">−{money(s.expense)} <small>{d.ctx.base}</small></div>
      </div>
      <div className="row between wrap" style={{ margin: '18px 0 4px' }}>
        <PeriodNav />
        <div className="row">
          <button className="btn red sm" onClick={() => openComposer({ type: 'EXPENSE', categoryId: id })}>− Expense</button>
          <button className="btn green sm" onClick={() => openComposer({ type: 'INCOME', categoryId: id })}>+ Income</button>
        </div>
      </div>
      <IncomeExpense income={s.income} expense={s.expense} currency={d.ctx.base} />
      <TxHistory txs={txs} />
      {editing && <CategoryModal cat={cat} onClose={() => setEditing(false)} onDeleted={() => nav('/categories')} />}
    </div>
  )
}
