import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Key } from '../../components/Key'
import { Dialog } from '../../components/Overlay'
import { ActionFlow } from './ActionFlow'
import { Coverage, FindingsPanel, ago } from './Findings'
import {
  disableScheduleApi, getBackupsApi, getDigestApi, getDigests, getGovernorStatus, getSchedules, listActionRows, markDigestReadApi, putAdminSettings, runChecksNow,
  type ActionRow, type BackupDestination, type BackupRecordView, type DigestBody, type DigestSummary, type GovernorStatus, type HealthSummary, type ScheduleView,
} from '../../../api/administration'

const h1 = { font: '300 28px var(--font)', letterSpacing: '-.03em', margin: '0 0 6px' } as const
const lab = { fontSize: 10, margin: '26px 0 8px' } as const
const sub = { fontSize: 13, lineHeight: 1.6, maxWidth: 700, margin: '0 0 14px' } as const
const small = { minHeight: 30, height: 30, fontSize: 12 } as const
const mono: React.CSSProperties = { font: '400 13px var(--mono)' }
const cellS: React.CSSProperties = { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,.06)', ...mono, overflow: 'hidden', textOverflow: 'ellipsis' }
const MIB = 1048576
const size = (n: number) => (n >= 1024 * MIB ? `${(n / 1024 / MIB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / MIB))} MB`)
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

function Table({ head, rows, cols }: { head: string[]; rows: React.ReactNode[][]; cols: string }) {
  return <div role="table" tabIndex={0} aria-label={head.filter(Boolean).join(', ') || 'Table'} style={{ overflow: 'auto' }}>
    <div role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 640 }}>{head.map((h) => <span key={h} role="columnheader" className="t-label" style={{ ...cellS, fontSize: 10 }}>{h}</span>)}</div>
    {rows.map((r, i) => <div key={i} role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 640, alignItems: 'center' }}>{r.map((c, j) => <span key={j} role="cell" style={cellS}>{c}</span>)}</div>)}
  </div>
}

// ---- overview ----------------------------------------------------------------------------------------------------

const STATUS_TEXT: Record<HealthSummary['status'], string> = {
  unknown: 'Not checked yet. Helix has not looked, so this is unknown rather than healthy.',
  ok: 'Everything Helix checked looks fine.',
  attention: 'Some things are worth a look.',
  action: 'Something needs you.',
  unverified: 'The last check could not finish, so the last known state is shown.',
}
export function OverviewHealth({ summary, onOpen, onRefresh }: { summary: HealthSummary | null; onOpen: (s: 'attention') => void; onRefresh: () => void }) {
  const [msg, setMsg] = useState('')
  if (!summary) return <div className="muted">Reading…</div>
  const s = summary.summary
  const run = async () => { const r = await runChecksNow(); setMsg(r.ok ? 'Checking now. This takes a few seconds.' : (r.error ?? 'Could not start the checks.')); setTimeout(onRefresh, 4000) }
  return <div>
    <div className="t-label" style={lab}>HELIX HEALTH</div>
    <div role="status" style={{ fontSize: 15, marginBottom: 6 }}>{STATUS_TEXT[summary.status]}</div>
    <div className="muted" style={{ fontSize: 13 }}>{summary.lastCheck ? `Last checked ${ago(summary.lastCheck.finishedAt ?? summary.lastCheck.startedAt)}.` : 'No check has completed.'} {s.unresolved} unresolved: {s.bySeverity.action} need you, {s.bySeverity.attention} worth a look, {s.bySeverity.info} for information.{s.unverified > 0 ? ` ${s.unverified} could not be re-checked last time.` : ''}</div>
    <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}><Key onClick={() => onOpen('attention')}>See what needs attention</Key><Key onClick={() => void run()}>Check now</Key></div>
    {msg && <div role="status" className="muted" style={{ fontSize: 12 }}>{msg}</div>}
    {summary.lastCheck && <details style={{ marginTop: 8 }}><summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>What each check reported</summary>
      <div style={{ marginTop: 6 }}><Table head={['CHECK', 'RESULT']} cols="200px 1fr" rows={Object.entries(summary.lastCheck.probes).sort().map(([k, v]) => [k, `${v.status}${v.errorCode ? ` · ${v.errorCode.replace(/_/g, ' ')}` : ''}${v.truncated ? ' · partial' : ''}`])} /></div></details>}
  </div>
}

