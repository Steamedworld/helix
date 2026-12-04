import { useState, type FormEvent } from 'react'
import { Warning } from '@phosphor-icons/react'
import { Mark, Wordmark } from '../components/Mark'
import { Key } from '../components/Key'
import { useCinema } from '../CinemaContext'
import { useAuth } from '../../context/AuthContext'
import { page, field, lab } from './entryStyles'
import './../fonts'
import '../cinema.css'

/** Shown while the existing session check runs. */
export function SessionLoading() {
  return (
    <div className="cos"><div data-screen-label="Launch" aria-label="Helix" role="status" style={{ ...page, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 30 }}>
      <Mark scale={2} animate /><div style={{ animation: 'cosIn .6s .4s both' }}><Wordmark /></div></div></div>)
}

/**
 * Cinema OS sign-in over the existing cookie session (POST /api/v1/auth/login). It adds no account system:
 * the server owns credentials, rate limiting and sessions.
 */
export function ProductionSignIn() {
  const { login } = useAuth()
  const [name, setName] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !pass) { setErr('Enter your name and password.'); return }
    setBusy(true); setErr('')
    const r = await login(name.trim(), pass)
    setBusy(false)
    if (!r.ok) setErr(r.error ?? 'Sign-in failed.')
  }
  return (
    <div className="cos">
      <div data-screen-label="Sign in" style={page}>
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 380, margin: 'auto', display: 'flex', flexDirection: 'column' }} noValidate>
          <Mark />
          <h1 style={{ font: '300 44px/1 var(--font)', letterSpacing: '-.03em', margin: '32px 0 0' }}>Sign in</h1>
          <label htmlFor="hx-name" style={{ ...lab, margin: '32px 0 8px' }}>Name</label>
          <input id="hx-name" type="text" value={name} onChange={(e) => { setName(e.target.value); setErr('') }} autoComplete="username" autoCapitalize="off" spellCheck={false} style={field} aria-invalid={!!err} />
          <label htmlFor="hx-pass" style={{ ...lab, margin: '18px 0 8px' }}>Password</label>
          <input id="hx-pass" type="password" value={pass} onChange={(e) => { setPass(e.target.value); setErr('') }} autoComplete="current-password" style={field} aria-invalid={!!err} aria-describedby={err ? 'hx-err' : undefined} />
          {err && <div id="hx-err" role="alert" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--c-attn)', marginTop: 12, lineHeight: 1.45 }}><Warning size={16} style={{ flex: 'none', marginTop: 1 }} aria-hidden /><span>{err}</span></div>}
          <div className="muted" style={{ fontSize: 13, marginTop: 14, lineHeight: 1.5 }}>This browser keeps its own sign-in. The Home’s owner can end it at any time.</div>
          <Key type="submit" variant="primary" disabled={busy} style={{ height: 48, marginTop: 28, fontSize: 15 }}>{busy ? 'Signing in…' : 'Sign in'}</Key>
        </form>
      </div>
    </div>)
}

/** Web has one member per browser session: switching is signing out and in as someone else. */
export function ProductionMembers() {
  const { source, session } = useCinema()
  const me = source.members().find((m) => m.me)
  return (
    <div data-screen-label="Member" style={page}>
      <div style={{ margin: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <h1 style={{ font: '300 clamp(36px,5vw,56px)/1 var(--font)', letterSpacing: '-.03em', margin: 0, textAlign: 'center' }}>{me ? `Signed in as ${me.name}` : 'Signed in'}</h1>
        <div className="muted" style={{ fontSize: 15, marginTop: 12, textAlign: 'center' }}>Your place, Watchlist and history stay yours. To watch as someone else, sign out and sign in as them.</div>
        <Key variant="primary" style={{ marginTop: 32, height: 48 }} onClick={() => void session?.signOut()}>Sign out</Key>
      </div>
    </div>)
}
