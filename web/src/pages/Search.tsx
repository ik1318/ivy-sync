import { useMemo, useState } from 'react'
import { useData } from '../data'
import { TxModal } from '../TxModal'
import { TxList } from './Home'
import type { Transaction } from '../types'

export function Search() {
  const d = useData()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Transaction | null>(null)
  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return d.transactions
      .filter((t) => {
        const cat = t.categoryId ? d.categoryMap.get(t.categoryId)?.name : ''
        const acc = d.accountMap.get(t.accountId)?.name
        return [t.title, t.description, cat, acc, String(t.amount)].some((x) => x?.toLowerCase().includes(s))
      })
      .sort((a, b) => (b.dateTime ?? b.dueDate ?? 0) - (a.dateTime ?? a.dueDate ?? 0))
      .slice(0, 300)
  }, [q, d.transactions])
  return (
    <div className="page">
      <h2>Search</h2>
      <input placeholder="Title, description, category, account or amount" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <div style={{ marginTop: 16 }}>
        {q.trim() ? <TxList txs={results} onPick={setEditing} /> : <div className="muted">Type to search all transactions.</div>}
      </div>
      {editing && <TxModal tx={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
