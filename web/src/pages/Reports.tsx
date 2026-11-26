import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ALL_TIME, accountCurrency, argb, convert, currentPeriodMonth, inRange, money, monthRange } from '../calc'
import { useData } from '../data'
import { usePrefs } from '../prefs'
import type { TxType } from '../types'

export function Reports() {
  const d = useData()
  const { startDay } = usePrefs()
  const cur = currentPeriodMonth()
  const [ym, setYm] = useState(cur)
  const [all, setAll] = useState(false)
  const [type, setType] = useState<TxType>('EXPENSE')
  const range = all ? ALL_TIME : monthRange(ym.y, ym.m)

  const inBase = (amount: number, accountId: string) =>
    convert(amount, accountCurrency(d.accountMap.get(accountId), d.ctx), d.ctx.base, d.ctx) ?? 0

  const byCategory = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of d.transactions) {
      if (t.type !== type || !inRange(t, range)) continue
      const key = t.categoryId ?? ''
      m.set(key, (m.get(key) ?? 0) + inBase(t.amount, t.accountId))
    }
    return [...m.entries()]
      .map(([id, value]) => ({
        name: id ? d.categoryMap.get(id)?.name ?? 'Unknown' : 'Uncategorized',
        color: id ? argb(d.categoryMap.get(id)?.color) : '#888',
        value: Math.round(value * 100) / 100,
      }))
      .sort((a, b) => b.value - a.value)
  }, [d.transactions, type, range.from, range.to])

  const monthly = useMemo(() => {
    const out: { label: string; Income: number; Expense: number }[] = []
    for (let i = 11; i >= 0; i--) {
      const dt = new Date(cur.y, cur.m - i, 1)
      const r = monthRange(dt.getFullYear(), dt.getMonth())
      let inc = 0, exp = 0
      for (const t of d.transactions) {
        if (t.type === 'TRANSFER' || !inRange(t, r)) continue
        const v = inBase(t.amount, t.accountId)
        if (t.type === 'INCOME') inc += v
        else exp += v
      }
      out.push({ label: dt.toLocaleString(undefined, { month: 'short', year: '2-digit' }), Income: Math.round(inc), Expense: Math.round(exp) })
    }
    return out
  }, [d.transactions, startDay])

  const total = byCategory.reduce((s, x) => s + x.value, 0)
  const shift = (n: number) => {
    const dt = new Date(ym.y, ym.m + n, 1)
    setYm({ y: dt.getFullYear(), m: dt.getMonth() })
  }

  return (
    <div className="page">
      <div className="row between wrap">
        <h2>Reports</h2>
        <div className="row">
          {!all && <button className="btn ghost" onClick={() => shift(-1)}>‹</button>}
          <strong style={{ minWidth: 130, textAlign: 'center' }}>{range.label}</strong>
          {!all && <button className="btn ghost" onClick={() => shift(1)}>›</button>}
          <button className="btn ghost" onClick={() => setAll(!all)}>{all ? 'By month' : 'All time'}</button>
        </div>
      </div>
      <div className="seg" style={{ maxWidth: 260 }}>
        <button className={type === 'EXPENSE' ? 'on' : ''} onClick={() => setType('EXPENSE')}>Expenses</button>
        <button className={type === 'INCOME' ? 'on' : ''} onClick={() => setType('INCOME')}>Income</button>
      </div>

      <h3>By category · {money(total, d.ctx.base)}</h3>
      {byCategory.length === 0 ? <div className="card muted">No data in this period.</div> : (
        <div className="card row wrap" style={{ alignItems: 'flex-start' }}>
          <div style={{ width: 300, height: 260 }}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={byCategory} dataKey="value" nameKey="name" innerRadius={55} outerRadius={110}>
                  {byCategory.map((c, i) => <Cell key={i} fill={c.color} stroke="none" />)}
                </Pie>
                <Tooltip formatter={(v) => money(Number(v), d.ctx.base)} contentStyle={{ background: '#181b22', border: '1px solid #2a2f3a' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <table style={{ flex: 1, minWidth: 240 }}>
            <tbody>
              {byCategory.map((c) => (
                <tr key={c.name}>
                  <td><span className="dot" style={{ background: c.color, display: 'inline-block', marginRight: 8 }} />{c.name}</td>
                  <td>{money(c.value)}</td>
                  <td className="muted">{total ? ((c.value / total) * 100).toFixed(1) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>Last 12 months ({d.ctx.base})</h3>
      <div className="card" style={{ height: 300 }}>
        <ResponsiveContainer>
          <BarChart data={monthly}>
            <CartesianGrid stroke="#2a2f3a" vertical={false} />
            <XAxis dataKey="label" stroke="#8b93a5" />
            <YAxis stroke="#8b93a5" />
            <Tooltip contentStyle={{ background: '#181b22', border: '1px solid #2a2f3a' }} />
            <Legend />
            <Bar dataKey="Income" fill="#3ecf8e" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Expense" fill="#ff6b6b" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
