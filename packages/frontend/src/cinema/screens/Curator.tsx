import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSource, useStage, useCinema } from '../CinemaContext'
import { Key } from '../components/Key'
import { EmptyState, LoadingGrid } from '../components/States'
import { getCulturalPreferences, setCulturalPreferences } from '../../api/culturalMember'
import { useCulturalHome } from './Pathways'
import { buildProgramme, getCurator, getCuratorProfile, getDiscoveryThemesLite, resetCuratorProfile, saveProgramme, setCuratorConsent, type CuratorData, type Pick, type ProfileSummary, type ProgrammeData } from '../../api/curator'

const page: React.CSSProperties = { position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.9)', overflow: 'auto', padding: '22px 28px 60px', animation: 'cosIn .3s both' }

export function reasonText(p: Pick): string {
  const r = p.reason
  const watched = (r.kind === 'theme' || r.kind === 'creator') && r.becauseTitles.length ? ` You watched ${r.becauseTitles.map((t) => t.title).join(' and ')}.` : ''
  if (r.kind === 'theme') return `Matches a theme you return to: ${r.themeLabel}.${watched}`
  if (r.kind === 'creator') return `From ${r.name}, whose work you have watched.${watched}`
  if (r.kind === 'genre') return `Fits the ${r.genre} you often watch.`
  return `Added ${r.addedDaysAgo} days ago and never started. Matches ${r.matched}.`
}
const NOTICE: Record<string, string> = {
  consent_off: 'Helix is not using your viewing history. These are starting points from your library. Turn on personal suggestions to get picks tuned to you.',
  no_history_yet: 'You have not watched enough yet for personal picks. These are starting points from your library.',
  index_warming: 'Helix is still reading part of your library. Suggestions may improve shortly.',
  nothing_to_suggest: 'Nothing to suggest yet.',
}