// ---- area sections -----------------------------------------------------------------------------------------------

export function AttentionSection({ summary, onChanged }: { summary: HealthSummary | null; onChanged: () => void }) {
  return <><h1 style={h1}>Attention</h1>
    <p className="muted" style={sub}>Everything Helix has found that is not resolved, most urgent first. Acknowledging or snoozing something does not make it go away: it stays counted until it is fixed or you mark it resolved.</p>
    <Coverage summary={summary} area="maintenance" /><FindingsPanel onChanged={onChanged} /></>
}
export function AreaSection({ title, area, blurb, summary, onChanged, children }: { title: string; area: string; blurb: string; summary: HealthSummary | null; onChanged: () => void; children?: React.ReactNode }) {
  return <><h1 style={h1}>{title}</h1><p className="muted" style={sub}>{blurb}</p>
    <Coverage summary={summary} area={area} />
    {children}
    <div className="t-label" style={lab}>FINDINGS</div><FindingsPanel area={area} onChanged={onChanged} /></>
}
export function HomesExtra() {
  const go = useNavigate()
  return <div style={{ margin: '4px 0 10px' }}><Key onClick={() => go('/homes')}>Open Trusted Homes</Key><span className="muted" style={{ fontSize: 12, marginLeft: 10 }}>Sharing, invitations and credential rotation are managed there. Helix only reports here; it never changes a relationship by itself.</span></div>
}

// ---- protection --------------------------------------------------------------------------------------------------

const DEST_STATE: Record<string, string> = { ok: 'ready' }
type Flow = { actionId: string; target: unknown; title: string } | null
function PathForm({ title, fields, onSubmit, onClose }: { title: string; fields: Array<{ key: string; label: string; placeholder?: string; kind?: 'select'; options?: Array<[string, string]> }>; onSubmit: (v: Record<string, string>) => void; onClose: () => void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(fields.map((f) => [f.key, f.options?.[0]?.[0] ?? ''])))
  return <Dialog title={title} onClose={onClose} actions={<><Key onClick={onClose}>Cancel</Key><Key variant="primary" disabled={fields.some((f) => !v[f.key]?.trim())} onClick={() => onSubmit(v)}>Preview…</Key></>}>
    <div style={{ textAlign: 'left' }}>{fields.map((f) => <label key={f.key} style={{ display: 'block', margin: '8px 0' }}>{f.label}
      {f.options ? <select value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} style={{ display: 'block', width: '100%', padding: 8, marginTop: 4 }}>{f.options.map(([o, l]) => <option key={o} value={o}>{l}</option>)}</select>
        : <input value={v[f.key]} placeholder={f.placeholder} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} autoComplete="off" spellCheck={false} style={{ display: 'block', width: '100%', padding: 8, marginTop: 4 }} />}</label>)}</div>
  </Dialog>
}

