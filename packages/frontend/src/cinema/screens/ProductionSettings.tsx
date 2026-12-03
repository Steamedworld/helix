import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Desktop, DeviceMobile, DeviceTablet, TelevisionSimple } from '@phosphor-icons/react'
import { useCinema, useSource, useStage } from '../CinemaContext'
import { Key } from '../components/Key'
import { Dialog } from '../components/Overlay'
import { listDeviceSessions, revokeDeviceSession, lookupPairing, decidePairing, type DeviceSession } from '../../api/devices'

type Sec = 'member' | 'devices' | 'appearance' | 'about'
const SECTIONS: Array<[Sec, string]> = [['member', 'You'], ['devices', 'Devices'], ['appearance', 'Appearance'], ['about', 'About']]
const iconFor = (p: string) => (/tv/i.test(p) ? TelevisionSimple : /tablet/i.test(p) ? DeviceTablet : /android|phone|mobile|ios/i.test(p) ? DeviceMobile : Desktop)
const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }

const Tog = ({ on, set, label }: { on: boolean; set: (b: boolean) => void; label: string }) => (
  <button role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)} style={{ width: 52, height: 28, border: `1px solid ${on ? 'var(--c-accent)' : 'var(--c-line)'}`, borderRadius: 2, background: on ? 'rgba(217,209,193,.16)' : 'var(--c-fill)', position: 'relative' }}>
    <span style={{ position: 'absolute', top: 3, left: on ? 27 : 3, width: 20, height: 20, background: on ? 'var(--c-accent)' : 'var(--c-muted)', transition: 'left .15s' }} /></button>)
const RowBox = ({ title, desc, right, icon: I }: { title: string; desc?: string; right?: React.ReactNode; icon?: typeof Desktop }) => (
  <div style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '13px 0', borderBottom: '1px solid rgba(255,255,255,.06)' }}>
    {I && <I size={20} color="var(--c-muted)" aria-hidden />}
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 14px var(--font)' }}>{title}</div>{desc && <div className="muted" style={{ fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>{desc}</div>}</div>{right}</div>)

