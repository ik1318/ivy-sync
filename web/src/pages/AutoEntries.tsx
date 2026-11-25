import { useEffect, useState } from 'react'
import script from '../../../integrations/gmail-ocbc.gs?raw'
import { useData } from '../data'
import { supabase } from '../supabase'
import { copyText } from '../ui'

interface Status { exists: boolean; account_id?: string | null; created_at?: string; last_used_at?: string | null; logged?: number }

/** Settings > Email auto-entries: key for the Gmail script, target account, setup steps. */
export function AutoEntries() {
  const d = useData()
  const [status, setStatus] = useState<Status | null>(null)
  const [accountId, setAccountId] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const load = async () => {
    const { data, error } = await supabase.rpc('ingest_key_status')
    if (error) return setErr(error.message)
    const s = data as Status
    setStatus(s)
    const fallback = d.accounts.find((a) => a.name.toLowerCase() === 'ocbc')?.id ?? d.accounts[0]?.id ?? ''
    setAccountId(s.account_id || fallback)
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    if (status?.exists && !confirm('Make a new key? The old one stops working immediately; update the Gmail script with the new one.')) return
    const { data, error } = await supabase.rpc('create_ingest_key', { p_account_id: accountId || null })
    if (error) return setErr(error.message)
    setNewKey(data as string)
    await load()
  }
  const changeAccount = async (id: string) => {
    setAccountId(id)
    if (status?.exists) {
      const { error } = await supabase.rpc('set_ingest_account', { p_account_id: id })
      if (error) setErr(error.message)
    }
  }
  const revoke = async () => {
    if (!confirm('Turn off email auto-entries? The Gmail script will stop being able to log anything.')) return
    const { error } = await supabase.rpc('revoke_ingest_key')
    if (error) return setErr(error.message)
    setNewKey(null)
    await load()
  }
  const copy = async (text: string, what: string) => {
    const ok = await copyText(text)
    setCopied(ok ? what : what + '-failed')
    setTimeout(() => setCopied(null), 2500)
  }

  return (
    <>
      <h3>Email auto-entries</h3>
      <div className="card">
        {err && <div className="err">{err}</div>}
        <label>OCBC alerts go to</label>
        <select value={accountId} onChange={(e) => changeAccount(e.target.value)}>
          {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>

        {status?.exists && !newKey && (
          <p className="muted small">
            On since {new Date(status.created_at!).toLocaleDateString()} · {status.logged ?? 0} emails logged
            {status.last_used_at ? ` · last ${new Date(status.last_used_at).toLocaleString()}` : ''}
          </p>
        )}

        {newKey && (
          <div className="perm" style={{ marginTop: 12 }}>
            <b>Key · shown once</b>
            <div className="row" style={{ marginTop: 8 }}>
              <code style={{ wordBreak: 'break-all', flex: 1 }}>{newKey}</code>
              <button className="btn sm" onClick={() => copy(newKey, 'key')}>{copied === 'key' ? 'Copied' : copied === 'key-failed' ? 'Select it' : 'Copy'}</button>
            </div>
          </div>
        )}

        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn" onClick={generate}>{status?.exists ? 'New key' : 'Turn on'}</button>
          {status?.exists && <button className="btn danger" onClick={revoke}>Turn off</button>}
        </div>

        <details style={{ marginTop: 16 }}>
          <summary>Gmail script setup</summary>
          <ol style={{ lineHeight: 1.7 }}>
            <li>Open <b>script.google.com</b> with the Gmail account that gets OCBC alerts, and create a <b>New project</b>.</li>
            <li>Replace the code with the script below and save.</li>
            <li>Project Settings (gear) &gt; Script properties: add <code>IVY_INGEST_KEY</code> = your key, and
              <code>TRASH_AFTER_LOGGING</code> = <code>true</code> (or <code>false</code> to keep the emails).</li>
            <li>Choose the function <code>installTrigger</code> and press <b>Run</b>; approve the permission prompt.</li>
          </ol>
          <button className="btn ghost sm" onClick={() => copy(script, 'script')}>{copied === 'script' ? 'Copied' : 'Copy script'}</button>
          {copied === 'script-failed' && <div className="err">Your browser blocked copying. Click in the box below, press Ctrl+A, then Ctrl+C.</div>}
          <textarea className="script-box" readOnly value={script} rows={10} onFocus={(e) => e.currentTarget.select()} />
        </details>
      </div>
    </>
  )
}
