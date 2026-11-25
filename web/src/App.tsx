import { useEffect, useRef, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { store } from './store'
import { useData } from './data'
import { useAction } from './ui'
import { useTheme, type ThemeMode } from './theme'
import { openComposer, useComposer } from './compose'
import { TxModal } from './TxModal'
import { Home } from './pages/Home'
import { AccountDetail, Accounts } from './pages/Accounts'
import { Categories, CategoryDetail } from './pages/Categories'
import { Budgets } from './pages/Budgets'
import { Planned } from './pages/Planned'
import { Loans } from './pages/Loans'
import { Reports } from './pages/Reports'
import { Search } from './pages/Search'
import { Settings } from './pages/Settings'
import { Consent } from './pages/Consent'

function Brand({ big }: { big?: boolean }) {
  return (
    <div className={'brand' + (big ? ' big' : '')}>
      <img src="/icon-192.png" alt="" />
      <span>Ivy Wallet</span>
    </div>
  )
}

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [info, setInfo] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const signIn = () => run(async () => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
  })
  const signUp = () => run(async () => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
    if (error) throw error
    if (!data.session) setInfo('Account created. Confirm the email, then sign in.')
  })
  return (
    <div className="login card">
      <Brand big />
      <p className="muted">Sign in with the same account you use in the phone app (Settings &gt; Cloud sync).</p>
      <label>Email</label>
      <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label>Password</label>
      <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && signIn()} />
      {error && <div className="err">{error}</div>}
      {info && <div className="pos" style={{ marginTop: 8 }}>{info}</div>}
      <div className="row" style={{ marginTop: 18 }}>
        <button className="btn" disabled={busy || !email || !password} onClick={signIn}>Sign in</button>
        <button className="btn ghost" disabled={busy || !email || password.length < 8} onClick={signUp}>Create account</button>
      </div>
    </div>
  )
}

/** The phone's "+" button: Expense / Income / Transfer / Planned payment. */
function NewMenu({ className, up }: { className?: string; up?: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const pick = (fn: () => void) => () => { setOpen(false); fn() }
  return (
    <div className={'newmenu ' + (className ?? '')} ref={ref}>
      <button className="btn new-btn" onClick={() => setOpen(!open)} aria-expanded={open} title="Add (N)">
        <span className="plus">+</span><span className="lbl">New</span>
      </button>
      {open && (
        <div className={'menu' + (up ? ' up' : '')}>
          <button onClick={pick(() => openComposer({ type: 'EXPENSE' }))}><i className="d red" />Expense</button>
          <button onClick={pick(() => openComposer({ type: 'INCOME' }))}><i className="d green" />Income</button>
          <button onClick={pick(() => openComposer({ type: 'TRANSFER' }))}><i className="d ivy" />Transfer</button>
          <button onClick={pick(() => openComposer({ type: 'EXPENSE', planned: true }))}><i className="d gray" />Planned payment</button>
        </div>
      )}
    </div>
  )
}

function Shell({ theme, setTheme }: { theme: ThemeMode; setTheme: (m: ThemeMode) => void }) {
  const d = useData()
  const compose = useComposer()
  const loc = useLocation()

  // "N" opens a new expense from anywhere (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
        e.preventDefault()
        openComposer({ type: 'EXPENSE' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const main: [string, string, string][] = [['/', '🏠', 'Home'], ['/accounts', '💳', 'Accounts']]
  const more: [string, string, string][] = [
    ['/categories', '🏷️', 'Categories'], ['/budgets', '🎯', 'Budgets'], ['/planned', '🗓️', 'Planned payments'],
    ['/reports', '📊', 'Reports'], ['/settings', '⚙️', 'Settings'],
  ]
  const link = ([to, icon, label]: [string, string, string]) => (
    <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
      <span>{icon}</span>{label}
    </NavLink>
  )

  return (
    <div className="shell">
      <nav className="side">
        <Brand />
        <NewMenu className="side-new" />
        {main.map(link)}
        <div className="side-label">More</div>
        {more.map(link)}
        <div className="grow" />
        <div className="theme">
          <button className={theme === 'LIGHT' ? 'on' : ''} onClick={() => setTheme('LIGHT')}>☀️ Light</button>
          <button className={theme === 'DARK' ? 'on' : ''} onClick={() => setTheme('DARK')}>🌙 Dark</button>
        </div>
      </nav>
      <main className="main">
        {d.error && <div className="banner">Can't reach the server right now ({d.error}). It will retry.</div>}
        {!d.ready ? <div className="muted center" style={{ marginTop: '20vh' }}>Loading your data…</div> : (
          <div key={loc.pathname} className="route">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/accounts" element={<Accounts />} />
              <Route path="/accounts/:id" element={<AccountDetail />} />
              <Route path="/categories" element={<Categories />} />
              <Route path="/categories/:id" element={<CategoryDetail />} />
              <Route path="/budgets" element={<Budgets />} />
              <Route path="/planned" element={<Planned />} />
              <Route path="/loans" element={<Loans />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/search" element={<Search />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
        )}
      </main>
      <NewMenu className="fab" up />
      {compose && <TxModal key={compose.tx?.id ?? 'new'} req={compose} />}
    </div>
  )
}

/** Dev only: `?demo=<url of an Ivy backup>` loads data in memory without signing in. Removed from production builds. */
function useDemo(): boolean {
  const demo = import.meta.env.DEV ? new URLSearchParams(location.search).get('demo') : null
  useEffect(() => {
    if (!import.meta.env.DEV || !demo) return
    void (async () => {
      const { parseBackupFile, planImport } = await import('./defaults')
      const buf = await (await fetch(demo)).arrayBuffer()
      store.loadLocal(planImport(parseBackupFile(buf)).rows)
    })()
  }, [demo])
  return !!demo
}

export default function App() {
  const [theme, setTheme] = useTheme()
  const demo = useDemo()
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (demo) return
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [demo])

  const uid = session?.user.id
  useEffect(() => {
    if (demo) return
    if (uid) void store.start()
    else store.stop()
  }, [uid, demo])

  if (demo) return <Shell theme={theme} setTheme={setTheme} />
  if (session === undefined) return null
  // AI app approval: sign in first (if needed), then approve or deny.
  if (location.pathname === '/oauth/consent') return session ? <Consent signedIn /> : <Login />
  return session ? <Shell theme={theme} setTheme={setTheme} /> : <Login />
}
