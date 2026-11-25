import { useEffect, useState, type ChangeEvent } from 'react'
import { blank, parseBackupFile, planImport, type ImportPlan } from '../defaults'
import { useData } from '../data'
import { store } from '../store'
import { supabase } from '../supabase'
import { TABLES } from '../types'
import { Field, useAction } from '../ui'
import { AutoEntries } from './AutoEntries'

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
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const a = useAction()

  const saveBasics = () => a.run(async () => {
    await store.save('settings', blank('settings', {
      ...(d.settings ?? {}), name: name.trim(), currency: currency.trim().toUpperCase() || 'SGD',
    }))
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

      <ConnectedApps />

      <AutoEntries />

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

/** AI apps you approved through the connector sign-in, with a one-click revoke. */
function ConnectedApps() {
  const [grants, setGrants] = useState<{ client: { id: string; name: string }; granted_at: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = async () => {
    const { data, error } = await supabase.auth.oauth.listGrants()
    if (error) setErr(error.message)
    else setGrants(data)
  }
  useEffect(() => { void load() }, [])
  const revoke = async (clientId: string, name: string) => {
    if (!confirm(`Remove ${name}'s access to your Ivy Wallet?`)) return
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId })
    if (error) setErr(error.message)
    await load()
  }
  return (
    <>
      <h3>Connected AI apps</h3>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          To use Claude on your phone or the web: in claude.ai go to Settings &gt; Connectors &gt; Add custom connector and
          enter <code>{location.origin}/api/mcp</code>. You will be asked to sign in here and approve.
        </p>
        {err && <div className="err">{err}</div>}
        {grants && grants.length === 0 && <div className="muted">No AI apps have access.</div>}
        {grants?.map((g) => (
          <div className="row between" key={g.client.id} style={{ padding: '8px 0' }}>
            <div><b>{g.client.name || 'Unnamed app'}</b> <span className="muted small">since {new Date(g.granted_at).toLocaleDateString()}</span></div>
            <button className="btn danger sm" onClick={() => revoke(g.client.id, g.client.name || 'this app')}>Revoke</button>
          </div>
        ))}
      </div>
    </>
  )
}
