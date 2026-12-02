import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Info, TelevisionSimple, DeviceMobile, DeviceTablet, Desktop, Broadcast, ShareNetwork, Pause, Play } from '@phosphor-icons/react'
import { tint, useCinema, useSource, useStage } from '../CinemaContext'
import { useServices } from '../services'
import { Key } from '../components/Key'
import { Thread } from '../components/Thread'
import { Dialog } from '../components/Overlay'
import { EmptyState } from '../components/States'
import type { Lease } from '../data/types'

const page: React.CSSProperties = { position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.92)', overflow: 'auto', padding: '22px 28px 60px', animation: 'cosIn .3s both' }
const H = ({ children, line, tag }: { children: string; line?: string; tag?: string }) => (
  <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}><h1 style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>{children}</h1>
    {line && <span className="t-label">{line}</span>}{tag && <span className="t-label" style={{ border: '1px solid var(--c-line)', borderRadius: 2, padding: '1px 5px', fontSize: 10, color: 'var(--c-attn)' }}>{tag}</span>}</div>)
const Label = ({ children, mt = 0 }: { children: string; mt?: number }) => <div className="t-label" style={{ fontSize: 10, paddingBottom: 8, borderBottom: '1px solid var(--c-line)', marginTop: mt }}>{children}</div>
const icons: Record<string, typeof Desktop> = { 'ph-desktop': Desktop, 'ph-device-mobile': DeviceMobile, 'ph-device-tablet': DeviceTablet, 'ph-television-simple': TelevisionSimple }
const SL: Record<Lease['state'], [string, string]> = { done: ['ON DEVICE', 'var(--c-ok)'], active: ['DOWNLOADING', 'var(--c-accent)'], paused: ['PAUSED', 'var(--c-muted)'], failed: ['FAILED', 'var(--c-attn)'], queued: ['QUEUED', 'var(--c-muted)'] }

