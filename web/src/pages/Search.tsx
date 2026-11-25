import { useMemo, useState } from 'react'
import { TxHistory } from '../components'
import { useData } from '../data'

export function Search() {
  const d = useData()
  const [q, setQ] = useState('')
  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return d.transactions
      .filter((t) => t.dateTime != null)
      .filter((t) => {
        const cat = t.categoryId ? d.categoryMap.get(t.categoryId)?.name : ''
        const acc = d.accountMap.get(t.accountId)?.name
        return [t.title, t.description, cat, acc, String(t.amount)].some((x) => x?.toLowerCase().includes(s))
      })
      .sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0))
      .slice(0, 300)
  }, [q, d.transactions])
  return (
    <div className="page">
      <h2>Search</h2>
      <input className="search" placeholder="Search title, description, category, account or amount" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <div style={{ marginTop: 16 }}>
        {q.trim() ? <TxHistory txs={results} empty="Nothing matches." /> : <div className="muted center">Type to search all transactions.</div>}
      </div>
    </div>
  )
}