/** Production Settings: every row is a real session, device or preference. */
export function ProductionSettings() {
  const { atmosphere, setAtmosphere, reduceMotion, setReduceMotion, toast, session } = useCinema(); useStage(undefined)
  const s = useSource(); const go = useNavigate()
  const viewer = s.viewer?.()
  const [sec, setSec] = useState<Sec>('member')
  const [devices, setDevices] = useState<DeviceSession[] | null>(null)
  const [err, setErr] = useState('')
  const [confirm, setConfirm] = useState<DeviceSession | null>(null)
  const [code, setCode] = useState(''); const [pair, setPair] = useState<{ deviceName: string; platform: string } | null>(null); const [pairErr, setPairErr] = useState('')
  const refresh = useCallback(async () => { const r = await listDeviceSessions(); if (r.ok) { setDevices(r.data.sessions); setErr('') } else setErr(r.error ?? 'Could not load devices.') }, [])
  useEffect(() => { if (sec === 'devices') void refresh() }, [sec, refresh])
  const revoke = async (d: DeviceSession) => {
    const r = await revokeDeviceSession(d.id); setConfirm(null)
    if (!r.ok) return toast(r.error ?? 'Could not sign that device out.')
    toast(`${d.deviceName} signed out`); void refresh()
  }
  const lookup = async () => { setPairErr(''); const r = await lookupPairing(code.trim().toUpperCase()); if (r.ok) setPair(r.data); else setPairErr(r.error ?? 'That code was not recognised or has expired.') }
  const decide = async (d: 'approve' | 'deny') => { const r = await decidePairing(code.trim().toUpperCase(), d); setPair(null); setCode(''); toast(r.ok ? (d === 'approve' ? 'Television signed in as you' : 'Pairing declined') : (r.error ?? 'Pairing failed.')); if (r.ok) void refresh() }
  const box: React.CSSProperties = { height: 40, border: '1px solid var(--c-line)', borderRadius: 2, background: 'var(--c-fill)', color: 'var(--c-text)', padding: '0 12px', font: '500 14px var(--mono)', letterSpacing: '.18em', textTransform: 'uppercase', width: 170 }
  return (
    <div data-screen-label="Settings" style={{ position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.94)', display: 'flex', animation: 'cosIn .3s both' }}>
      <nav aria-label="Settings sections" style={{ flex: 'none', width: 212, borderRight: '1px solid var(--c-line)', padding: '22px 12px' }}>
        <h1 style={{ font: '300 26px var(--font)', letterSpacing: '-.03em', padding: '0 10px 16px', margin: 0 }}>Settings</h1>
        {SECTIONS.map(([k, l]) => <button key={k} onClick={() => setSec(k)} aria-current={sec === k ? 'page' : undefined} style={{ display: 'block', width: '100%', height: 44, padding: '0 10px', border: 0, borderLeft: `2px solid ${sec === k ? 'var(--c-accent)' : 'transparent'}`, background: sec === k ? 'rgba(255,255,255,.05)' : 'none', color: sec === k ? 'var(--c-text)' : 'var(--c-muted)', font: '600 14px var(--font)', textAlign: 'left' }}>{l}</button>)}
      </nav>
      <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '24px 32px 60px' }}><div style={{ maxWidth: 680 }}>
        {sec === 'member' && <><h2 style={{ font: '500 22px var(--font)', margin: 0 }}>{viewer?.name ?? 'You'}</h2><div className="muted" style={{ fontSize: 14, marginTop: 6 }}>This browser’s sign-in.</div>
          <div style={{ marginTop: 18, borderTop: '1px solid var(--c-line)' }}>
            <RowBox title="Account" desc={viewer?.role === 'admin' ? 'Owner' : 'Member'} right={<span className="t-label" style={{ color: 'var(--c-ok)' }}>SIGNED IN</span>} />
            <RowBox title="Sign out" desc="Ends this browser’s session. Other devices stay signed in." right={<Key style={{ minHeight: 36, height: 36, fontSize: 13 }} onClick={() => void session?.signOut()}>Sign out</Key>} /></div></>}
        {sec === 'devices' && <><h2 style={{ font: '500 22px var(--font)', margin: 0 }}>Devices</h2><div className="muted" style={{ fontSize: 14, marginTop: 6, lineHeight: 1.5 }}>Apps and televisions signed in as you. Signing one out stops it, and its downloads stop renewing.</div>
          <div style={{ marginTop: 18, borderTop: '1px solid var(--c-line)' }}>
            {err && <div role="alert" className="banner" style={{ marginTop: 12 }}>{err}</div>}
            {devices === null && !err && <div className="muted" style={{ padding: '14px 0' }} role="status">Reading devices…</div>}
            {devices?.length === 0 && <div className="muted" style={{ padding: '14px 0', fontSize: 14 }}>No apps or televisions are signed in. This browser uses its own session.</div>}
            {devices?.map((d) => <RowBox key={d.id} icon={iconFor(d.platform)} title={d.deviceName} desc={`${d.platform} · last reached ${ago(d.lastSeenAt)}`} right={d.current ? <span className="t-label" style={{ color: 'var(--c-ok)' }}>THIS DEVICE</span> : <Key style={{ minHeight: 36, height: 36, fontSize: 13 }} onClick={() => setConfirm(d)}>Sign out</Key>} />)}</div>
          <div className="t-label" style={{ fontSize: 10, margin: '28px 0 8px', paddingBottom: 8, borderBottom: '1px solid var(--c-line)' }}>SIGN IN A TELEVISION</div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>Enter the code shown on the television. Only you can approve it, and the television is signed in as you alone.</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input aria-label="Television code" value={code} onChange={(e) => { setCode(e.target.value); setPairErr('') }} style={box} maxLength={12} autoComplete="off" spellCheck={false} />
            <Key disabled={code.trim().length < 4} onClick={() => void lookup()}>Look up</Key></div>
          {pairErr && <div role="alert" style={{ color: 'var(--c-attn)', fontSize: 13, marginTop: 10 }}>{pairErr}</div>}</>}
        {sec === 'appearance' && <><h2 style={{ font: '500 22px var(--font)', margin: 0 }}>Appearance</h2>
          <div style={{ marginTop: 18, borderTop: '1px solid var(--c-line)' }}>
            <RowBox title="Atmosphere" desc="Lets the selected title tint the room slightly. Navigation, text and controls never change colour." right={<Tog on={atmosphere} set={setAtmosphere} label="Atmosphere" />} />
            <RowBox title="Reduced motion" desc="When on, nothing fades or slides." right={<Tog on={reduceMotion} set={setReduceMotion} label="Reduced motion" />} /></div></>}
        {sec === 'about' && <><h2 style={{ font: '500 22px var(--font)', margin: 0 }}>About this Home</h2>
          <div style={{ marginTop: 18, borderTop: '1px solid var(--c-line)' }}>
            <RowBox title="Home" right={<span className="t-label">{window.location.host.toUpperCase()}</span>} />
            <RowBox title="Connection" desc={s.homeState() === 'unreachable' ? s.unavailableReason?.() : undefined} right={<span className="t-label" style={{ color: s.homeState() === 'unreachable' ? 'var(--c-attn)' : 'var(--c-ok)' }}>{s.homeState() === 'unreachable' ? 'UNREACHABLE' : 'REACHABLE'}</span>} />
            {viewer?.role === 'admin' && <RowBox title="Helix Control" desc="Libraries, sharing, sessions and diagnostics for the owner." right={<Key style={{ minHeight: 36, height: 36, fontSize: 13 }} onClick={() => go('/control')}>Open</Key>} />}</div></>}
      </div></div>
      {confirm && <Dialog title={`Sign out ${confirm.deviceName}?`} attention onClose={() => setConfirm(null)} actions={<><Key onClick={() => setConfirm(null)}>Keep it signed in</Key><Key variant="primary" onClick={() => void revoke(confirm)}>Sign out</Key></>}>It will stop at once and its downloads will stop renewing. You can sign it in again later.</Dialog>}
      {pair && <Dialog title={`Sign in ${pair.deviceName}?`} onClose={() => void decide('deny')} actions={<><Key onClick={() => void decide('deny')}>Decline</Key><Key variant="primary" onClick={() => void decide('approve')}>Approve</Key></>}>{`A ${pair.platform} device is asking to sign in as ${viewer?.name ?? 'you'}. Approve only if the code on its screen matches ${code.trim().toUpperCase()}.`}</Dialog>}
    </div>)
}
