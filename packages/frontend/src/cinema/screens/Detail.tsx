import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { CaretLeft, Play, ArrowCounterClockwise, BookmarkSimple, Screencast, ShareNetwork } from '@phosphor-icons/react'
import { runLabel, seriesCount, tint, useCinema, useSource, useStage, whereOf } from '../CinemaContext'
import { Key } from '../components/Key'
import { ThreadInline } from './Ambient'
import { EmptyState, LoadingGrid } from '../components/States'
import { CulturalContextPanel, useTitleContext } from './CulturalContextTab'

const TABS = ['Overview', 'Episodes', 'Editions & sources', 'Technical', 'Related', 'Cultural context'] as const
type Tab = (typeof TABS)[number]

export function Detail() {
  const { id } = useParams()
  const s = useSource(); const nav = useNavigate(); const { toast } = useCinema()
  const t = id ? s.title(id) : undefined
  const [tab, setTab] = useState<Tab>('Overview')
  const backLabel = ((useLocation().state as { from?: string } | null)?.from) ?? 'Back'
  const [season, setSeason] = useState(0)
  const [loading, setLoading] = useState(!!id && s.kind === 'helix')
  useEffect(() => { if (!id || !s.ensureTitle) return; let on = true; setLoading(true); void s.ensureTitle(id).finally(() => { if (on) setLoading(false) }); return () => { on = false } }, [id, s.ensureTitle]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (id && tab === 'Related') s.ensureSimilar?.(id) }, [id, tab, s]) // eslint-disable-line react-hooks/exhaustive-deps
  useStage(t?.id)
  // Wave XI-D: only on a real Home, and only when the title has a live link to a published work (otherwise no tab at all).
  const culture = useTitleContext(t?.id, s.kind === 'helix')
  if (!t && loading) return <div style={{ position: 'absolute', inset: '0 0 0 72px', padding: 28 }}><LoadingGrid label="Opening title…" count={4} /></div>
  if (!t) return <div style={{ position: 'absolute', inset: '0 0 0 72px' }}><EmptyState title="That title isn’t here" text="It may have been removed from its library, or a Trusted Home stopped sharing it." action="Back to Library" onAction={() => nav('/library')} /></div>
  const homes = s.homes(); const w = whereOf(t, homes); const p = s.progress(t.id); const inList = s.watchlist().includes(t.id)
  const tabs = TABS.filter((x) => (x !== 'Episodes' || t.seasons) && (x !== 'Cultural context' || !!culture))
  // The real adapter answers from the server (only this member's libraries). The classic heuristic remains for the demo adapter.
  const sim = s.similar?.(t.id)
  const related = sim ? sim.ids.map((i) => s.title(i)).filter((x): x is NonNullable<typeof x> => !!x).slice(0, 12)
    : s.titles().filter((x) => x.id !== t.id && (x.genre === t.genre || x.hue - t.hue < 20 && x.hue - t.hue > -20)).slice(0, 6)
  const eps = t.seasons?.[season] ?? []
  const why = w.down ? `${w.label} isn’t responding. This title stays visible, and Play returns when it answers.` : ''
  return (
    <div data-screen-label="Detail" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg,rgba(5,5,6,.9) 0%,rgba(5,5,6,.4) 50%,transparent 78%),linear-gradient(0deg,rgba(5,5,6,.97) 0%,rgba(5,5,6,.74) 36%,transparent 68%)' }} />
      <Key style={{ position: 'absolute', left: 96, top: 18, minHeight: 34, height: 34, padding: '0 14px 0 10px', fontSize: 13, background: 'rgba(5,5,6,.6)', pointerEvents: 'auto' }} onClick={() => nav(-1)}><CaretLeft aria-hidden />{backLabel}</Key>
      <div style={{ position: 'absolute', left: 96, right: 28, bottom: 22, animation: 'cosUp .45s .05s both' }}>
        <div style={{ maxWidth: 720, pointerEvents: 'auto' }}>
          <div className="t-label" style={{ color: 'var(--c-accent)', letterSpacing: '.14em' }}>{[t.kind === 'series' ? 'SERIES' : 'FILM', t.genre.toUpperCase()].filter(Boolean).join(' · ')}</div>
          <h1 className="t-display" style={{ fontSize: 'clamp(36px,5.6vw,84px)', margin: '10px 0 12px', textWrap: 'balance' as never, fontWeight: 300 }}>{t.title}</h1>
          <div style={{ fontSize: 14, display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
            {!!t.year && <span>{t.year}</span>}{t.genre && <span>{t.genre}</span>}<span>{t.kind === 'series' ? seriesCount(t) : runLabel(t.runtimeMin)}</span>{t.country && <span>{t.country}</span>}{t.quality && <span className="chip">{t.quality}</span>}
            <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: w.dot }} />{w.label}</span></div>
          {p && p.state !== 'watched' && <div style={{ marginTop: 16, maxWidth: 420 }}><ThreadInline p={p} /></div>}
          {why && <div role="status" style={{ marginTop: 14, fontSize: 14, color: 'var(--c-attn)', maxWidth: 520, lineHeight: 1.45 }}>{why}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <Key variant="primary" disabled={w.down} style={{ height: 48, padding: '0 24px 0 18px', fontSize: 15 }} onClick={() => nav(`/watch/${t.id}`)}><Play weight="fill" size={16} aria-hidden />{w.down ? 'Unreachable' : p && p.state !== 'watched' ? `Resume · ${p.minutesLeft} min left` : 'Play'}</Key>
            {p && p.state !== 'watched' && <Key style={{ height: 48 }} onClick={() => nav(`/watch/${t.id}?from=start`)}><ArrowCounterClockwise aria-hidden />Start over</Key>}
            <Key pressed={inList} style={{ height: 48 }} onClick={() => { s.toggleWatchlist(t.id); toast(inList ? 'Removed from Watchlist' : 'Added to Watchlist') }}><BookmarkSimple weight={inList ? 'fill' : 'regular'} aria-hidden />{inList ? 'In Watchlist' : 'Watchlist'}</Key>
            {s.discovery?.().constellations && <Key style={{ height: 48 }} onClick={() => nav(`/constellation?focus=title:${t.id}`, { state: { from: t.title } })}><ShareNetwork aria-hidden />Constellation</Key>}
            <Key variant="icon" aria-label="Play on another device" title="Helix Connect" style={{ width: 48, height: 48 }} onClick={() => nav('/connect-devices')}><Screencast size={19} aria-hidden /></Key>
          </div>
        </div>
        <div role="tablist" aria-label="Title sections" style={{ display: 'flex', gap: 2, marginTop: 22, borderBottom: '1px solid var(--c-line)', pointerEvents: 'auto', overflowX: 'auto', scrollbarWidth: 'none' }}>
          {tabs.map((x) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)} style={{ flex: 'none', height: 44, padding: '0 14px', border: 0, background: 'none', color: tab === x ? 'var(--c-text)' : 'var(--c-muted)', font: '600 13px var(--font)', borderBottom: `2px solid ${tab === x ? 'var(--c-accent)' : 'transparent'}`, marginBottom: -1 }}>{x}</button>)}
        </div>
        {/* A scrolling panel must be reachable by keyboard (axe scrollable-region-focusable): it is the tab panel itself. */}
        <div role="tabpanel" aria-label={tab} tabIndex={0} style={{ height: 'clamp(130px,24vh,196px)', paddingTop: 16, overflow: 'auto', pointerEvents: 'auto' }}>
          {tab === 'Overview' && <div style={{ display: 'flex', gap: 48, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 360px', maxWidth: 560 }}><div style={{ fontSize: 15, lineHeight: 1.55 }}>{t.synopsis}</div><div className="muted" style={{ fontSize: 13, marginTop: 10 }}>{[t.director, t.country].filter(Boolean).join(' · ')}</div></div>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignContent: 'flex-start' }}>{t.cast.map((c) => (
              <div key={c.name} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <div aria-hidden style={{ width: 44, height: 44, borderRadius: 2, background: 'var(--c-fill)', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '600 13px var(--font)', color: 'var(--c-muted)', flex: 'none' }}>{c.name.split(' ').map((x) => x[0]).join('').slice(0, 2)}</div>
                <div><div style={{ font: '600 13px var(--font)' }}>{c.name}</div><div className="muted" style={{ fontSize: 12 }}>{c.role}</div></div></div>))}</div></div>}
          {tab === 'Episodes' && t.seasons && <div>
            {t.seasons.length > 1 && <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>{t.seasons.map((_, i) => <button key={i} onClick={() => setSeason(i)} aria-pressed={season === i} style={{ height: 28, padding: '0 10px', border: `1px solid ${season === i ? 'var(--c-accent)' : 'var(--c-line)'}`, borderRadius: 2, background: season === i ? 'rgba(217,209,193,.12)' : 'none', color: season === i ? 'var(--c-accent)' : 'var(--c-muted)', font: '600 11px var(--font)', letterSpacing: '.08em' }}>SEASON {i + 1}</button>)}</div>}
            <div style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: 3 }}>{eps.map((e) => { const cur = p?.episode?.season === e.season && p.episode.number === e.number; const seen = e.watched ?? (!!p?.episode && (e.season < p.episode.season || (e.season === p.episode.season && e.number < p.episode.number))); return (
              <button key={e.number} onClick={() => nav(`/watch/${t.id}?ep=${e.season}-${e.number}`)} disabled={w.down} style={{ flex: 'none', width: 208, padding: 0, border: 0, background: 'none', textAlign: 'left', opacity: w.down ? .5 : 1 }}>
                <div style={{ position: 'relative', aspectRatio: '16/9', borderRadius: 2, overflow: 'hidden', background: tint(t.hue), outline: cur ? '2px solid var(--c-accent)' : 'none', outlineOffset: 2 }}>
                  <div style={{ position: 'absolute', inset: 0, background: `url('${t.art.thumb}') center/cover`, opacity: .55 }} />
                  <span className="muted" style={{ position: 'absolute', left: 8, bottom: 6, font: '600 11px var(--font)' }}>S{e.season} · E{e.number}</span></div>
                <div style={{ font: '600 13px var(--font)', marginTop: 8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.number}. {e.title}</div>
                <div className="muted" style={{ fontSize: 12 }}>{cur ? `${p?.minutesLeft} min left · Resume` : seen ? 'Watched' : e.runtimeMin ? `${e.runtimeMin} min` : ''}</div></button>) })}</div></div>}
          {tab === 'Editions & sources' && <div style={{ maxWidth: 760 }}>
            {(t.editions ?? [{ name: 'Standard', spec: `${t.quality} · ${t.runtimeMin} min` }]).map((ed) => t.sources.map((sid) => { const h = homes.find((x) => x.id === sid); return (
              <div key={ed.name + sid} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px,1.2fr) minmax(120px,1fr) minmax(140px,1.4fr) auto', gap: 14, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,.06)', fontSize: 14 }}>
                <span style={{ fontWeight: 600 }}>{ed.name}</span><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="dot" style={{ background: h && !h.reachable ? 'var(--c-attn)' : sid === 'home' ? 'var(--c-ok)' : 'var(--c-remote)' }} />{h?.name ?? 'This Home'}</span>
                <span className="muted" style={{ fontSize: 12 }}>{ed.spec}</span><span className="muted" style={{ fontSize: 12, color: h && !h.reachable ? 'var(--c-attn)' : undefined }}>{h && !h.reachable ? 'Not responding' : 'Available'}</span></div>) }))}
            <div className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.5 }}>Helix only moves between copies of the same cut. A different edition is always your choice.</div></div>}
          {tab === 'Technical' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '14px 32px', maxWidth: 900 }}>
            {[['VIDEO', t.quality], ['AUDIO', t.audio], ['RUNTIME', `${t.runtimeMin} min`], ['CONTAINER', 'Matroska'], ['SOURCE', w.label]].map(([k, v]) => <div key={k}><div className="t-label" style={{ fontSize: 10 }}>{k}</div><div style={{ fontSize: 14, marginTop: 4, fontFamily: k === 'CONTAINER' ? 'var(--mono)' : undefined }}>{v}</div></div>)}</div>}
          {tab === 'Cultural context' && culture && <CulturalContextPanel d={culture} />}
          {tab === 'Related' && !!sim && <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{sim.method === 'meaning' ? 'Similar by meaning · inferred from descriptions' : 'Similar by shared genres and credits · from catalogue facts'}</div>}
          {tab === 'Related' && !!sim && !related.length && <div className="muted" style={{ fontSize: 13 }}>Nothing similar was found in the libraries you can see.</div>}
          {tab === 'Related' && <div style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: 3 }}>{related.map((r) => (
            <button key={r.id} onClick={() => nav(`/title/${r.id}`, { replace: true })} style={{ flex: 'none', width: 208, padding: 0, border: 0, background: 'none', textAlign: 'left' }}>
              <div style={{ aspectRatio: '16/9', borderRadius: 2, background: `${tint(r.hue)} url('${r.art.thumb}') center/cover` }} /><div style={{ font: '600 13px var(--font)', marginTop: 8 }}>{r.title}</div><div className="muted" style={{ fontSize: 12 }}>{r.year} · {r.genre}</div></button>))}</div>}
        </div>
      </div>
    </div>)
}