export function Offline() {
  const s = useSource(); const { toast } = useCinema(); useStage(undefined)
  const [released, setReleased] = useState<Set<string>>(new Set())
  const [conflict, setConflict] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState<Lease | null>(null)
  const devices = s.devices(); const leases = s.leases().filter((l) => !released.has(l.deviceId + l.titleId))
  const groups = devices.map((d) => ({ d, rows: leases.filter((l) => l.deviceId === d.id) })).filter((g) => g.rows.length)
  return (
    <div data-screen-label="Offline" style={page}>
      <H line={`${leases.length} ITEMS ON ${groups.length} DEVICES`}>Downloads</H>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 18 }}>
        <div style={{ flex: '1 1 560px', minWidth: 0 }}>
          <div className="panel" style={{ padding: '12px 14px', fontSize: 14, lineHeight: 1.5, display: 'flex', gap: 12, alignItems: 'flex-start' }}><Info size={18} color="var(--c-accent)" style={{ marginTop: 2, flex: 'none' }} aria-hidden />
            <span>Downloads are kept on phones and tablets. A browser can’t hold one, so this page shows what your devices are holding and lets you release it. <span className="t-label" style={{ border: '1px solid var(--c-line)', borderRadius: 2, padding: '1px 5px', fontSize: 10, color: 'var(--c-attn)' }}>Presentation concept · needs a per-member lease list</span></span></div>
          {!groups.length && <div style={{ padding: '48px 0', maxWidth: 440 }}><div style={{ font: '300 28px var(--font)', letterSpacing: '-.03em' }}>Nothing downloaded yet</div><div className="muted" style={{ fontSize: 14, marginTop: 8, lineHeight: 1.5 }}>Open a title on your phone or tablet and choose Download. It will appear here once the Home has authorised it.</div></div>}
          {groups.map(({ d, rows }) => { const Ic = icons[d.icon] ?? Desktop; return (
            <div key={d.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '26px 0 4px', paddingBottom: 8, borderBottom: '1px solid var(--c-line)' }}><Ic size={17} color="var(--c-muted)" aria-hidden /><span style={{ font: '600 15px var(--font)' }}>{d.name}</span><span className="muted" style={{ flex: 1, font: '500 11px var(--font)' }}>{d.kind} · last seen {d.lastSeen}</span></div>
              {rows.map((r) => { const t = s.title(r.titleId)!; const [sl, sc] = SL[r.state]; const key = r.deviceId + r.titleId; const res = conflict[key]
                const state = r.thread === 'conflict' && !res ? 'two-places' : r.thread === 'pending' ? 'waiting' : r.thread === 'offline' ? 'on-device' : 'saved'
                return (
                  <div key={key} style={{ display: 'grid', gridTemplateColumns: '88px minmax(0,1fr) auto', gap: 14, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,.05)' }}>
                    <div style={{ aspectRatio: '16/9', background: `${tint(t.hue)} url('${t.art.thumb}') center/cover`, borderRadius: 2 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}><span style={{ font: '600 14px var(--font)' }}>{t.title}</span><span className="muted" style={{ fontSize: 13 }}>{r.episodeLabel}</span><span className="t-label" style={{ fontSize: 10, color: sc }}>{sl}</span></div>
                      {r.downloadPct != null && <div style={{ height: 4, background: 'rgba(255,255,255,.1)', marginTop: 8, maxWidth: 360 }} role="progressbar" aria-valuenow={r.downloadPct} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress"><div style={{ height: '100%', width: `${r.downloadPct}%`, background: r.state === 'paused' ? 'var(--c-muted)' : 'var(--c-accent)' }} /></div>}
                      {r.state !== 'failed' && r.pct > 0 && <div style={{ maxWidth: 360, marginTop: 10 }}><Thread fraction={res ? (res === 'device' ? (r.pct2 ?? r.pct) / 100 : r.pct / 100) : r.pct / 100} state={res ? 'saved' : state} secondFraction={r.pct2 ? r.pct2 / 100 : undefined} label=" " /></div>}
                      <div className="muted" style={{ fontSize: 12, marginTop: 7 }}>{res ? `Resolved · using ${res === 'home' ? 'the Home’s' : 'the tablet’s'} place` : r.note}</div>
                      {r.thread === 'conflict' && !res && <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        <Key style={{ minHeight: 34, height: 34, fontSize: 13 }} onClick={() => { setConflict({ ...conflict, [key]: 'home' }); toast('Kept the Home’s place · simulated') }}>Keep the Home’s · 12:40</Key>
                        <Key style={{ minHeight: 34, height: 34, fontSize: 13 }} onClick={() => { setConflict({ ...conflict, [key]: 'device' }); toast('Used the tablet’s place · simulated') }}>Use the tablet’s · 31:05</Key></div>}
                    </div>
                    <div style={{ textAlign: 'right' }}><div className="muted" style={{ font: '500 12px var(--font)' }}>{r.size}</div><div style={{ font: '500 11px var(--font)', color: r.expiring ? 'var(--c-attn)' : 'var(--c-muted)', marginTop: 3 }}>{r.expires === '—' ? '' : `RENEWS WITHIN ${r.expires.toUpperCase()}`}</div>
                      <Key variant="text" style={{ minHeight: 44, height: 44, marginTop: 4, padding: '0 10px', border: '1px solid var(--c-line)', fontSize: 12 }} onClick={() => setConfirm(r)}>{r.state === 'done' ? 'Release' : r.state === 'failed' ? 'Dismiss' : 'Release'}</Key></div>
                  </div>) })}
            </div>) })}
        </div>
        <div style={{ flex: '0 1 320px', minWidth: 260, display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div><Label>THE THREAD · PROGRESS STATES</Label>
            {([['saved', 0.62, 'Saved', 'On the Home'], ['on-device', .62, 'On device', 'Watched from a download'], ['waiting', .62, 'Waiting to sync', 'Not yet sent to the Home'], ['two-places', .4, 'Two places', 'You choose which to keep'], ['watched', 1, 'Watched', '']] as const).map(([st, f, name, desc]) => <div key={st} style={{ padding: '12px 0 10px', borderBottom: '1px solid rgba(255,255,255,.05)' }}><Thread fraction={f} state={st} secondFraction={st === 'two-places' ? .7 : undefined} label=" " /><div style={{ marginTop: 8, fontSize: 13 }}><b style={{ fontWeight: 600 }}>{name}</b> <span className="muted">{desc}</span></div></div>)}</div>
          <div><Label>QUALITY</Label>
            {[['Original', 'AVAILABLE', 'var(--c-ok)'], ['High · up to 1080p', 'PREPARED ON YOUR HOME', ''], ['Balanced · 720p, Storage saver · 480p', 'PREPARED ON YOUR HOME', '']].map(([a, b, c]) => <div key={a} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 13 }}><span style={{ fontWeight: 600 }}>{a}</span><span style={{ font: '500 11px var(--font)', color: c || 'var(--c-muted)', textAlign: 'right' }}>{b}</span></div>)}</div>
          <div><Label>WHAT A DOWNLOAD IS</Label><div className="muted" style={{ fontSize: 13, lineHeight: 1.55, paddingTop: 10 }}>Each download is a 14-day permission for one device to keep one file, renewed whenever that device reaches your Home. Releasing it stops renewals; a device that is offline keeps the file until the permission runs out. Titles from Trusted Homes can’t be downloaded. Downloads are encrypted on the device and private to the member; that is protection at rest, not copy protection. Checked on one Fire tablet so far; phones are not yet verified.</div></div>
        </div>
      </div>
      {confirm && <Dialog kicker="RELEASE DOWNLOAD" title={`Release ${s.title(confirm.titleId)!.title}?`} onClose={() => setConfirm(null)}
        actions={<><Key onClick={() => setConfirm(null)}>Keep it</Key><Key variant="primary" onClick={() => { setReleased(new Set([...released, confirm.deviceId + confirm.titleId])); setConfirm(null); toast('Released · simulated. A device that is offline keeps the file until its permission ends.') }}>Release</Key></>}>
        The device stops renewing its permission. If it is offline it keeps the file until the permission runs out; Helix can’t erase it remotely.</Dialog>}
    </div>)
}

