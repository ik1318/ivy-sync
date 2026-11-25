import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

/**
 * OAuth approval screen (Supabase "authorization path"). An AI app asking for access lands here
 * with ?authorization_id=…; you see who is asking and approve or deny.
 *
 * Safety: approval is only possible when the app sends you back to a trusted AI provider's own
 * website over HTTPS. Anything else can only be denied.
 */
const TRUSTED_HOSTS = ['claude.ai', 'claude.com']

function trustedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri)
    return u.protocol === 'https:' && TRUSTED_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))
  } catch {
    return false
  }
}

interface Details {
  authorization_id: string
  redirect_uri: string
  client: { id: string; name: string; uri: string }
  user: { email: string }
  scope: string
}

export function Consent({ signedIn }: { signedIn: boolean }) {
  const id = new URLSearchParams(location.search).get('authorization_id') ?? ''
  const [details, setDetails] = useState<Details | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!signedIn || !id) return
    void (async () => {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id)
      if (error) return setError(error.message)
      if ('redirect_url' in data) {
        // Already approved earlier for this app: only follow it back to a trusted site.
        if (trustedRedirect(data.redirect_url)) window.location.href = data.redirect_url
        else setError('This request wants to send you to an untrusted site, so it was stopped.')
        return
      }
      setDetails(data as Details)
    })()
  }, [signedIn, id])

  const decide = async (approve: boolean) => {
    setBusy(true)
    setError(null)
    const fn = approve ? supabase.auth.oauth.approveAuthorization : supabase.auth.oauth.denyAuthorization
    const { data, error } = await fn.call(supabase.auth.oauth, id)
    setBusy(false)
    if (error) return setError(error.message)
    if (data && trustedRedirect(data.redirect_url)) window.location.href = data.redirect_url
    else setDone(approve ? 'Approved.' : 'Denied. You can close this tab.')
  }
  const [done, setDone] = useState<string | null>(null)

  if (!id) return <div className="login card"><h2>Nothing to approve</h2><p className="muted">This page is only used when an AI app asks to connect.</p></div>
  if (!signedIn) return null // the parent shows the sign-in form first

  const trusted = details ? trustedRedirect(details.redirect_uri) : false
  return (
    <div className="login card consent">
      <div className="brand big"><img src="/icon-192.png" alt="" /><span>Ivy Wallet</span></div>
      {error && <div className="err">{error}</div>}
      {done && <p>{done}</p>}
      {!details && !error && !done && <p className="muted">Checking the request…</p>}
      {details && !done && (
        <>
          <h3 style={{ margin: '8px 0 4px' }}><b>{details.client.name || 'An app'}</b> wants access to your Ivy Wallet</h3>
          <p className="muted" style={{ marginTop: 0 }}>Signed in as {details.user.email}</p>
          <div className="perm">
            <div>It will be able to:</div>
            <ul>
              <li>Read all your accounts, transactions, categories, budgets, planned payments and loans</li>
              <li>Add, change and delete them (deleting always needs your confirmation in the chat)</li>
            </ul>
            <div className="muted small">Sends you back to: <code>{new URL(details.redirect_uri).host}</code></div>
          </div>
          {!trusted && (
            <div className="err">
              This app is not a trusted AI provider (it does not return to claude.ai), so approving is blocked.
            </div>
          )}
          <div className="row" style={{ marginTop: 18 }}>
            <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>Deny</button>
            <button className="btn" disabled={busy || !trusted} onClick={() => decide(true)}>Approve</button>
          </div>
          <p className="muted small" style={{ marginTop: 14 }}>You can remove access any time in Settings &gt; Connected AI apps.</p>
        </>
      )}
    </div>
  )
}
