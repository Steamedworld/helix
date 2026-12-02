import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Mark, Wordmark } from '../components/Mark'
import { Key } from '../components/Key'
import { useSource } from '../CinemaContext'
import { useServices } from '../services'
import { tint } from '../CinemaContext'
import { Warning, CaretRight } from '@phosphor-icons/react'

const page: React.CSSProperties = { position: 'absolute', inset: 0, zIndex: 80, background: 'var(--c-bg)', display: 'flex', padding: 32, overflow: 'auto', animation: 'cosIn .3s both' }
const field: React.CSSProperties = { height: 48, border: '1px solid var(--c-line)', borderRadius: 2, background: 'var(--c-fill)', color: 'var(--c-text)', padding: '0 14px', font: '500 15px var(--font)', outline: 'none' }
const lab: React.CSSProperties = { font: '600 13px var(--font)', color: 'var(--c-muted)' }

export function Launch() {
  const nav = useNavigate()
  const svc = useServices()
  useEffect(() => svc.after('launch', () => nav('/signin', { replace: true })), [nav, svc])
  return (
    <div data-screen-label="Launch" onClick={() => nav('/signin')} style={{ ...page, zIndex: 80, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 30 }} aria-label="Helix">
      <Mark scale={2} animate />
      <div style={{ animation: 'cosIn .6s .4s both' }}><Wordmark /></div>
    </div>)
}

export function ConnectHome() {
  const nav = useNavigate()
  const [addr, setAddr] = useState('')
  const [err, setErr] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const a = addr.trim()
    if (!a) return setErr('Enter the address your Home’s owner gave you.')
    if (!/^https:\/\//i.test(a)) return setErr('Helix won’t send a password over an unprotected connection. Start the address with https://')
    if (!/alder-row/.test(a)) return setErr('Nothing answered at that address. Check it, and that the Home is switched on.')
    nav('/signin')
  }
  return (
    <div data-screen-label="Connect to Home" style={page}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 400, margin: 'auto', display: 'flex', flexDirection: 'column' }} noValidate>
        <Mark />
        <h1 className="t-title" style={{ font: '300 44px/1 var(--font)', letterSpacing: '-.03em', margin: '32px 0 0' }}>Find your Home</h1>
        <div className="muted" style={{ fontSize: 15, marginTop: 12, lineHeight: 1.5 }}>Helix plays from a Home you or someone you know runs. Enter the address its owner gave you.</div>
        <label htmlFor="hx-addr" style={{ ...lab, margin: '32px 0 8px' }}>Home address</label>
        <input id="hx-addr" value={addr} onChange={(e) => { setAddr(e.target.value); setErr('') }} placeholder="https://home.example" aria-invalid={!!err} aria-describedby={err ? 'hx-err' : undefined}
          style={{ ...field, borderColor: err ? 'var(--c-attn)' : 'var(--c-line)', font: '400 14px var(--mono)' }} autoCapitalize="off" spellCheck={false} />
        {err && <div id="hx-err" role="alert" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--c-attn)', marginTop: 10, lineHeight: 1.45 }}><Warning size={16} style={{ flex: 'none', marginTop: 1 }} aria-hidden /><span>{err}</span></div>}
        <Key type="submit" variant="primary" style={{ height: 48, marginTop: 24, fontSize: 15 }}>Connect</Key>
        <div style={{ ...lab, margin: '32px 0 8px' }}>Used on this browser</div>
        <button type="button" onClick={() => nav('/signin')} className="panel" style={{ display: 'flex', alignItems: 'center', gap: 12, height: 60, padding: '0 14px', textAlign: 'left' }}>
          <span className="dot" style={{ width: 8, height: 8, background: 'var(--c-ok)' }} />
          <span style={{ flex: 1 }}><span style={{ display: 'block', font: '600 15px var(--font)' }}>Alder Row</span><span style={{ display: 'block', font: '400 12px var(--mono)', color: 'var(--c-muted)', marginTop: 2 }}>alder-row.local</span></span>
          <CaretRight size={16} color="var(--c-muted)" aria-hidden />
        </button>
        <DemoNote />
      </form>
    </div>)
}

function DemoNote() {
  return <p className="dim" style={{ fontSize: 12, lineHeight: 1.5, marginTop: 28 }}>Design evaluation build. Connecting, signing in and member selection are simulated; nothing leaves this browser and no credentials are checked.</p>
}

export function SignIn() {
  const nav = useNavigate()
  return (
    <div data-screen-label="Sign in" style={page}>
      <form onSubmit={(e) => { e.preventDefault(); nav('/members') }} style={{ width: '100%', maxWidth: 380, margin: 'auto', display: 'flex', flexDirection: 'column' }}>
        <Mark />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 13px var(--font)', color: 'var(--c-muted)', marginTop: 32 }}><span className="dot" style={{ background: 'var(--c-ok)' }} />Alder Row · reachable on your network</div>
        <h1 style={{ font: '300 44px/1 var(--font)', letterSpacing: '-.03em', margin: '12px 0 0' }}>Sign in</h1>
        <label htmlFor="hx-name" style={{ ...lab, margin: '32px 0 8px' }}>Name</label>
        <input id="hx-name" defaultValue="ines" autoComplete="username" style={field} />
        <label htmlFor="hx-pass" style={{ ...lab, margin: '18px 0 8px' }}>Password</label>
        <input id="hx-pass" type="password" defaultValue="demo-only" autoComplete="off" style={field} />
        <div className="muted" style={{ fontSize: 13, marginTop: 14, lineHeight: 1.5 }}>This browser keeps its own sign-in. The Home’s owner can end it from Helix Control at any time.</div>
        <Key type="submit" variant="primary" style={{ height: 48, marginTop: 28, fontSize: 15 }}>Sign in</Key>
        <Key type="button" variant="text" style={{ marginTop: 4 }} onClick={() => nav('/connect')}>Use a different Home</Key>
        <DemoNote />
      </form>
    </div>)
}

export function Members() {
  const nav = useNavigate()
  const s = useSource()
  const hues = [59, 206, 255]
  return (
    <div data-screen-label="Member selection" style={page}>
      <div style={{ margin: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <h1 style={{ font: '300 clamp(36px,5vw,56px)/1 var(--font)', letterSpacing: '-.03em', margin: 0, textAlign: 'center' }}>Who’s watching?</h1>
        <div className="muted" style={{ fontSize: 15, marginTop: 12, textAlign: 'center' }}>Your place, Watchlist and downloads stay yours.</div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', justifyContent: 'center', marginTop: 44 }}>
          {s.members().map((m, i) => (
            <button key={m.id} onClick={() => nav('/')} style={{ width: 168, padding: 0, border: 0, background: 'none', textAlign: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 168, borderRadius: 3, background: tint(hues[i % 3], .3), font: '300 72px var(--font)' }}>{m.name[0]}</span>
              <span style={{ display: 'block', font: '600 17px var(--font)', marginTop: 14 }}>{m.name}</span>
              <span className="muted" style={{ display: 'block', fontSize: 13, marginTop: 2 }}>{m.role}</span>
            </button>))}
        </div>
        <Key variant="text" style={{ marginTop: 36 }} onClick={() => nav('/signin')}>Sign out</Key>
      </div>
    </div>)
}
