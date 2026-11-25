import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { TxHistory } from '../components'
import { useData } from '../data'

/** Search all transactions, or only one account's / category's when opened from there. */
export function Search() {
  const d = useData()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const accountId = params.get('account')
  const categoryId = params.get('category')
  const scope = accountId ? d.accountMap.get(accountId)?.name : categoryId ? d.categoryMap.get(categoryId)?.name : undefined
  const [q, setQ] = useState('')

  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return d.transactions
      .filter((t) => t.dateTime != null)
      .filter((t) => (accountId ? t.accountId === accountId || t.toAccountId === accountId : true))
      .filter((t) => (categoryId ? t.categoryId === categoryId : true))
      .filter((t) => {
        const cat = t.categoryId ? d.categoryMap.get(t.categoryId)?.name : ''
        const acc = d.accountMap.get(t.accountId)?.name
        return [t.title, t.description, cat, acc, String(t.amount)].some((x) => x?.toLowerCase().includes(s))
      })
      .sort((a, b) => (b.dateTime ?? 0) - (a.dateTime ?? 0))
      .slice(0, 300)
  }, [q, d.transactions, accountId, categoryId])

  return (
    <div className="page">
      <button className="back link-back" onClick={() => nav(-1)}>‹ Back</button>
      <h2>{scope ? `Search in ${scope}` : 'Search'}</h2>
      <input className="search" placeholder="Title, description, category, account or amount" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <div style={{ marginTop: 16 }}>
        {q.trim() ? <TxHistory txs={results} empty="Nothing matches." /> : <div className="muted center">Type to search{scope ? ` ${scope}` : ' all transactions'}.</div>}
      </div>
    </div>
  )
}
