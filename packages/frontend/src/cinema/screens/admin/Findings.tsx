import { useCallback, useEffect, useState } from 'react'
import { Key } from '../../components/Key'
import { ActionFlow } from './ActionFlow'
import { lifecycle, listFindingsApi, type Finding, type HealthSummary } from '../../../api/administration'

/** Which health checks speak for which part of Helix Control. A section says so when one of its checks did not finish. */
export const AREA_PROBES: Record<string, string[]> = {
  libraries: ['integrity', 'catalogue'], storage: ['storage', 'volumes'], playback: ['playback'], homes: ['peers'],
  protection: ['backups'], maintenance: ['jobs', 'scans', 'enrichment', 'schedules'], intelligence: ['intelligence'],
}
const SEV: Record<Finding['severity'], { label: string; color: string }> = { action: { label: 'Needs you', color: 'var(--c-attn)' }, attention: { label: 'Worth a look', color: 'var(--c-attn)' }, info: { label: 'For information', color: 'var(--c-muted)' } }
const RANK = { action: 0, attention: 1, info: 2 } as const
export const ago = (iso: string | null): string => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return m < 2 ? 'just now' : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

/** What this section can and cannot say right now. Unknown is shown as unknown, never as fine. */
export function Coverage({ summary, area }: { summary: HealthSummary | null; area: string }) {
  if (!summary) return <div className="muted" style={{ fontSize: 13 }}>Reading…</div>
  if (!summary.lastCheck) return <div role="status" className="banner" style={{ marginBottom: 12 }}>Helix has not run its health checks yet, so nothing here is known. Unknown is not the same as healthy.</div>
  const probes = AREA_PROBES[area] ?? []
  const bad = probes.filter((p) => summary.lastCheck!.probes[p] && summary.lastCheck!.probes[p].status !== 'ok')
  const missing = probes.filter((p) => !summary.lastCheck!.probes[p])
  return <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
    Last checked {ago(summary.lastCheck.finishedAt ?? summary.lastCheck.startedAt)}.
    {bad.length > 0 && <span role="status" style={{ color: 'var(--c-attn)' }}> Did not finish this time: {bad.map((p) => `${p} (${summary.lastCheck!.probes[p].status}${summary.lastCheck!.probes[p].errorCode === 'deferred_busy' ? ', waiting for playback to end' : ''})`).join(', ')}. What is shown below is the last known state.</span>}
    {missing.length > 0 && <span> Not yet checked: {missing.join(', ')}.</span>}
  </div>
}

export function FindingsPanel({ area, status = 'unresolved', onChanged, empty }: { area?: string; status?: string; onChanged?: () => void; empty?: string }) {
  const [list, setList] = useState<Finding[] | null>(null)
  const [err, setErr] = useState('')
  const [flow, setFlow] = useState<{ actionId: string; target: unknown; title: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => { const r = await listFindingsApi({ area, status }); if (r.ok) { setList([...r.data.findings].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.firstSeenAt.localeCompare(b.firstSeenAt))); setErr('') } else setErr(r.error ?? 'Could not read findings.') }, [area, status])
  useEffect(() => { void load() }, [load])
  const act = async (f: Finding, kind: 'acknowledge' | 'snooze' | 'resolve') => {
    const body = kind === 'snooze' ? { until: new Date(Date.now() + 7 * 86_400_000).toISOString() } : {}
    const r = await lifecycle(f.id, kind, body)
    setErr(r.ok ? '' : (r.error ?? 'That did not save.')); await load(); onChanged?.()
  }
  if (err && !list) return <div role="alert" className="banner">{err}</div>
  if (!list) return <div className="muted">Reading…</div>
  if (list.length === 0) return <div className="muted" style={{ fontSize: 14 }}>{empty ?? 'No open findings. This means the checks that ran found nothing, not that every check ran.'}</div>
  return (
    <div>
      {err && <div role="alert" className="banner" style={{ marginBottom: 8 }}>{err}</div>}
      {list.map((f) => (
        <article key={f.id} aria-label={f.title} style={{ padding: '12px 0', borderBottom: '1px solid var(--c-line)', maxWidth: 820 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <span className="dot" style={{ background: SEV[f.severity].color }} aria-hidden />
            <span className="t-label" style={{ fontSize: 10 }}>{SEV[f.severity].label.toUpperCase()}</span>
            <b>{f.title}</b>
            {f.verification === 'unverified' && <span className="muted" style={{ fontSize: 12 }}>· last known; the latest check could not confirm it</span>}
            {f.status !== 'open' && <span className="muted" style={{ fontSize: 12 }}>· {f.status}{f.snoozedUntil ? ` until ${new Date(f.snoozedUntil).toLocaleDateString()}` : ''}</span>}
          </div>
          <p style={{ margin: '6px 0', fontSize: 13, lineHeight: 1.55 }}>{f.explanation}</p>
          {f.uncertainty.length > 0 && <ul className="muted" style={{ margin: '4px 0', paddingLeft: 18, fontSize: 12 }}>{f.uncertainty.map((u, i) => <li key={i}>{u}</li>)}</ul>}
          {f.remedies.map((r, i) => (
            <div key={i} style={{ fontSize: 13, margin: '6px 0', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="muted">{r.label}: {r.guidance}</span>
              {r.actionId && <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => setFlow({ actionId: r.actionId!, target: r.target ?? {}, title: r.label })}>Preview…</Key>}
            </div>))}
          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            {f.status === 'open' && <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => void act(f, 'acknowledge')}>Acknowledge</Key>}
            {f.status !== 'snoozed' && <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => void act(f, 'snooze')}>Snooze 7 days</Key>}
            <Key variant="text" style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => void act(f, 'resolve')}>Mark resolved</Key>
            <Key variant="text" style={{ minHeight: 30, height: 30, fontSize: 12 }} onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? 'Hide evidence' : 'Show evidence'}</Key>
          </div>
          {open === f.id && <pre className="muted" style={{ fontSize: 11, margin: '8px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{`Rule ${f.ruleId} · first seen ${new Date(f.firstSeenAt).toLocaleString()} · last observed ${new Date(f.observedAt).toLocaleString()}\n${JSON.stringify(f.facts, null, 1)}`}</pre>}
        </article>))}
      {flow && <ActionFlow {...flow} onClose={(changed) => { setFlow(null); if (changed) { void load(); onChanged?.() } }} />}
    </div>
  )
}
