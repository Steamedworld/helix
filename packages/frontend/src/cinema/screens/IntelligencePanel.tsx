import { useCallback, useEffect, useState } from 'react'
import { Key } from '../components/Key'
import {
  activateCandidate, getHardwareProfiles, getIntelSettings, getIntelStatus, getThemeReview, listThemesForReview, pruneModels, putIntelSettings, reindexNow,
  reviewThemeDecision, rollbackModel, testProvider, type HardwareProfile, type Held, type IntelSettings, type IntelStatus, type ReviewRow,
} from '../../api/intelligenceAdmin'

const HELD: Record<Held, string> = { ok: 'Indexing may run', playback: 'Paused: someone is playing or converting', memory: 'Paused: this machine is low on memory', load: 'Paused: this machine is busy', outside_window: 'Waiting for the indexing window', pressure: 'Paused: the pressure guard is holding background work' }
const h2 = { font: '300 28px var(--font)', letterSpacing: '-.03em', margin: '0 0 16px' } as const
const lab = { fontSize: 10, margin: '24px 0 8px' } as const
const pct = (a: number, b: number) => (b === 0 ? '—' : `${Math.round((a / b) * 100)}%`)

/**
 * Helix Control → Intelligence. Aggregate figures only: never a query, a title list, or a member's history. Review shows catalogue
 * titles with the wording a theme was inferred from. There is deliberately no control that downloads or installs a model: an
 * administrator points Helix at an endpoint they already run (loopback, or one approved LAN host).
 */
