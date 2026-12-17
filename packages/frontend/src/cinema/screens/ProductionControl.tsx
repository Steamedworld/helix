import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Mark } from '../components/Mark'
import { Key } from '../components/Key'
import { Dialog } from '../components/Overlay'
import { IntelligencePanel } from './IntelligencePanel'
import { CulturalSection } from './admin/Cultural'
import { AreaSection, AttentionSection, HomesExtra, MaintenanceSection, OverviewHealth, ProtectionSection } from './admin/Sections'
import { getHealthSummary, type HealthSummary } from '../../api/administration'
import { getHealth, type HealthResponse } from '../../api/health'
import { listLibraries, triggerScan, getScanStatus } from '../../api/libraries'
import { listDeviceSessions, revokeDeviceSession, type DeviceSession } from '../../api/devices'
import { getServerPlaybackCapabilities, type ServerPlaybackCapabilities } from '../../api/playbackEngine'
import { getAuditEvents, type AuditEvent } from '../../api/nodes'
import type { Library } from '@helix/shared'

/**
 * Helix Control (Precision) over real administrative APIs. Only figures the Home reports are shown; a section
 * without backend support is listed as unavailable rather than filled with sample data. Admin-only (see AdminOnly);
 * the server enforces the same on every call.
 */
type Sec = 'overview' | 'attention' | 'libraries' | 'storage' | 'devices' | 'playback' | 'homes' | 'protection' | 'maintenance' | 'intelligence' | 'cultural' | 'activity'
const SECS: Array<[Sec, string]> = [['overview', 'Overview'], ['attention', 'Attention'], ['libraries', 'Libraries'], ['storage', 'Storage'], ['playback', 'Playback'], ['devices', 'Devices'], ['homes', 'Trusted Homes'], ['protection', 'Protection'], ['maintenance', 'Maintenance'], ['intelligence', 'Intelligence'], ['cultural', 'Cultural Bridge'], ['activity', 'Activity']]
const MONO = '400 13px var(--mono)'
const cell: React.CSSProperties = { padding: '9px 10px', borderBottom: '1px solid rgba(255,255,255,.06)', font: MONO, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const when = (v: number | string | null) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
const Dot = ({ c }: { c: string }) => <span className="dot" style={{ background: c, marginRight: 8 }} />
const UNAVAILABLE = ['Metadata correction', 'Collections administration', 'Native device administration']

/** True on a narrow window (phone browser): Control then stacks, with its sections as a scrolling strip instead of a fixed side column. */
function useNarrow(): boolean {
  const q = '(max-width: 720px)'
  const [n, setN] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(q).matches)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(q); const on = () => setN(m.matches)
    on(); m.addEventListener?.('change', on); return () => m.removeEventListener?.('change', on)
  }, [])
  return n
}

