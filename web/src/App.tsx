import { useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { store } from './store'
import { useData } from './data'
import { useAction } from './ui'
import { useTheme, type ThemeMode } from './theme'
import { Home } from './pages/Home'
import { Accounts } from './pages/Accounts'
import { Categories } from './pages/Categories'
import { Budgets } from './pages/Budgets'
import { Planned } from './pages/Planned'
import { Loans } from './pages/Loans'
import { Reports } from './pages/Reports'
import { Search } from './pages/Search'
import { Settings } from './pages/Settings'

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
      <div className="brand" style={{ margin: "0 0 14px", fontSize: 28 }}><img src="/icon-192.png" alt="" />Ivy Wallet</div>
      <p className="muted">Sign in with the same account you use in the phone app (Settings &gt; Cloud sync).</p>
      <label>Email</label>
      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label>Password</label>
      <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && signIn()} />
      {error && <div className="err">{error}</div>}
      {info && <div className="pos" style={{ marginTop: 8 }}>{info}</div>}
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn" disabled={busy || !email || !password} onClick={signIn}>Sign in</button>
        <button className="btn ghost" disabled={busy || !email || password.length < 8} onClick={signUp}>Create account</button>
      </div>
    </div>
  )
}

function Shell({ theme, setTheme }: { theme: ThemeMode; setTheme: (m: ThemeMode) => void }) {
  const d = useData()
  const links: [string, string, string][] = [
    ['/', '🏠', 'Home'], ['/accounts', '💳', 'Accounts'], ['/categories', '🏷️', 'Categories'], ['/budgets', '🎯', 'Budgets'],
    ['/planned', '🗓️', 'Planned'], ['/loans', '🤝', 'Loans'], ['/reports', '📊', 'Reports'], ['/search', '🔍', 'Search'],
    ['/settings', '⚙️', 'Settings'],
  ]
  const modes: [ThemeMode, string, string][] = [['LIGHT', '☀️', 'Light'], ['DARK', '🌙', 'Dark']]
  return (
    <div className="shell">
      <nav className="side">
        <div className="brand"><img src="/icon-192.png" alt="" />Ivy Wallet</div>
        {links.map(([to, icon, label]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span>{icon}</span>{label}
          </NavLink>
        ))}
        <div className="grow" />
        <div className="theme">
          {modes.map(([m, icon, label]) => (
            <button key={m} title={label} className={theme === m ? 'on' : ''} onClick={() => setTheme(m)}>{icon}</button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12, padding: '10px 14px 0' }}>
          {d.error ? <span className="neg">Sync error: {d.error}</span> : d.ready ? 'Live' : 'Loading…'}
        </div>
      </nav>
      <main className="main">
        {!d.ready ? <div className="muted">Loading your data…</div> : (
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/categories" element={<Categories />} />
            <Route path="/budgets" element={<Budgets />} />
            <Route path="/planned" element={<Planned />} />
            <Route path="/loans" element={<Loans />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/search" element={<Search />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
    </div>
  )
}

export default function App() {
  const [theme, setTheme] = useTheme()
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  useEffect(() => {
    if (uid) void store.start()
    else store.stop()
  }, [uid])

  if (session === undefined) return null
  return session ? <Shell theme={theme} setTheme={setTheme} /> : <Login />
}