export function IntelligencePanel() {
  const [st, setSt] = useState<IntelStatus | null>(null)
  const [cfg, setCfg] = useState<IntelSettings | null>(null)
  const [profiles, setProfiles] = useState<HardwareProfile[]>([])
  const [msg, setMsg] = useState('')
  const [themes, setThemes] = useState<Array<{ id: string; label: string }>>([])
  const [theme, setTheme] = useState('')
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [unread, setUnread] = useState(0)
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([getIntelStatus(), getIntelSettings()])
    if (a.ok) setSt(a.data); else setMsg(a.error ?? 'Could not read intelligence status.')
    if (b.ok) setCfg(b.data)
  }, [])
  useEffect(() => { void load(); void getHardwareProfiles().then((r) => { if (r.ok) setProfiles(r.data.profiles) }); void listThemesForReview().then((r) => { if (r.ok) setThemes(r.data.themes) }) }, [load])
  const save = async (next: IntelSettings, ok: string) => { const r = await putIntelSettings(next); setMsg(r.ok ? ok : (r.error ?? 'That did not save.')); await load() }
  const act = async (f: () => Promise<{ ok: boolean; error?: string }>, ok: string) => { const r = await f(); setMsg(r.ok ? ok : (r.error ?? 'That did not work.')); await load() }
  const review = async (id: string) => { setTheme(id); setRows(null); const r = await getThemeReview(id); setRows(r.ok ? r.data.rows : []); setUnread(r.ok ? r.data.remaining ?? 0 : 0) }
  const decide = async (row: ReviewRow, d: 'rejected' | 'accepted' | 'clear') => { const r = await reviewThemeDecision(row.mediaItemId, row.themeId, d); setMsg(r.ok ? 'Saved. This decision survives every rebuild.' : (r.error ?? 'Not saved.')); void review(theme) }
  if (!st || !cfg) return <div className="muted">{msg || 'Reading…'}</div>
  const cov = st.coverage
  const g = cfg.governor
  return (
    <div>
      <h1 style={h2}>Intelligence</h1>
      {msg && <div role="status" className="banner" style={{ marginBottom: 14 }}>{msg}</div>}
      <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, maxWidth: 680 }}>Optional and off by default. Everything stays on this Home. Helix does not download or install models: point it at an endpoint you already run. Without a model, search, Constellations, Curator and Ask Helix still work using strong text matching.</p>

      <div className="t-label" style={lab}>STATUS</div>
      <div role="table" aria-label="Intelligence status">{[
        ['Intelligence', st.enabled ? 'on' : 'off'],
        ['Model', st.provider ? `${st.provider.profile} · ${st.provider.dims} dims · ${st.provider.locality}` : 'none configured (text matching only)'],
        ['Provider health', st.provider ? (st.breaker.open ? `failing, retry in ${Math.ceil(st.breaker.retryInMs / 1000)} s` : 'healthy') : '—'],
        ['Indexed', `${cov.embedded} of ${cov.items} titles (${pct(cov.embedded, cov.items)})`],
        ['Indexing', st.indexing.running ? 'running' : HELD[st.indexing.held]],
        ['Last pass', st.indexing.lastRunAt ? new Date(st.indexing.lastRunAt).toLocaleString() : 'never'],
        ['Stored taste profiles', String(st.curator.profiles)],
        ...(st.configError ? [['Configuration problem', st.configError]] : []),
      ].map(([k, v]) => <div key={k} role="row" style={{ display: 'grid', gridTemplateColumns: '220px 1fr', padding: '8px 0', borderBottom: '1px solid var(--c-line)', fontSize: 13 }}><span role="rowheader" className="muted">{k}</span><span role="cell">{v}</span></div>)}</div>
      <div style={{ display: 'flex', gap: 8, margin: '12px 0', flexWrap: 'wrap' }}>
        <Key onClick={() => void save({ ...cfg, enabled: !cfg.enabled }, cfg.enabled ? 'Intelligence is off' : 'Intelligence is on')}>{cfg.enabled ? 'Turn off' : 'Turn on'}</Key>
        <Key disabled={!st.configured} onClick={() => void act(reindexNow, 'Checking every title and resuming indexing')}>Resume indexing</Key>
        <Key disabled={!st.configured} onClick={() => void act(async () => { const r = await testProvider(); return r.ok ? (r.data.ok ? { ok: true } : { ok: false, error: r.data.error ?? 'Provider did not answer' }) : r }, 'Provider answered')}>Test provider</Key>
      </div>

      <div className="t-label" style={lab}>RESOURCE GOVERNOR</div>
      <p className="muted" style={{ fontSize: 13, maxWidth: 680, lineHeight: 1.6 }}>Indexing yields to playback and conversions, and pauses when this machine is busy. Searching always falls back to text matching if the model is slow or unavailable.</p>
      <div style={{ display: 'grid', gap: 8, maxWidth: 680 }}>
        {profiles.map((p) => (
          <label key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13 }}>
            <input type="radio" name="hw" checked={g.profile === p.id} onChange={() => void save({ ...cfg, governor: { ...g, profile: p.id as typeof g.profile } }, `Hardware profile: ${p.label}`)} />
            <span><b>{p.label}</b><br /><span className="muted">Batches of {p.batch}, {p.pauseMs} ms between batches, pauses above load {p.maxLoadPerCore} per core. {p.basis}</span></span>
          </label>))}
        <label style={{ display: 'flex', gap: 10, fontSize: 13 }}><input type="checkbox" checked={g.pauseWhenBusy} onChange={(e) => void save({ ...cfg, governor: { ...g, pauseWhenBusy: e.target.checked } }, 'Saved')} />Pause indexing during playback, conversions and heavy load</label>
        <label style={{ display: 'flex', gap: 10, fontSize: 13 }}><input type="checkbox" checked={g.indexingWindow !== null} onChange={(e) => void save({ ...cfg, governor: { ...g, indexingWindow: e.target.checked ? { startMin: 22 * 60, endMin: 6 * 60, utcOffsetMin: -new Date().getTimezoneOffset() } : null } }, e.target.checked ? 'Indexing only runs 10 pm to 6 am' : 'Indexing may run at any time')} />Only index overnight (10 pm to 6 am, this computer's time zone)</label>
      </div>

      <div className="t-label" style={lab}>MODEL VERSIONS</div>
      {!st.candidate && !st.previous && <div className="muted" style={{ fontSize: 13 }}>No second model is being built. To try another model, set a candidate through the settings API; it builds beside the active one and serves nothing until you activate it.</div>}
      {st.candidate && <div style={{ fontSize: 13, margin: '6px 0' }}>Candidate {st.candidate.profile}: {st.candidate.embedded} of {st.candidate.total} titles ({pct(st.candidate.embedded, st.candidate.total)}). <Key disabled={!st.candidate.ready} onClick={() => void act(activateCandidate, 'Candidate model is now active')}>Activate</Key>{!st.candidate.ready && <span className="muted"> Available when complete.</span>}</div>}
      {st.previous && <div style={{ fontSize: 13, margin: '6px 0' }}>Previous model kept: {st.previous.embedded} titles. <Key disabled={!st.previous.rollbackPossible} onClick={() => void act(rollbackModel, 'Rolled back to the previous model')}>Roll back</Key></div>}
      <div style={{ marginTop: 8 }}><Key onClick={() => void act(async () => { const r = await pruneModels(); return r.ok ? { ok: true } : r }, 'Removed stored data of unused models')}>Remove unused model data</Key></div>

      <div className="t-label" style={lab}>THEME REVIEW</div>
      <p className="muted" style={{ fontSize: 13, maxWidth: 680, lineHeight: 1.6 }}>Themes are inferred from titles and descriptions and can be wrong. Weakest first, with the wording each came from. Your decisions are permanent and survive rebuilds.</p>
      <select aria-label="Theme to review" value={theme} onChange={(e) => void review(e.target.value)} style={{ padding: 8, minWidth: 240 }}>
        <option value="">Choose a theme…</option>{themes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      {theme && rows === null && <div className="muted" style={{ marginTop: 8 }}>Reading…</div>}
      {rows && unread > 0 && <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Helix is still reading {unread} titles for this review. Open this theme again in a moment for a complete list.</div>}
      {rows && rows.length === 0 && <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Nothing to review for this theme.</div>}
      {rows && rows.map((r) => (
        <div key={r.mediaItemId} style={{ padding: '10px 0', borderBottom: '1px solid var(--c-line)', maxWidth: 760 }}>
          <b>{r.title}</b> <span className="muted" style={{ fontSize: 12 }}>strength {r.strength.toFixed(2)} · {r.decision}</span>
          {r.evidence.map((e, i) => <blockquote key={i} style={{ margin: '6px 0 0', paddingLeft: 10, borderLeft: '2px solid var(--c-line)', fontSize: 13 }}>{e.snippet}</blockquote>)}
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><Key onClick={() => void decide(r, 'accepted')}>Correct</Key><Key onClick={() => void decide(r, 'rejected')}>Wrong</Key><Key variant="text" onClick={() => void decide(r, 'clear')}>Clear</Key></div>
        </div>))}

      <div className="t-label" style={lab}>QUALIFICATION</div>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.6, maxWidth: 680 }}>Real-model quality: NOT_RUN on this Home (no model admitted). Benchmarks run from the command line on synthetic data and are reported in the release documents, not here, so this screen never shows invented numbers.</div>
    </div>
  )
}