export function ProtectionSection({ summary, onChanged }: { summary: HealthSummary | null; onChanged: () => void }) {
  const [data, setData] = useState<{ destinations: BackupDestination[]; backups: BackupRecordView[]; note: string } | null>(null)
  const [err, setErr] = useState('')
  const [flow, setFlow] = useState<Flow>(null)
  const [form, setForm] = useState<null | 'register' | { restore: string }>(null)
  const load = useCallback(async () => { const r = await getBackupsApi(); if (r.ok) { setData(r.data); setErr('') } else setErr(r.error ?? 'Could not read backups.') }, [])
  useEffect(() => { void load() }, [load])
  const done = (changed: boolean) => { setFlow(null); if (changed) { void load(); onChanged() } }
  return <AreaSection title="Protection" area="protection" summary={summary} onChanged={onChanged}
    blurb="Encrypted backups of this Home's accounts, progress, trusted Home links and settings. Media files are never part of a backup. Helix only writes to a folder or attached drive you approve, never uploads anywhere, and never deletes a backup.">
    {err && <div role="alert" className="banner">{err}</div>}
    <div className="t-label" style={lab}>BACKUP DESTINATIONS</div>
    {!data ? <div className="muted">Reading…</div> : data.destinations.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>No folder or drive is approved for backups.</div>
      : <Table head={['NAME', 'KIND', 'STATE', '']} cols="1.2fr 130px 1.4fr 300px" rows={data.destinations.map((d) => [d.label, d.kind === 'external_drive' ? 'External drive' : 'Local folder', d.state === 'ok' ? 'ready' : `${DEST_STATE[d.state] ?? d.state.replace(/_/g, ' ')} · ${d.reason}`,
        <span style={{ display: 'flex', gap: 6 }}><Key style={small} disabled={d.state !== 'ok'} onClick={() => setFlow({ actionId: 'backup.create', target: { destinationId: d.id }, title: `Create a backup in ${d.label}` })}>Create backup…</Key><Key variant="text" style={small} onClick={() => setFlow({ actionId: 'backup.unregister_destination', target: { destinationId: d.id }, title: `Stop using ${d.label}` })}>Stop using…</Key></span>])} />}
    <div style={{ margin: '12px 0' }}><Key onClick={() => setForm('register')}>Approve a folder or drive…</Key></div>
    <div className="t-label" style={lab}>BACKUPS</div>
    {!data ? null : data.backups.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>No backup has been made.</div>
      : <Table head={['MADE', 'SIZE', 'FILES CHECKED', 'RESTORE TESTED', '']} cols="150px 90px 1fr 1fr 360px" rows={data.backups.map((b) => [dt(b.createdAt), size(b.sizeBytes),
        b.verifyStatus === 'checksums_ok' ? `OK ${ago(b.verifiedAt)}` : b.verifyStatus === 'failed' ? 'FAILED' : 'not yet', b.rehearsalStatus === 'ok' ? `OK ${ago(b.rehearsedAt)}` : b.rehearsalStatus === 'failed' ? 'FAILED' : 'never',
        <span style={{ display: 'flex', gap: 6 }}><Key style={small} onClick={() => setFlow({ actionId: 'backup.verify', target: { backupId: b.id }, title: 'Check the backup\'s files' })}>Check files…</Key><Key style={small} onClick={() => setFlow({ actionId: 'backup.rehearse_restore', target: { backupId: b.id }, title: 'Rehearse restoring this backup' })}>Test restore…</Key><Key variant="text" style={small} onClick={() => setForm({ restore: b.id })}>Restore to a new folder…</Key></span>])} />}
    <p className="muted" style={{ fontSize: 12, maxWidth: 700, marginTop: 8 }}>{data?.note ?? 'Only a restore test proves a backup can be opened. Checking files proves it has not changed since it was written.'}</p>
    {form === 'register' && <PathForm title="Approve a folder or drive for backups" onClose={() => setForm(null)} fields={[{ key: 'label', label: 'Name', placeholder: 'Backup drive' }, { key: 'path', label: 'Folder path (an existing, empty folder is best)', placeholder: '/mnt/backup' }, { key: 'kind', label: 'Kind', kind: 'select', options: [['external_drive', 'Attached external drive'], ['local_dir', 'Local folder']] }]}
      onSubmit={(v) => { setForm(null); setFlow({ actionId: 'backup.register_destination', target: { path: v.path.trim(), kind: v.kind, label: v.label.trim() }, title: 'Approve this destination' }) }} />}
    {form && typeof form === 'object' && <PathForm title="Restore into a new folder" onClose={() => setForm(null)} fields={[{ key: 'outDir', label: 'A new folder (it must not exist yet; the live Home is never overwritten)', placeholder: '/mnt/restore/helix-copy' }]}
      onSubmit={(v) => { const backupId = form.restore; setForm(null); setFlow({ actionId: 'backup.restore_to_directory', target: { backupId, outDir: v.outDir.trim() }, title: 'Restore into a new folder' }) }} />}
    {flow && <ActionFlow {...flow} onClose={done} />}
  </AreaSection>
}

