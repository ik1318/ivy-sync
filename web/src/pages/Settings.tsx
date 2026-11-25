import { useState, type ChangeEvent } from 'react'
import { blank, parseBackupFile, planImport, type ImportPlan } from '../defaults'
import { useData } from '../data'
import { store } from '../store'
import { supabase } from '../supabase'
import { TABLES } from '../types'
import { Field, useAction } from '../ui'

function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

export function Settings() {
  const d = useData()
  const [name, setName] = useState(d.settings?.name ?? '')
  const [currency, setCurrency] = useState(d.settings?.currency ?? 'SGD')
  const [rateCur, setRateCur] = useState('')
  const [rateVal, setRateVal] = useState('')
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const a = useAction()

  const saveBasics = () => a.run(async () => {
    await store.save('settings', blank('settings', {
      ...(d.settings ?? {}), name: name.trim(), currency: currency.trim().toUpperCase() || 'SGD',
    }))
  })

  const addRate = () => a.run(async () => {
    const r = Number(rateVal)
    if (!rateCur.trim() || !(r > 0)) throw new Error('Enter a currency code and a rate above 0')
    await store.save('exchange_rates', blank('exchange_rates', {
      baseCurrency: d.ctx.base, currency: rateCur.trim().toUpperCase(), rate: r, manualOverride: 1,
    }))
    setRateCur(''); setRateVal('')
  })

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    void a.run(async () => {
      setDone(null)
      setPlan(planImport(parseBackupFile(await f.arrayBuffer())))
    })
  }

  const doImport = () => a.run(async () => {
    if (!plan) return
    for (const t of TABLES) {
      const rows = plan.rows[t]
      if (rows?.length) await store.saveMany(t, rows as never)
    }
    setDone(Object.entries(plan.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', '))
    setPlan(null)
  })

  const exportJson = () => {
    const out: Record<string, unknown[]> = {}
    for (const t of TABLES) out[t] = [...store.maps[t].values()]
    download(`ivy-sync-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 1))
  }

  const exportCsv = () => {
    const head = ['Date', 'Account', 'Category', 'Type', 'Amount', 'Currency', 'Title', 'Description']
    const lines = [head.join(',')]
    for (const t of [...d.transactions].sort((x, y) => (x.dateTime ?? 0) - (y.dateTime ?? 0))) {
      const acc = d.accountMap.get(t.accountId)
      lines.push([
        t.dateTime ? new Date(t.dateTime).toISOString() : '', acc?.name, t.categoryId ? d.categoryMap.get(t.categoryId)?.name : '',
        t.type, t.amount, acc?.currency || d.ctx.base, t.title, t.description,
      ].map(csvCell).join(','))
    }
    download('ivy-transactions.csv', lines.join('\n'), 'text/csv')
  }

  return (
    <div className="page">
      <h2>Settings</h2>
      {a.error && <div className="err">{a.error}</div>}

      <h3>Profile</h3>
      <div className="card">
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Base currency"><input value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
        <div style={{ marginTop: 14 }}><button className="btn" disabled={a.busy} onClick={saveBasics}>Save</button></div>
      </div>

      <h3>Exchange rates (1 {d.ctx.base} = … )</h3>
      <div className="card">
        <table>
          <tbody>
            {d.ctx.rates.length === 0 && <tr><td className="muted">No rates yet. Add one for every non-{d.ctx.base} account.</td></tr>}
            {d.ctx.rates.map((r) => (
              <tr key={r.currency}>
                <td>{r.currency}</td><td>{r.rate}</td>
                <td><button className="btn danger" onClick={() => store.remove('exchange_rates', `${r.baseCurrency}|${r.currency}`)}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 12 }}>
          <input placeholder="Currency, e.g. USD" value={rateCur} onChange={(e) => setRateCur(e.target.value)} />
          <input placeholder="Rate" type="number" step="any" value={rateVal} onChange={(e) => setRateVal(e.target.value)} />
          <button className="btn" disabled={a.busy} onClick={addRate}>Add</button>
        </div>
      </div>

      <h3>Import from an Ivy backup</h3>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          Choose the zip from Ivy's Settings &gt; Backup data. Rows with the same ID are overwritten, never duplicated.
        </p>
        <input type="file" accept=".zip,.json" onChange={onFile} />
        {plan && (
          <div style={{ marginTop: 12 }}>
            <div>Found: {Object.entries(plan.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ')}</div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" disabled={a.busy} onClick={doImport}>{a.busy ? 'Importing…' : 'Import'}</button>
              <button className="btn ghost" onClick={() => setPlan(null)}>Cancel</button>
            </div>
          </div>
        )}
        {done && <div className="pos" style={{ marginTop: 10 }}>Imported {done}.</div>}
      </div>

      <h3>Export</h3>
      <div className="row">
        <button className="btn ghost" onClick={exportCsv}>Transactions CSV</button>
        <button className="btn ghost" onClick={exportJson}>Everything (JSON)</button>
      </div>

      <h3>Account</h3>
      <button className="btn danger" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  )
}
