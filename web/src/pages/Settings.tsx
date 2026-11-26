import { useEffect, useState, type ChangeEvent } from 'react'
import { blank, parseBackupFile, planImport, type ImportPlan } from '../defaults'
import { usePeriod } from '../compose'
import { useData } from '../data'
import { setPref, usePrefs, type Prefs } from '../prefs'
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
  const prefs = usePrefs()
  const { reset } = usePeriod()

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

      <h3>App settings</h3>
      <div className="card prefs">
        <Switch k="hideBalance" title="Hide balance" desc="Hide the balance on the Home screen" />
        <Switch k="hideIncome" title="Hide income" desc="Hide the income amount on the Home screen" />
        <Switch k="transfersAsIncomeExpense" title="Transfers as income/expense" desc="Count transfers as income and expense in the period totals" />
        <div className="pref-row">
          <div className="grow"><b>Start date of month</b><div className="muted small">Day your monthly period begins</div></div>
          <select value={prefs.startDay} onChange={(e) => { setPref('startDay', Number(e.target.value)); reset() }}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>

      <h3>Advanced features</h3>
      <div className="card prefs">
        <Switch k="sortCategoriesAz" title="Sort categories list" desc="Show categories A-Z when adding a transaction" />
        <Switch k="compactAccounts" title="Compact account cards" desc="Denser Accounts page" />
        <Switch k="compactCategories" title="Compact category cards" desc="Simplified Categories page" />
        <Switch k="titleSuggestions" title="Show previous title suggestions" desc="Suggest past titles when creating an entry" />
        <Switch k="categorySearch" title="Search within categories" desc="Show a search box on the Categories page" />
        <Switch k="hideTotalBalance" title="Hide account total balance" desc="Hide the total on the Accounts page" />
        <Switch k="accountColors" title="Colorful account labels" desc="Show account colors in transactions" />
        <div className="muted small" style={{ marginTop: 8 }}>These are saved in this browser, like the phone keeps them on the phone.</div>
      </div>

      <ConnectedApps />

      <AutoEntries />

      <h3>Import backup</h3>
      <div className="card">
        <label className="btn ghost file-btn">Choose backup file<input type="file" accept=".zip,.json" onChange={onFile} hidden /></label>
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

type BoolPref = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs]

function Switch({ k, title, desc }: { k: BoolPref; title: string; desc: string }) {
  const prefs = usePrefs()
  return (
    <label className="pref-row">
      <div className="grow"><b>{title}</b><div className="muted small">{desc}</div></div>
      <input type="checkbox" className="switch" checked={prefs[k]} onChange={(e) => setPref(k, e.target.checked)} />
    </label>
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
        <div className="row between" style={{ marginBottom: 6 }}>
          <span className="muted">Connector URL</span>
          <code>{location.origin}/api/mcp</code>
        </div>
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