export function ProductionControl() {
  const narrow = useNarrow()
  const go = useNavigate()
  // A deep link such as /control/cultural ("This link is wrong" on a title) opens that section.
  const deep = useLocation().pathname.split('/').filter(Boolean)[1]
  const [sec, setSec] = useState<Sec>(() => (SECS.some(([k]) => k === deep) ? (deep as Sec) : 'overview'))
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [libs, setLibs] = useState<Library[] | null>(null)
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null)
  const [caps, setCaps] = useState<ServerPlaybackCapabilities | null>(null)
  const [events, setEvents] = useState<AuditEvent[] | null>(null)
  const [summary, setSummary] = useState<HealthSummary | null>(null)
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState<DeviceSession | null>(null)
  const [err, setErr] = useState<Partial<Record<Sec, string>>>({})
  const fail = (k: Sec, e?: string) => setErr((x) => ({ ...x, [k]: e ?? 'Could not load.' }))
  const loadLibs = useCallback(async () => { const r = await listLibraries(); r.ok ? setLibs(r.data) : fail('libraries', r.error) }, [])
  const loadSessions = useCallback(async () => { const r = await listDeviceSessions(true); r.ok ? setSessions(r.data.sessions) : fail('devices', r.error) }, [])
  const loadSummary = useCallback(async () => { const r = await getHealthSummary(); r.ok ? setSummary(r.data) : fail('attention', r.error) }, [])
  useEffect(() => {
    void loadSummary()
    void getHealth().then((r) => (r.ok ? setHealth(r.data) : fail('overview', r.error)))
    void loadLibs(); void loadSessions()
    void getServerPlaybackCapabilities().then((r) => (r.ok ? setCaps(r.data) : fail('playback', r.error)))
    void getAuditEvents({ limit: 30 }).then((r) => (r.ok ? setEvents(r.data.events) : fail('activity', r.error)))
  }, [loadLibs, loadSessions, loadSummary])
  const scan = async (l: Library) => { const r = await triggerScan(l.id); setMsg(r.ok ? `Scanning ${l.name}…` : (r.error ?? 'Could not start the scan.')); if (r.ok) { for (let i = 0; i < 30; i++) { await new Promise((x) => setTimeout(x, 1500)); const s = await getScanStatus(l.id); if (s.ok && s.data.scan_status !== 'scanning') break } void loadLibs(); setMsg(`${l.name} scanned`) } }
  const revoke = async (d: DeviceSession) => { const r = await revokeDeviceSession(d.id); setConfirm(null); setMsg(r.ok ? `${d.deviceName} signed out` : (r.error ?? 'Could not sign it out.')); void loadSessions() }

  const needs: Array<{ t: string; d: string }> = []
  if (health?.trustedHomeSync?.hasFailures) needs.push({ t: 'A Trusted Home is failing to sync', d: `${health.trustedHomeSync.failing} failing of ${health.trustedHomeSync.total}` })
  if (caps && !caps.ffmpeg.available) needs.push({ t: 'ffmpeg is not available', d: 'Conversion and subtitles cannot run.' })
  if (caps && caps.ffmpeg.available && caps.software.qualification === 'not_run') needs.push({ t: 'Encoders have not been qualified', d: 'Run qualification in Playback.' })
  for (const l of libs ?? []) if (l.scan_status === 'error') needs.push({ t: `${l.name} failed to scan`, d: 'Check the library path.' })
  const table = (head: string[], rows: React.ReactNode[][], cols: string) => (
    <div role="table" tabIndex={0} aria-label={head.filter(Boolean).join(', ') || 'Table'} style={{ overflow: 'auto' }}><div role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 640 }}>{head.map((h) => <span key={h} role="columnheader" className="t-label" style={{ ...cell, fontSize: 10 }}>{h}</span>)}</div>
      {rows.map((r, i) => <div key={i} role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 640, alignItems: 'center' }}>{r.map((c, j) => <span key={j} role="cell" style={cell}>{c}</span>)}</div>)}</div>)
  return (
    <div data-screen-label="Helix Control" style={{ position: 'absolute', inset: 0, zIndex: 80, background: 'var(--c-bg)', display: 'flex', flexDirection: narrow ? 'column' : 'row' }}>
      <nav aria-label="Helix Control sections" style={narrow
        ? { flex: 'none', display: 'flex', alignItems: 'center', gap: 4, overflowX: 'auto', borderBottom: '1px solid var(--c-line)', padding: '6px 8px' }
        : { flex: 'none', width: 220, borderRight: '1px solid var(--c-line)', padding: '18px 12px' }}>
        {!narrow && <div style={{ padding: '0 10px 18px' }}><Mark scale={.6} label="Helix Control" /></div>}
        {SECS.map(([k, l]) => <button key={k} onClick={() => setSec(k)} aria-current={sec === k ? 'page' : undefined} style={{ display: 'block', flex: 'none', width: narrow ? 'auto' : '100%', height: 40, padding: '0 10px', border: 0, whiteSpace: 'nowrap', ...(narrow ? { borderBottom: `2px solid ${sec === k ? 'var(--c-accent)' : 'transparent'}` } : { borderLeft: `2px solid ${sec === k ? 'var(--c-accent)' : 'transparent'}` }), background: sec === k ? 'rgba(255,255,255,.05)' : 'none', color: sec === k ? 'var(--c-text)' : 'var(--c-muted)', font: '600 13px var(--font)', textAlign: 'left' }}>{l}{k === 'attention' && summary && summary.summary.unresolved > 0 ? <span className="muted" style={{ marginLeft: 8, font: '400 12px var(--mono)' }} aria-label={`${summary.summary.unresolved} unresolved`}>{summary.summary.unresolved}</span> : null}</button>)}
        <div style={narrow ? { flex: 'none', padding: '0 10px', whiteSpace: 'nowrap' } : { marginTop: 18, padding: '0 10px' }}><Key variant="text" onClick={() => go('/')}>Leave Control</Key></div>
      </nav>
      <div tabIndex={0} aria-label="Helix Control content" style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: narrow ? '16px 14px 60px' : '22px 28px 60px' }}>
        {msg && <div role="status" className="banner" style={{ marginBottom: 14 }}>{msg}</div>}
        {err[sec] && <div role="alert" className="banner" style={{ marginBottom: 14 }}>{err[sec]}</div>}
        {sec === 'overview' && <>
          <h1 style={{ font: '300 28px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Overview</h1>
          <OverviewHealth summary={summary} onOpen={setSec} onRefresh={() => void loadSummary()} />
          <div className="t-label" style={{ fontSize: 10, margin: '22px 0 8px' }}>ACTION NEEDED</div>
          {needs.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>{health && libs && caps ? 'Nothing needs you.' : 'Checking…'}</div> : needs.map((n) => <div key={n.t} style={{ display: 'flex', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--c-line)' }}><Dot c="var(--c-attn)" /><span style={{ fontWeight: 600 }}>{n.t}</span><span className="muted">{n.d}</span></div>)}
          <div className="t-label" style={{ fontSize: 10, margin: '26px 0 8px' }}>STATUS</div>
          {health ? table(['ITEM', 'VALUE'], [['Server', <><Dot c={health.status === 'ok' ? 'var(--c-ok)' : 'var(--c-attn)'} />{health.status}</>], ['Version', health.version], ['Node', health.node], ['Auto-sync', health.autoSync.enabled ? `every ${Math.round(health.autoSync.intervalMs / 60000)} min` : 'off'], ['Trusted Homes', health.trustedHomeSync ? `${health.trustedHomeSync.healthy} healthy of ${health.trustedHomeSync.total}` : '—'], ['Libraries', libs ? String(libs.length) : '—'], ['Signed-in devices', sessions ? String(sessions.length) : '—']], '220px 1fr') : <div className="muted">Reading…</div>}
          <div className="t-label" style={{ fontSize: 10, margin: '26px 0 8px' }}>NOT YET AVAILABLE IN THIS CONSOLE</div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>{UNAVAILABLE.join(' · ')}. Use the <a href="/classic" style={{ textDecoration: "underline" }}>classic console</a> for the first two.</div></>}
        {sec === 'libraries' && <AreaSection title="Libraries" area="libraries" summary={summary} onChanged={() => void loadSummary()} blurb="What is catalogued, whether the files are still where Helix last saw them, and metadata quality. A file is only called missing when its drive answered normally; nothing here removes media or catalogue entries.">
          {libs === null ? <div className="muted">Reading…</div> : libs.length === 0 ? <div className="muted">No libraries yet.</div> : table(['NAME', 'KIND', 'STATE', ''], libs.map((l) => [l.name, l.kind, l.scan_status, <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => void scan(l)}>Scan</Key>]), '1.4fr 120px 140px 90px')}</AreaSection>}
        {sec === 'attention' && <AttentionSection summary={summary} onChanged={() => void loadSummary()} />}
        {sec === 'storage' && <AreaSection title="Storage" area="storage" summary={summary} onChanged={() => void loadSummary()} blurb="Free space on the drives that hold the Home, its libraries and its caches, and whether a library's drive is actually attached. Helix only reports here; it never moves or deletes your media." />}
        {sec === 'homes' && <AreaSection title="Trusted Homes" area="homes" summary={summary} onChanged={() => void loadSummary()} blurb="Whether the Homes you share with are reachable, syncing and holding valid credentials, using what Helix has recorded. Where the records do not say why something failed, Helix says so rather than guessing."><HomesExtra /></AreaSection>}
        {sec === 'protection' && <ProtectionSection summary={summary} onChanged={() => void loadSummary()} />}
        {sec === 'maintenance' && <MaintenanceSection summary={summary} onChanged={() => void loadSummary()} />}
        {sec === 'devices' && <><h1 style={{ font: '300 28px var(--font)', letterSpacing: '-.03em', margin: '0 0 6px' }}>Devices</h1><div className="muted" style={{ fontSize: 13, marginBottom: 16 }}>Every app and television signed in to this Home. Signing one out stops it at once.</div>
          {sessions === null ? <div className="muted">Reading…</div> : sessions.length === 0 ? <div className="muted">No apps or televisions are signed in.</div> : table(['DEVICE', 'MEMBER', 'PLATFORM', 'LAST SEEN', 'EXPIRES', ''], sessions.map((d) => [d.deviceName, d.userDisplayName ?? '—', d.platform, when(d.lastSeenAt), when(d.expiresAt), <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => setConfirm(d)}>Sign out</Key>]), '1.3fr 1fr 100px 150px 150px 90px')}</>}
        {sec === 'playback' && <AreaSection title="Playback" area="playback" summary={summary} onChanged={() => void loadSummary()} blurb="What this Home can play and convert, how recent playback sessions went, and what the library would need on a default web browser. Figures that Helix did not record are not shown.">
          {caps ? table(['CAPABILITY', 'STATE'], [['ffmpeg', caps.ffmpeg.available ? caps.ffmpeg.version ?? 'available' : 'missing'], ['ffprobe', caps.ffprobe.available ? caps.ffprobe.version ?? 'available' : 'missing'], ['Remux', caps.canRemux ? 'yes' : 'no'], ['Transcode', caps.canTranscode ? 'yes' : 'no'], ['Active video encoder', caps.activeVideoEncoder ?? 'none'], ['Software encoders', caps.software.qualification.replace('_', ' ')], ['Concurrent conversions', String(caps.maxConcurrentTranscodes)], ...caps.hardware.map((h) => [`Hardware · ${h.label}`, `${h.detected ? 'detected' : 'not detected'} · ${h.qualification.replace('_', ' ')}`])], '260px 1fr') : <div className="muted">Reading…</div>}</AreaSection>}
        {sec === 'intelligence' && <IntelligencePanel />}
        {sec === 'cultural' && <CulturalSection />}
        {sec === 'activity' && <><h1 style={{ font: '300 28px var(--font)', letterSpacing: '-.03em', margin: '0 0 16px' }}>Activity</h1>
          {events === null ? <div className="muted">Reading…</div> : events.length === 0 ? <div className="muted">No recorded activity.</div> : table(['WHEN', 'ACTION', 'RESULT', 'REASON'], events.map((e) => [when(e.occurredAt), e.action, e.result, e.reasonCode ?? '—']), '150px 1fr 100px 1fr')}</>}
      </div>
      {confirm && <Dialog title={`Sign out ${confirm.deviceName}?`} attention onClose={() => setConfirm(null)} actions={<><Key onClick={() => setConfirm(null)}>Keep it signed in</Key><Key variant="primary" onClick={() => void revoke(confirm)}>Sign out</Key></>}>It stops at once and its downloads stop renewing.</Dialog>}
    </div>)
}