export function Curator() {
  const s = useSource(); const nav = useNavigate(); const { toast } = useCinema()
  const enabled = s.discovery?.().curator === true
  const [data, setData] = useState<CuratorData | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading')
  const [profile, setProfile] = useState<ProfileSummary | null>(null)
  const [themes, setThemes] = useState<Array<{ id: string; label: string }>>([])
  const [prog, setProg] = useState<ProgrammeData | null>(null)
  const [theme, setTheme] = useState(''); const [minutes, setMinutes] = useState(300)
  const [busy, setBusy] = useState(false)
  // Wave XI-E: the member's own switch for published cultural context (shown only when the Home offers it).
  const culture = useCulturalHome(enabled && s.kind === 'helix')
  const [useCulture, setUseCulture] = useState<boolean | null>(null)
  useEffect(() => { if (!culture) { setUseCulture(null); return } void getCulturalPreferences().then((r) => setUseCulture(r.ok ? r.data.useInSuggestions : null)) }, [culture])
  useStage(undefined)

  const load = () => {
    setState('loading')
    void getCurator().then((r) => { if (r.ok) { setData(r.data); setState('ok') } else setState('failed') })
    void getCuratorProfile().then((r) => setProfile(r.ok ? r.data.profile : null))
  }
  useEffect(() => { if (enabled) { load(); void getDiscoveryThemesLite().then((r) => { if (r.ok) setThemes(r.data.themes) }) } }, [enabled])

  if (!enabled) return <div data-screen-label="Curator" style={{ ...page, overflow: 'hidden' }}><EmptyState title="Personal Curator is off" text="An administrator has not turned on Helix Intelligence for this Home. Your library and watchlist work as before." action="Back" onAction={() => nav(-1)} /></div>
  if (state === 'loading' && !data) return <div style={page}><LoadingGrid label="Thinking about your library…" count={4} /></div>
  if (state === 'failed' || !data) return <div style={page}><EmptyState title="Suggestions couldn’t load" text="The Home didn’t answer. Nothing was guessed in its place." action="Try again" onAction={load} /></div>

  const card = (id: string) => data.items.find((c) => c.id === id)
  const toggle = async (on: boolean) => { setBusy(true); const r = await setCuratorConsent(on); setBusy(false); if (r.ok) { toast(on ? 'Personal suggestions are on' : 'Personal suggestions are off and what Helix learned was deleted'); load() } else toast('That didn’t save') }
  const reset = async () => { setBusy(true); const r = await resetCuratorProfile(); setBusy(false); toast(r.ok ? 'Forgot what Helix had learned' : 'That didn’t work'); load() }
  const row = (p: Pick) => { const c = card(p.mediaItemId); if (!c) return null; return (
    <li key={p.mediaItemId} style={{ borderBottom: '1px solid rgba(255,255,255,.06)', padding: '10px 0' }}>
      <button onClick={() => nav(`/title/${c.id}`, { state: { from: 'Curator' } })} style={{ border: 0, background: 'none', color: 'var(--c-text)', textAlign: 'left', padding: 0, font: '500 16px var(--font)' }}>{c.title}{c.year ? <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{c.year}</span> : null}</button>
      <div style={{ fontSize: 13, lineHeight: 1.5, marginTop: 4 }}><span className="chip" style={{ fontSize: 10, marginRight: 8 }}>{p.truth === 'fact' ? 'FACT' : 'INFERRED'}</span>{reasonText(p)}</div>
      {p.published?.map((r) => <div key={r.entityId} style={{ fontSize: 13, lineHeight: 1.5, marginTop: 2 }}><span className="chip" style={{ fontSize: 10, marginRight: 8 }}>PUBLISHED</span>{r.text}{data.publishedBy ? <span className="muted" style={{ fontSize: 12 }}> · {data.publishedBy.name}</span> : null}</div>)}
      {p.evidence.length > 0 && <details style={{ marginTop: 4 }}><summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>Why Helix thinks so</summary>{p.evidence.map((e, i) => <blockquote key={i} style={{ margin: '6px 0 0', paddingLeft: 10, borderLeft: '2px solid var(--c-line)', fontSize: 13 }}>{e.snippet}</blockquote>)}<div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Inferred from the wording above. It can be wrong.</div></details>}
    </li>) }

  return (
    <div data-screen-label="Curator" style={page}>
      <h1 className="t-title" style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Personal Curator</h1>
      <section aria-label="Your privacy" className="panel" style={{ margin: '16px 0 22px', padding: '14px 16px', maxWidth: 720 }}>
        <div className="t-label">{data.consent ? 'PERSONAL SUGGESTIONS ARE ON' : 'PERSONAL SUGGESTIONS ARE OFF'}</div>
        <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: '8px 0 12px' }}>{data.consent
          ? 'Helix uses what you have watched and saved on this Home to weigh themes, genres and creators. It stores only those weights, privately, never the titles. Nobody else sees them, including administrators. You can reset or turn this off at any time and it is deleted.'
          : 'When on, Helix uses what you have watched and saved on this Home to suggest what to watch next. It stores only weights for themes, genres and creators, privately. It is off until you turn it on.'}</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Key variant={data.consent ? 'default' : 'primary'} disabled={busy} onClick={() => void toggle(!data.consent)}>{data.consent ? 'Turn off and delete' : 'Turn on personal suggestions'}</Key>
          {data.consent && <Key disabled={busy} onClick={() => void reset()}>Reset what Helix learned</Key>}
        </div>
        {data.consent && profile && <div className="muted" style={{ fontSize: 13, marginTop: 12, lineHeight: 1.5 }}>Based on {profile.basedOnTitles} titles. Leaning towards: {[...profile.themes.slice(0, 3).map((t) => t.label), ...profile.genres.slice(0, 2).map((g) => g.name)].join(', ') || 'nothing yet'}.</div>}
      </section>
      {culture && useCulture !== null && <section aria-label="Published context" className="panel" style={{ margin: '0 0 22px', padding: '12px 16px', maxWidth: 720 }}>
        <div className="t-label">{useCulture ? `USING ${culture.attribution.producerName.toUpperCase()}’S PUBLISHED CONTEXT` : 'PUBLISHED CONTEXT IS OFF'}</div>
        <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: '8px 0 10px' }}>Adds labelled lines such as eras and currents from {culture.attribution.producerName} to suggestions Helix already made. It never changes which titles are suggested, and nothing about you is sent anywhere.</p>
        <Key disabled={busy} onClick={() => { setBusy(true); void setCulturalPreferences(!useCulture).then((r) => { setBusy(false); if (r.ok) { setUseCulture(r.data.useInSuggestions); load() } else toast('That didn’t save') }) }}>{useCulture ? 'Turn off published context' : 'Use published context in suggestions'}</Key>
      </section>}
      {data.notices.map((n) => <div key={n} role="status" className="muted" style={{ fontSize: 13, margin: '0 0 12px', maxWidth: 640, lineHeight: 1.5 }}>{NOTICE[n]}</div>)}

      {data.picks.length > 0 && <section aria-label="Picks"><div className="t-label">{data.basis === 'history' ? 'FOR YOU' : 'FROM YOUR LIBRARY'}</div><ul style={{ listStyle: 'none', margin: '8px 0 24px', padding: 0, maxWidth: 760 }}>{data.picks.map(row)}</ul></section>}
      {data.overlooked.length > 0 && <section aria-label="Overlooked"><div className="t-label">OVERLOOKED</div><ul style={{ listStyle: 'none', margin: '8px 0 24px', padding: 0, maxWidth: 760 }}>{data.overlooked.map(row)}</ul></section>}

      <section aria-label="Viewing programme" style={{ maxWidth: 760 }}>
        <div className="t-label">A VIEWING PROGRAMME</div>
        <p className="muted" style={{ fontSize: 13, margin: '6px 0 10px' }}>A short evening on one theme: a few films that fit your time, shortest first.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="muted" style={{ fontSize: 13 }}>Theme <select value={theme} onChange={(e) => setTheme(e.target.value)} style={{ marginLeft: 6, height: 34, background: 'var(--c-panel)', color: 'var(--c-text)', border: '1px solid var(--c-line)' }}><option value="">{data.consent ? 'Your favourite' : 'Most common'}</option>{themes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
          <label className="muted" style={{ fontSize: 13 }}>Time <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} style={{ marginLeft: 6, height: 34, background: 'var(--c-panel)', color: 'var(--c-text)', border: '1px solid var(--c-line)' }}>{[120, 180, 240, 300, 420].map((m) => <option key={m} value={m}>{m / 60} h</option>)}</select></label>
          <Key variant="primary" disabled={busy} onClick={() => { setBusy(true); void buildProgramme({ ...(theme ? { themeId: theme } : {}), minutes }).then((r) => { setBusy(false); if (r.ok) setProg(r.data); else toast('Couldn’t build a programme') }) }}>Build programme</Key>
        </div>
        {prog && <div style={{ marginTop: 14 }} aria-live="polite">
          {prog.notices.includes('not_enough_titles') ? <div className="muted" style={{ fontSize: 14 }}>Not enough matching films fit that time. Try a longer evening or another theme.</div> : <>
            <div style={{ font: '600 15px var(--font)' }}>{prog.themeLabel} · {prog.totalMinutes} min</div>
            <ol style={{ margin: '8px 0', paddingLeft: 20 }}>{prog.items.map((i) => { const c = prog.cards.find((x) => x.id === i.mediaItemId); return c ? <li key={i.mediaItemId} style={{ margin: '4px 0', fontSize: 14 }}><button onClick={() => nav(`/title/${c.id}`, { state: { from: 'Curator' } })} style={{ border: 0, background: 'none', color: 'var(--c-text)', padding: 0, font: '500 14px var(--font)' }}>{c.title}</button> <span className="muted">{i.minutes} min</span></li> : null })}</ol>
            <Key onClick={() => { void saveProgramme(`${prog.themeLabel} evening`, prog.items.map((i) => i.mediaItemId)).then((ok) => toast(ok ? 'Saved as a private collection' : 'Couldn’t save it')) }}>Save as a collection</Key></>}
        </div>}
      </section>
    </div>)
}