// ---- maintenance -------------------------------------------------------------------------------------------------

const OUTCOME_WORD: Record<string, string> = { succeeded: 'verified', failed: 'did not complete', uncertain: 'not verified', cancelled: 'stopped', executing: 'running', previewed: 'previewed', expired: 'expired', rejected: 'not run' }
const MAINT_ACTIONS: Array<{ id: string; label: string; note: string; target?: unknown }> = [
  { id: 'db.wal_checkpoint', label: 'Fold the database journal into the database', note: 'Keeps the journal file small. Safe while the Home is running.' },
  { id: 'enrichment.retry_failed', label: 'Retry failed metadata lookups', note: 'Puts failed lookups back in the queue.' },
  { id: 'search.rebuild', label: 'Rebuild the search index', note: 'Search works from the catalogue; this rebuilds it.' },
  { id: 'cache.clear_idle', label: 'Clear idle converted copies', note: 'Deletes prepared offline copies nobody holds. They are prepared again on demand.' },
]
function ScheduleForm({ onClose, onSubmit }: { onClose: () => void; onSubmit: (spec: unknown) => void }) {
  const [a, setA] = useState('db.wal_checkpoint'); const [hours, setHours] = useState('168'); const [start, setStart] = useState('02:00'); const [end, setEnd] = useState('05:00'); const [secs, setSecs] = useState('120'); const [runs, setRuns] = useState('2')
  const min = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
  const spec = { actionId: a, target: {}, intervalHours: Number(hours), window: { startMin: min(start), endMin: min(end), utcOffsetMin: -new Date().getTimezoneOffset() }, budget: { maxRuntimeSec: Number(secs), maxRunsPerWeek: Number(runs) }, enabled: true }
  const row = (label: string, el: React.ReactNode) => <label style={{ display: 'block', margin: '8px 0' }}>{label}{el}</label>
  const inp = { display: 'block', width: '100%', padding: 8, marginTop: 4 } as const
  return <Dialog title="New maintenance schedule" onClose={onClose} actions={<><Key onClick={onClose}>Cancel</Key><Key variant="primary" onClick={() => onSubmit(spec)}>Preview…</Key></>}>
    <div style={{ textAlign: 'left' }}>
      {row('What to run', <select aria-label="Action" value={a} onChange={(e) => setA(e.target.value)} style={inp}><option value="db.wal_checkpoint">Fold the database journal</option><option value="enrichment.retry_failed">Retry failed metadata lookups</option><option value="probe.rerun">Run the health checks</option></select>)}
      {row('Every (hours)', <input aria-label="Every hours" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} style={inp} />)}
      {row('Only between (this computer\'s time)', <span style={{ display: 'flex', gap: 8 }}><input aria-label="Window start" type="time" value={start} onChange={(e) => setStart(e.target.value)} style={inp} /><input aria-label="Window end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} style={inp} /></span>)}
      {row('Stop a run after (seconds)', <input aria-label="Runtime budget" inputMode="numeric" value={secs} onChange={(e) => setSecs(e.target.value)} style={inp} />)}
      {row('At most this many runs a week', <input aria-label="Runs per week" inputMode="numeric" value={runs} onChange={(e) => setRuns(e.target.value)} style={inp} />)}
      <div className="muted" style={{ fontSize: 12 }}>Nothing is saved until you preview and approve it. It never runs during playback.</div>
    </div></Dialog>
}

export function MaintenanceSection({ summary, onChanged }: { summary: HealthSummary | null; onChanged: () => void }) {
  const [sched, setSched] = useState<ScheduleView[] | null>(null)
  const [limits, setLimits] = useState<{ max: number } | null>(null)
  const [ledger, setLedger] = useState<ActionRow[] | null>(null)
  const [digests, setDigests] = useState<{ list: DigestSummary[]; unread: number } | null>(null)
  const [digest, setDigest] = useState<{ id: string; weekStart: string; body: DigestBody | null } | null>(null)
  const [gov, setGov] = useState<GovernorStatus | null>(null)
  const [flow, setFlow] = useState<Flow>(null)
  const [newSched, setNewSched] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const [s, l, d, g] = await Promise.all([getSchedules(), listActionRows(25), getDigests(), getGovernorStatus()])
    if (s.ok) { setSched(s.data.schedules); setLimits(s.data.limits) }
    if (l.ok) setLedger(l.data.actions)
    if (d.ok) setDigests({ list: d.data.digests, unread: d.data.unread })
    if (g.ok) setGov(g.data.governor)
  }, [])
  useEffect(() => { void load() }, [load])
  const done = (changed: boolean) => { setFlow(null); if (changed) { void load(); onChanged() } }
  const disable = async (s: ScheduleView) => { const r = await disableScheduleApi(s.id); setMsg(r.ok ? `Switched off${r.data.stoppedRuns ? ' and the running task was asked to stop' : ''}.` : (r.error ?? 'Could not switch it off.')); void load() }
  const toggleGuard = async () => { if (!gov) return; const r = await putAdminSettings({ governorVeto: { enabled: !gov.enabled } }); setMsg(r.ok ? (gov.enabled ? 'The pressure guard is off.' : 'The pressure guard is on.') : (r.error ?? 'That did not save.')); void load() }
  const openDigest = async (d: DigestSummary) => { const r = await getDigestApi(d.id); if (r.ok) { setDigest({ id: d.id, weekStart: d.weekStart, body: r.data.digest.body }); if (!d.readAt) { await markDigestReadApi(d.id); void load() } } }
  return <AreaSection title="Maintenance" area="maintenance" summary={summary} onChanged={onChanged}
    blurb="Run housekeeping yourself, or schedule it. Nothing is scheduled until you create a schedule, and nothing destructive can ever be scheduled. Every run is recorded here with the result Helix read back afterwards.">
    {msg && <div role="status" className="banner">{msg}</div>}
    <div className="t-label" style={lab}>RUN NOW</div>
    <Table head={['TASK', 'WHAT IT DOES', '']} cols="1.3fr 1.6fr 140px" rows={MAINT_ACTIONS.map((m) => [m.label, m.note, <Key style={small} onClick={() => setFlow({ actionId: m.id, target: m.target ?? {}, title: m.label })}>Preview…</Key>])} />

    <div className="t-label" style={lab}>SCHEDULES</div>
    {!sched ? <div className="muted">Reading…</div> : sched.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>No schedules. Nothing runs by itself.</div>
      : <Table head={['TASK', 'WHEN', 'STATE', 'LAST RUN', '']} cols="1.2fr 1.3fr 1.5fr 1fr 110px" rows={sched.map((s) => [s.actionTitle, `every ${s.intervalHours} h, ${hhmm(s.window.startMin)}–${hhmm(s.window.endMin)}, up to ${s.budget.maxRuntimeSec} s`, <span title={s.plain}>{s.state}{s.enabled && s.nextRunAt ? ` · next ${dt(s.nextRunAt)}` : ''} · {s.plain}</span>, s.lastRunAt ? dt(s.lastRunAt) : 'never', s.enabled ? <Key style={small} onClick={() => void disable(s)}>Switch off</Key> : '']) } />}
    <div style={{ margin: '12px 0', display: 'flex', gap: 10, alignItems: 'center' }}><Key disabled={!!limits && !!sched && sched.length >= limits.max} onClick={() => setNewSched(true)}>New schedule…</Key><span className="muted" style={{ fontSize: 12 }}>A schedule stops itself after three runs in a row that did not succeed.</span></div>

    <div className="t-label" style={lab}>PRESSURE GUARD</div>
    {!gov ? <div className="muted">Reading…</div> : <>
      <p className="muted" style={sub}>{gov.notes[0]} {gov.enabled ? (gov.holding ? 'It is holding background work now.' : 'It is not holding anything now.') : 'It is switched off.'}</p>
      {gov.last && <div role="status" style={{ fontSize: 13, margin: '0 0 8px' }}>Last reading {ago(gov.last.at)}: {gov.last.verdict.plain}{gov.last.verdict.missingOptional.length ? ` Not measured: ${gov.last.verdict.missingOptional.join(', ')}.` : ''}</div>}
      {gov.enabled && gov.metrics === 'baseline_only' && <div className="muted" style={{ fontSize: 12 }}>Processor measurements are not available here, so only the standard rules apply.</div>}
      <Key onClick={() => void toggleGuard()}>{gov.enabled ? 'Switch the guard off' : 'Switch the guard on'}</Key></>}

    <div className="t-label" style={lab}>WEEKLY DIGEST</div>
    {!digests ? <div className="muted">Reading…</div> : digests.list.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>No digest yet. One is written at the start of each week, from Helix's own records.</div>
      : <Table head={['WEEK OF', '']} cols="1fr 140px" rows={digests.list.map((d) => [<span>{new Date(d.weekStart).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}{!d.readAt ? ' · new' : ''}</span>, <Key style={small} onClick={() => void openDigest(d)}>Read</Key>])} />}

    <div className="t-label" style={lab}>RECENT MAINTENANCE</div>
    {!ledger ? <div className="muted">Reading…</div> : ledger.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>Nothing has been run.</div>
      : <Table head={['WHEN', 'ACTION', 'HOW', 'RESULT']} cols="150px 1.4fr 110px 1fr" rows={ledger.map((a) => [dt(a.createdAt), a.actionId, a.origin === 'schedule' ? 'scheduled' : 'by you', `${OUTCOME_WORD[a.status] ?? a.status}${a.errorCode ? ` · ${a.errorCode.replace(/_/g, ' ')}` : ''}`])} />}

    {flow && <ActionFlow {...flow} onClose={done} />}
    {newSched && <ScheduleForm onClose={() => setNewSched(false)} onSubmit={(spec) => { setNewSched(false); setFlow({ actionId: 'schedule.configure', target: { op: 'save', spec }, title: 'Create this schedule' }) }} />}
    {digest && <Dialog title={`Week of ${new Date(digest.weekStart).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`} onClose={() => setDigest(null)} actions={<Key variant="primary" onClick={() => setDigest(null)}>Close</Key>}>
      {digest.body ? <div style={{ textAlign: 'left', fontSize: 13, lineHeight: 1.6 }}>
        <div>{digest.body.observed.healthChecks === 0 ? 'No health checks ran this week.' : `${digest.body.observed.healthChecks} health checks ran.`} {digest.body.findings.opened} new findings, {digest.body.findings.resolved} resolved, {digest.body.findings.unresolvedNow} still open.</div>
        <div>Maintenance: {digest.body.actions.total} runs ({digest.body.actions.succeeded} verified, {digest.body.actions.failed} did not complete, {digest.body.actions.uncertain} not verified), {digest.body.actions.scheduled} by schedule.</div>
        <div>Backups: {digest.body.protection.destinations === 0 ? 'no destination approved' : digest.body.protection.newestBackupAt ? `newest ${dt(digest.body.protection.newestBackupAt)} (${digest.body.protection.newestBackupAgeDays} days old at week end)` : 'none made'}; restore last tested {digest.body.protection.lastRehearsalOkAt ? dt(digest.body.protection.lastRehearsalOkAt) : 'never'}.</div>
        {digest.body.findings.needsAttention.length > 0 && <><div className="t-label" style={{ fontSize: 10, marginTop: 8 }}>NEEDED ATTENTION</div><ul style={{ margin: '4px 0', paddingLeft: 18 }}>{digest.body.findings.needsAttention.map((f) => <li key={f.id}>{f.title}</li>)}</ul></>}
        {digest.body.notes.map((n, i) => <div key={i} className="muted" style={{ fontSize: 12, marginTop: 6 }}>{n}</div>)}
      </div> : <div>This digest could not be read.</div>}
    </Dialog>}
  </AreaSection>
}