export function ConnectDevices() {
  const s = useSource(); const nav = useNavigate(); useStage(undefined)
  const [stage, setStage] = useState<'idle' | 'pending' | 'active' | 'lost'>('idle')
  const [target, setTarget] = useState(''); const [pos, setPos] = useState(1752); const [playing, setPlaying] = useState(true)
  const svc = useServices(); const cancelGo = useRef<() => void>(() => {})
  useEffect(() => { if (stage !== 'active' || !playing) return; return svc.every('connectClock', () => setPos((p) => p + 1)) }, [stage, playing, svc])
  const tvs = s.devices().filter((d) => d.kind === 'Android TV')
  const go = (d: string) => { setTarget(d); setStage('pending'); cancelGo.current(); cancelGo.current = svc.after('connectHandshake', () => setStage('active')) }
  const name = tvs.find((d) => d.id === target)?.name
  const fmt = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`
  const copy = { idle: ['READY', 'Nothing is being sent', 'Choose a receiver to move what you’re watching to it. Your place goes with it.'], pending: ['WAITING FOR THE TELEVISION', `Asking ${name}…`, 'The television shows a confirmation on screen. Nothing starts until someone accepts it there.'], active: ['PLAYING ON ' + (name ?? '').toUpperCase(), `Controlling ${name}`, 'The television plays with its own sign-in. This browser only sends controls.'], lost: ['CONNECTION LOST', 'Lost contact with the television', 'It may keep playing. Your place is kept.'] }[stage]
  return (
    <div data-screen-label="Helix Connect" style={page}>
      <H line="MOVE PLAYBACK BETWEEN YOUR OWN DEVICES" tag="Phone → TV exists in software · browser as controller is proposed · no device testing yet">Helix Connect</H>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 20 }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <Label>YOUR RECEIVERS</Label>
          {tvs.map((d) => { const ok = d.receiver === 'ready'; const st = ok ? 'Ready to receive' : d.receiver === 'off' ? 'Receiving is switched off on the television' : 'Not reachable'
            return <div key={d.id} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,.05)' }}><TelevisionSimple size={22} color="var(--c-muted)" aria-hidden />
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 15px var(--font)' }}>{d.name}</div><div className="muted" style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}><span className="dot" style={{ background: ok ? 'var(--c-ok)' : 'var(--c-attn)' }} />{st}</div></div>
              <Key disabled={!ok || stage === 'pending' || stage === 'active'} variant={ok ? 'primary' : 'default'} onClick={() => go(d.id)}>{ok ? 'Play here' : 'Unavailable'}</Key></div> })}
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.5, marginTop: 12 }}>Only televisions signed in as you appear here. A television must switch on “Play from my other devices” itself; nothing can turn that on remotely.</div>
          <Label mt={28}>OTHER KINDS OF RECEIVER</Label>
          {[[Broadcast, 'Google Cast', 'Optional. Not built and not qualified; Helix will never require it.', 'NOT AVAILABLE'], [ShareNetwork, 'DLNA', 'Deferred. No date.', 'DEFERRED']].map(([I, n, d, tag]) => { const Ic = I as typeof Broadcast; return <div key={n as string} className="muted" style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,.05)' }}><Ic size={22} aria-hidden /><div style={{ flex: 1 }}><div style={{ font: '600 15px var(--font)' }}>{n as string}</div><div style={{ fontSize: 13, marginTop: 2 }}>{d as string}</div></div><span className="t-label" style={{ fontSize: 10 }}>{tag as string}</span></div> })}
        </div>
        <div className="panel" style={{ flex: '1 1 380px', minWidth: 0, padding: 20, borderColor: stage === 'lost' ? 'var(--c-attn-line)' : undefined }}>
          <div className="t-label" style={{ fontSize: 10, color: stage === 'lost' ? 'var(--c-attn)' : stage === 'active' ? 'var(--c-accent)' : undefined }} role="status">{copy[0]} · SIMULATED</div>
          <div style={{ font: '300 28px/1.1 var(--font)', letterSpacing: '-.03em', marginTop: 10 }}>{copy[1]}</div>
          <div className="muted" style={{ fontSize: 14, marginTop: 8, lineHeight: 1.5 }}>{copy[2]}</div>
          {(stage === 'active' || stage === 'lost') && <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 18, font: '500 12px var(--mono)' }}><span>{fmt(pos)}</span><div style={{ flex: 1 }}><Thread fraction={pos / 7680} label=" " /></div><span className="muted">−{fmt(7680 - pos)}</span></div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
            {stage === 'active' && <><Key aria-label="Back 10 seconds" style={{ font: '500 13px var(--mono)' }} onClick={() => setPos(pos - 10)}>−10</Key><Key variant="primary" style={{ width: 64 }} aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>{playing ? <Pause weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}</Key><Key aria-label="Forward 10 seconds" style={{ font: '500 13px var(--mono)' }} onClick={() => setPos(pos + 10)}>+10</Key></>}
            {(stage === 'pending' || stage === 'active' || stage === 'lost') && <Key onClick={() => { setStage('idle'); cancelGo.current() }}>{stage === 'pending' ? 'Cancel' : 'Return to this device'}</Key>}
            {stage === 'active' && <Key variant="text" style={{ border: '1px dashed var(--c-line)', font: '500 11px var(--font)' }} onClick={() => setStage('lost')}>DEMO · LOSE CONNECTION</Key>}
            {stage === 'lost' && <Key onClick={() => setStage('active')}>Keep waiting</Key>}
          </div>
        </div>
      </div>
    </div>)
}

export function TrustedHomes() {
  const s = useSource(); const nav = useNavigate(); useStage(undefined)
  const homes = s.homes().filter((h) => h.id !== 'home'); const [sel, setSel] = useState(homes[0]?.id)
  const h = homes.find((x) => x.id === sel) ?? homes[0]
  const legacy = h.status === 'legacy'; const none = h.permission === 'none'
  const kick = legacy ? 'OLDER CONNECTION · NEEDS MIGRATION' : none ? 'CONNECTED · NOT YET AUTHORISED' : 'CONNECTED AND SHARING'
  const body = legacy ? 'This Home was paired the old way, with one token that opens everything. It can’t be limited to particular libraries. The owner can move it to an invitation in Helix Control, then retire the old token.'
    : none ? 'The two Homes trust each other, and that is all. Until its owner shares a library, this Home can’t see a single title there, and it can’t see yours.'
    : `Connected since ${h.since}. Its owner decides what this Home may see and play, and can change that at any time.`
  const line = (x: typeof h) => ({
    s1: !x.reachable ? 'Connected · not responding' : x.status === 'legacy' ? 'Connected · older Home-wide token' : 'Connected',
    d1: !x.reachable || x.status === 'legacy' ? 'var(--c-attn)' : 'var(--c-ok)',
    s2: x.permission === 'play' ? 'Sharing with you · browse and play' : x.permission === 'view' ? 'Sharing with you · browse only' : x.permission === 'legacy' ? 'Sees everything · can’t be limited' : 'Nothing shared yet',
  })
  const facts: Array<[string, string]> = [
    ['Playback', h.permission === 'play' ? 'Allowed for shared libraries' : h.permission === 'legacy' ? 'Allowed' : 'Not allowed'],
    ['Downloads', 'Never from another Home'],
    ['Progress exchange', h.sync === 'Off' ? 'Off' : 'On, both Homes agreed'],
    ['Who you appear as', h.identity === 'Per member' ? 'An anonymous code per member' : h.identity === 'Home aggregate' ? 'One anonymous code for the whole Home' : '—'],
    ['Credential', legacy ? 'Home-wide token · can’t be renewed per Home' : 'Active · renewed 12 Nov'],
  ]
  return (
    <div data-screen-label="Trusted Homes" style={page}>
      <H line="4 CONNECTED · 2 SHARING WITH YOU">Trusted Homes</H>
      <div className="muted" style={{ fontSize: 14, marginTop: 8, maxWidth: 640, lineHeight: 1.5 }}>Connecting to a Home and being shown its libraries are two separate decisions. A connected Home sees nothing until its owner chooses what to share.</div>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 20 }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <Label>CONNECTED HOMES</Label>
          {homes.map((x) => { const l = line(x); return (
            <button key={x.id} onClick={() => setSel(x.id)} aria-pressed={sel === x.id} style={{ display: 'block', width: '100%', padding: '13px 12px', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', borderLeft: `2px solid ${sel === x.id ? 'var(--c-accent)' : 'transparent'}`, background: sel === x.id ? 'rgba(255,255,255,.06)' : 'none', textAlign: 'left' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}><span style={{ font: '600 16px var(--font)' }}>{x.name}</span><span className="t-label" style={{ flex: 1, fontSize: 11 }}>SINCE {x.since?.toUpperCase()}</span></div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8, fontSize: 13 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: l.d1 }} />{l.s1}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: x.permission === 'none' ? 'var(--c-muted)' : 'var(--c-text)' }}><span className="dot" style={{ background: x.permission === 'none' ? 'transparent' : 'var(--c-remote)', border: x.permission === 'none' ? '1px solid var(--c-dim)' : 'none' }} />{l.s2}</span></div></button>) })}
          <Label mt={28}>INVITATIONS</Label>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 14 }}><span style={{ flex: 1 }}>Studio Loft accepted your invitation yesterday. Nothing is shared with it yet.</span><span className="t-label" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>SHARE IN HELIX CONTROL</span></div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.5, marginTop: 12 }}>Inviting a Home, choosing what it may see, renewing its credential and ending a connection are owner tasks and live in Helix Control.</div>
          <Label mt={28}>ACTIVITY</Label>
          {s.activity().map((a, i) => <div key={i} style={{ display: 'flex', gap: 14, alignItems: 'baseline', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 13 }}><span className="muted" style={{ flex: 'none', width: 74, font: '500 11px var(--font)' }}>{a.when}</span><span style={{ flex: 'none', width: 120, fontWeight: 600 }}>{a.home}</span><span className="muted" style={{ flex: 1 }}>{a.text}</span></div>)}
        </div>
        <div className="panel" style={{ flex: '1 1 380px', minWidth: 0, padding: 20 }}>
          <div className="t-label" style={{ fontSize: 10 }}>{kick}</div>
          <div style={{ font: '300 28px/1.1 var(--font)', letterSpacing: '-.03em', marginTop: 10 }}>{h.name}</div>
          <div style={{ fontSize: 14, color: legacy ? 'var(--c-attn)' : 'var(--c-muted)', marginTop: 8, lineHeight: 1.5 }}>{body}</div>
          <div style={{ marginTop: 22 }}><Label>SHARED WITH YOU</Label></div>
          {!h.libraries.length && <div className="muted" style={{ padding: '10px 0', fontSize: 13 }}>Nothing yet. Its owner hasn’t shared a library with this Home.</div>}
          {h.libraries.map((l) => <div key={l.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 14 }}><span style={{ fontWeight: 600 }}>{l.name}</span><span className="t-label" style={{ fontSize: 11, color: l.access === 'Not shared' ? 'var(--c-dim)' : l.access.startsWith('Unscoped') ? 'var(--c-attn)' : 'var(--c-remote)' }}>{l.access.toUpperCase()}</span></div>)}
          <div style={{ marginTop: 22 }}><Label>THIS CONNECTION</Label></div>
          {facts.map(([k, v]) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 14 }}><span className="muted">{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>)}
          <div style={{ marginTop: 18 }}><Key disabled={!h.libraries.length} onClick={() => nav('/library?src=remote')}>Browse its titles</Key></div>
        </div>
      </div>
    </div>)
}

type SetSec = 'member' | 'household' | 'devices' | 'appearance' | 'about'
type Row = { k: string; d?: string; ic?: typeof Desktop; kind: 'tog' | 'val' | 'txt'; v?: string; on?: boolean; set?: (b: boolean) => void; msg?: string; color?: string }
export function Settings() {
  const { atmosphere, setAtmosphere, reduceMotion, setReduceMotion, toast } = useCinema(); useStage(undefined)
  const s = useSource()
  const [sec, setSec] = useState<SetSec>('member')
  const [autoplay, setAutoplay] = useState(true); const [subs, setSubs] = useState(false)
  const nav: Array<[SetSec, string]> = [['member', 'You'], ['household', 'Household'], ['devices', 'Devices'], ['appearance', 'Appearance'], ['about', 'About']]
  const Tog = ({ on, set, label }: { on: boolean; set: (b: boolean) => void; label: string }) => <button role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)} style={{ width: 52, height: 28, border: `1px solid ${on ? 'var(--c-accent)' : 'var(--c-line)'}`, borderRadius: 2, background: on ? 'rgba(217,209,193,.16)' : 'transparent', position: 'relative', padding: 0 }}><span style={{ position: 'absolute', top: 3, left: on ? 27 : 3, width: 20, height: 20, background: on ? 'var(--c-accent)' : 'var(--c-dim)', transition: 'left .15s' }} /></button>
  const SEC: Record<SetSec, [string, string, Row[]]> = {
    member: ['Ines', 'Preferences that follow you to every device.', [
      { k: 'Audio language', d: 'Chosen when a title has more than one track.', kind: 'val', v: 'Original' }, { k: 'Subtitles', kind: 'val', v: 'Off unless foreign' },
      { k: 'Play the next episode automatically', d: 'Pauses after three in a row.', kind: 'tog', on: autoplay, set: setAutoplay }, { k: 'Always show subtitles', kind: 'tog', on: subs, set: setSubs },
      { k: 'History', d: 'Remove everything you have watched from this Home.', kind: 'val', v: 'Clear…', msg: 'Clearing history asks for confirmation first.' }]],
    household: ['Household', 'Who can sign in to Alder Row. Adding members and changing what they can see is done in Helix Control.', s.members().map((m) => ({ k: m.name + (m.me ? ' · you' : ''), d: m.role, kind: 'txt' as const, v: m.me ? 'SIGNED IN' : '' }))],
    devices: ['Devices', 'Everything signed in as you. Removing one signs it out and stops its downloads from renewing.', s.devices().map((d) => d.here
      ? { k: d.name, d: `${d.kind} · this device`, kind: 'txt' as const, v: 'ACTIVE NOW', color: 'var(--c-ok)', ic: icons[d.icon] }
      : { k: d.name, d: `${d.kind} · last reached ${d.lastSeen.toLowerCase()}${d.receiver ? ` · receiving ${d.receiver === 'off' ? 'off' : 'on'}` : ''}`, kind: 'val' as const, v: 'Sign out', msg: 'Signing out a device asks for confirmation first.', ic: icons[d.icon] })],
    appearance: ['Appearance', '', [
      { k: 'Atmosphere', d: 'Lets the selected title tint the room slightly. Navigation, text and controls never change colour.', kind: 'tog', on: atmosphere, set: setAtmosphere },
      { k: 'Reduced motion', d: 'Follows your system setting. When on, nothing fades or slides.', kind: 'tog', on: reduceMotion, set: setReduceMotion }]],
    about: ['About this Home', '', [
      { k: 'Home', kind: 'txt', v: 'ALDER ROW' }, { k: 'Connection', kind: 'txt', v: s.homeState() === 'unreachable' ? 'UNREACHABLE' : 'REACHABLE', color: s.homeState() === 'unreachable' ? 'var(--c-attn)' : 'var(--c-ok)', d: s.homeState() === 'unreachable' ? 'Last reached 19:52' : 'Reachable on your network' },
      { k: 'Trusted Homes', kind: 'txt', v: '4 CONNECTED' }, { k: 'Helix Control', d: 'Libraries, sharing, sessions and diagnostics for the owner.', kind: 'val', v: 'Open', msg: 'control' },
      { k: 'Build', d: 'Cinema OS design evaluation · demonstration data, simulated interactions', kind: 'txt', v: 'DEMO' }]],
  }
  const go = useNavigate()
  const [title, intro, rows] = SEC[sec]
  return (
    <div data-screen-label="Settings" style={{ position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.94)', display: 'flex', animation: 'cosIn .3s both' }}>
      <nav aria-label="Settings sections" style={{ flex: 'none', width: 212, borderRight: '1px solid var(--c-line)', padding: '22px 12px' }}>
        <h1 style={{ font: '300 26px var(--font)', letterSpacing: '-.03em', padding: '0 10px 16px', margin: 0 }}>Settings</h1>
        {nav.map(([k, l]) => <button key={k} onClick={() => setSec(k)} aria-current={sec === k ? 'page' : undefined} style={{ display: 'block', width: '100%', height: 44, padding: '0 10px', border: 0, borderLeft: `2px solid ${sec === k ? 'var(--c-accent)' : 'transparent'}`, background: sec === k ? 'rgba(255,255,255,.06)' : 'none', color: sec === k ? 'var(--c-text)' : 'var(--c-muted)', font: '600 14px var(--font)', textAlign: 'left' }}>{l}</button>)}
      </nav>
      <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '24px 32px 60px' }}><div style={{ maxWidth: 680 }}>
        <h2 style={{ font: '500 22px var(--font)', letterSpacing: '-.01em', margin: 0 }}>{title}</h2>{intro && <div className="muted" style={{ fontSize: 14, marginTop: 6, lineHeight: 1.5 }}>{intro}</div>}
        <div style={{ marginTop: 18, borderTop: '1px solid var(--c-line)' }}>{rows.map((r) => (
          <div key={r.k} style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '13px 0', borderBottom: '1px solid rgba(255,255,255,.06)' }}>
            {r.ic && <r.ic size={20} color="var(--c-muted)" aria-hidden />}
            <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 14px var(--font)' }}>{r.k}</div>{r.d && <div className="muted" style={{ fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>{r.d}</div>}</div>
            {r.kind === 'tog' && <Tog on={!!r.on} set={r.set!} label={r.k} />}
            {r.kind === 'val' && <Key style={{ minHeight: 36, height: 36, fontSize: 13 }} onClick={() => (r.msg === 'control' ? go('/control') : toast(r.msg ?? 'Simulated · not wired in the design build.'))}>{r.v}</Key>}
            {r.kind === 'txt' && <span className="t-label" style={{ color: r.color ?? 'var(--c-muted)' }}>{r.v}</span>}
          </div>))}</div>
      </div></div>
    </div>)
}
