import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Play, BookmarkSimple, MagnifyingGlass, Books } from '@phosphor-icons/react'
import { runLabel, seriesCount, tint, useCinema, useSource, useStage, whereOf } from '../CinemaContext'
import { Key } from '../components/Key'
import { LoadingGrid, EmptyState } from '../components/States'

type Depth = 'immersive' | 'browse' | 'programme'
const DEPTHS: Array<[Depth, string]> = [['immersive', 'IMMERSIVE'], ['browse', 'BROWSE'], ['programme', 'PROGRAMME']]

export function Ambient() {
  const s = useSource()
  const nav = useNavigate()
  const { toast } = useCinema()
  const [params, setParams] = useSearchParams()
  const depth = (params.get('depth') as Depth) || 'browse'
  const setDepth = (d: Depth) => setParams(d === 'browse' ? {} : { depth: d }, { replace: true })
  const [lane, setLane] = useState(0)
  const [idx, setIdx] = useState(0)
  const reel = useRef<HTMLDivElement>(null)
  const hs = s.homeState()
  const lanes = s.lanes().filter((l) => l.titleIds.length)
  const ids = lanes[Math.min(lane, lanes.length - 1)]?.titleIds ?? []
  const cur = hs === 'empty' ? undefined : s.title(ids[Math.min(idx, ids.length - 1)])
  useStage(cur?.id)
  const homes = s.homes()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || document.querySelector('[role=alertdialog]')) return
      const n = ids.length, L = lanes.length
      const vert = depth === 'programme'
      const step = (d: number) => setIdx((i) => (i + d + n) % n)
      const lanef = (d: number) => { setLane((l) => (l + d + L) % L); setIdx(0) }
      if (e.key === 'ArrowRight') { e.preventDefault(); vert ? lanef(1) : step(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); vert ? lanef(-1) : step(-1) }
      else if (e.key === 'ArrowDown') { e.preventDefault(); vert ? step(1) : lanef(1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); vert ? step(-1) : lanef(-1) }
      else if (e.key === 'Enter' && cur && t.tagName !== 'BUTTON') nav(`/title/${cur.id}`)
      else if (e.key === ' ' && cur && t.tagName !== 'BUTTON') { e.preventDefault(); nav(`/watch/${cur.id}`) }
      else if (e.key === 'Escape' && depth !== 'browse') setDepth('browse')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    const el = reel.current; if (!el) return
    const w = 224 + 12
    el.scrollLeft = Math.max(0, idx * w - (el.clientWidth - 304) / 2)
  }, [idx, lane])

  const imm = depth === 'immersive'
  const prog = cur ? s.progress(cur.id) : undefined
  const where = cur ? whereOf(cur, homes) : undefined
  const inList = cur ? s.watchlist().includes(cur.id) : false
  const sizeTitle = depth === 'browse' ? 'clamp(44px,6vw,84px)' : imm ? 'clamp(56px,8vw,112px)' : 'clamp(40px,4.4vw,64px)'

  if (hs === 'loading') return <div style={{ position: 'absolute', inset: '0 0 0 72px', padding: '28px' }}><LoadingGrid /></div>
  if (hs === 'empty' || !cur) return <div style={{ position: 'absolute', inset: '0 0 0 72px' }}><EmptyState title="Nothing here yet" text="Add a library in Helix Control, or ask a Trusted Home to share one. New titles appear here as they are scanned." action="Open Trusted Homes" onAction={() => nav('/homes')} /></div>

  return (
    <div data-screen-label="Ambient" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg,rgba(5,5,6,.9) 0%,rgba(5,5,6,.62) 30%,rgba(5,5,6,.2) 54%,transparent 72%),linear-gradient(0deg,rgba(5,5,6,' + (depth === 'browse' ? .95 : .86) + ') 0%,rgba(5,5,6,.8) 38%,transparent 66%),linear-gradient(180deg,rgba(5,5,6,.66),transparent 16%)' }} />
      <div style={{ position: 'absolute', left: imm ? 28 : 96, right: 28, top: 18, display: 'flex', alignItems: 'center', gap: 10, pointerEvents: 'auto' }}>
        <span className="t-label">{(s.kind === 'demo' ? new Date(2026, 11, 1, 20, 14) : new Date()).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).toUpperCase().replace(',', ' ·')}</span>
        <span style={{ flex: 1 }} />
        <div role="tablist" aria-label="Ambient depth" style={{ display: 'flex', border: '1px solid var(--c-line)', borderRadius: 2, background: 'rgba(5,5,6,.6)' }}>
          {DEPTHS.map(([d, l]) => <button key={d} role="tab" aria-selected={depth === d} onClick={() => setDepth(d)}
            style={{ height: 32, padding: '0 12px', border: 0, borderRadius: 1, background: depth === d ? 'var(--c-text)' : 'none', color: depth === d ? 'var(--c-on-accent)' : 'var(--c-muted)', font: '600 11px var(--font)', letterSpacing: '.08em' }}>{l}</button>)}
        </div>
        <Key style={{ minHeight: 34, height: 34, padding: '0 12px', fontSize: 13 }} onClick={() => nav('/library')}><Books size={15} aria-hidden />Library</Key>
        <Key variant="text" style={{ minHeight: 34, height: 34, padding: '0 12px', fontSize: 13, border: '1px solid var(--c-line)', background: 'rgba(5,5,6,.6)' }} onClick={() => nav('/search')}><MagnifyingGlass size={15} aria-hidden />Search<span className="chip" style={{ font: '500 11px var(--font)', lineHeight: 'normal', padding: '1px 5px' }}>/</span></Key>
      </div>
      {hs === 'degraded' && <div role="status" className="banner" style={{ position: 'absolute', left: 96, top: 66, pointerEvents: 'auto' }}><span className="dot" style={{ background: 'var(--c-attn)' }} />Okafor Home isn’t responding. Its titles are shown but can’t be played right now.</div>}

      <div style={{ position: 'absolute', left: imm ? 28 : 96, bottom: depth === 'browse' ? 330 : imm ? 56 : 90, width: `min(620px,calc(100% - ${depth === 'programme' ? 560 : 124}px))`, pointerEvents: 'auto', transition: 'bottom .45s var(--ease)' }}>
        {!imm && <div style={{ font: '600 11px var(--font)', letterSpacing: '.14em', color: 'var(--c-accent)', textTransform: 'uppercase' }}>{lanes[lane]?.label}</div>}
        <div className="t-display" style={{ fontSize: sizeTitle, margin: '12px 0 14px', textWrap: 'balance' as never }}>{cur.title}</div>
        <div style={{ fontSize: 14, display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
          {!!cur.year && <span>{cur.year}</span>}{cur.genre && <span>{cur.genre}</span>}<span>{cur.kind === 'series' ? seriesCount(cur) : runLabel(cur.runtimeMin)}</span>{cur.quality && <span className="chip">{cur.quality}</span>}
          <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: where!.dot }} />{where!.label}{where!.down ? ' · not responding' : ''}</span>
        </div>
        {depth !== 'programme' && <div className="muted" style={{ fontSize: 15, lineHeight: 1.5, marginTop: 12, maxWidth: 520 }}>{cur.synopsis}</div>}
        {prog && prog.state !== 'watched' && <div style={{ marginTop: 16, maxWidth: 380 }}><ThreadInline p={prog} /></div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 20, flexWrap: 'wrap' }}>
          <Key variant="primary" style={{ height: 46, padding: '0 22px 0 18px' }} disabled={where!.down} onClick={() => nav(`/watch/${cur.id}`)}>
            <Play weight="fill" size={16} aria-hidden />{where!.down ? 'Unreachable' : prog && prog.state !== 'watched' ? `Resume · ${prog.minutesLeft} min left` : 'Play'}</Key>
          <Key onClick={() => nav(`/title/${cur.id}`, { state: { from: 'Ambient' } })} style={{ height: 46 }}>{cur.kind === 'series' ? 'Open series' : 'Details'}</Key>
          <Key variant="icon" pressed={inList} aria-label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} style={{ height: 46 }}
            onClick={() => { s.toggleWatchlist(cur.id); toast(inList ? 'Removed from Watchlist' : 'Added to Watchlist') }}><BookmarkSimple size={19} weight={inList ? 'fill' : 'regular'} aria-hidden /></Key>
        </div>
      </div>

      {depth === 'browse' && (
        <div style={{ position: 'absolute', left: 96, right: 0, bottom: 0, pointerEvents: 'auto', animation: 'cosUp .35s both' }}>
          <div role="tablist" aria-label="Shelves" style={{ display: 'flex', alignItems: 'center', gap: 2, paddingRight: 28, borderBottom: '1px solid var(--c-line)', overflowX: 'auto', scrollbarWidth: 'none' }}>
            {lanes.map((l, i) => <button key={l.id} role="tab" aria-selected={i === lane} onClick={() => { setLane(i); setIdx(0) }}
              style={{ flex: 'none', height: 36, padding: '0 14px 0 0', marginRight: 14, border: 0, borderBottom: `2px solid ${i === lane ? 'var(--c-accent)' : 'transparent'}`, marginBottom: -1, background: 'none', color: i === lane ? 'var(--c-text)' : 'var(--c-muted)', font: '600 11px var(--font)', letterSpacing: '.1em', whiteSpace: 'nowrap', textTransform: 'uppercase' }}>
              {l.label} <span className="dim">{String(l.titleIds.length).padStart(2, '0')}</span></button>)}
            <span style={{ flex: 1 }} /><span className="t-label dim" style={{ whiteSpace: 'nowrap' }}>{String(idx + 1).padStart(2, '0')} / {String(ids.length).padStart(2, '0')}</span>
          </div>
          <div ref={reel} style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '16px 28px 18px 4px', scrollbarWidth: 'none' }}>
            {ids.map((id, i) => { const t = s.title(id)!; const p = s.progress(id); const w = whereOf(t, homes); const sel = i === idx
              return (
                <button key={id} onClick={() => (sel ? nav(`/title/${id}`) : setIdx(i))} aria-label={`${t.title}${sel ? ', selected' : ''}`} style={{ flex: 'none', width: sel ? 304 : 224, padding: 0, border: 0, background: 'none', textAlign: 'left', opacity: sel ? 1 : .74, transition: 'opacity .25s, width .3s var(--ease)' }}>
                  <div style={{ position: 'relative', aspectRatio: '16/9', borderRadius: 2, overflow: 'hidden', background: tint(t.hue), outline: sel ? '2px solid var(--c-accent)' : 'none', outlineOffset: 3 }}>
                    <div style={{ position: 'absolute', inset: 0, background: `url('${t.art.thumb}') center/cover` }} />
                    {p && p.state !== 'watched' && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(0,0,0,.6)' }}><div style={{ height: '100%', background: 'var(--c-accent)', width: `${p.fraction * 100}%` }} /></div>}
                  </div>
                  <div style={{ font: '600 13px var(--font)', marginTop: 9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</div>
                  <div className="muted" style={{ font: '500 11px var(--font)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{w.down ? 'Not responding' : p ? leftLabel(t, p) : [t.genre, t.year || ''].filter(Boolean).join(' · ')}</div>
                </button>) })}
          </div>
          {lanes[lane + 1] && (
            <button onClick={() => { setLane(lane + 1); setIdx(0) }} aria-label={`Next shelf: ${lanes[lane + 1].label}`} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, height: 58, overflow: 'hidden', padding: '0 28px 0 4px', width: '100%', border: 0, borderTop: '1px solid var(--c-line)', background: 'none', opacity: .5, textAlign: 'left' }}>
              <span className="t-label" style={{ flex: 'none', width: 150, paddingTop: 12, fontSize: 10 }}>↓ {lanes[lane + 1].label}</span>
              {lanes[lane + 1].titleIds.slice(0, 7).map((id) => <span key={id} style={{ flex: 'none', width: 176, height: 99, marginTop: 10, borderRadius: 2, background: `${tint(s.title(id)!.hue)} url('${s.title(id)!.art.thumb}') center/cover` }} />)}
            </button>)}
        </div>)}

      {window.innerWidth >= 1180 && <div className="t-label dim" style={{ position: 'absolute', right: 28, bottom: imm ? 20 : depth === 'browse' ? 296 : 20, whiteSpace: 'nowrap' }}>{imm ? '← → BROWSE · ESC EXIT IMMERSIVE' : depth === 'programme' ? '↑ ↓ TITLE · ← → SHELF · ENTER DETAILS · SPACE PLAY' : '← → TITLE · ↑ ↓ SHELF · ENTER DETAILS · SPACE PLAY'}</div>}
      {depth === 'programme' && (
        <div style={{ position: 'absolute', right: 0, top: 64, bottom: 0, width: 520, padding: '0 28px 40px 20px', background: 'linear-gradient(270deg,rgba(5,5,6,.9) 70%,transparent)', display: 'flex', flexDirection: 'column', justifyContent: 'center', animation: 'cosUp .35s both' }}>
          <div style={{ pointerEvents: 'auto', maxHeight: '100%', overflow: 'auto', scrollbarWidth: 'none' }}>
            {lanes.map((l, li) => (
              <div key={l.id}>
                <button onClick={() => { setLane(li); setIdx(0) }} style={{ display: 'flex', alignItems: 'baseline', gap: 10, width: '100%', height: 34, padding: '0 10px', border: 0, borderTop: `1px solid ${li === lane ? 'var(--c-accent)' : 'var(--c-line)'}`, background: 'none', color: li === lane ? 'var(--c-accent)' : 'var(--c-muted)', font: '600 11px var(--font)', letterSpacing: '.12em', textAlign: 'left', textTransform: 'uppercase' }}>
                  <span style={{ flex: 1 }}>{l.label}</span><span className="dim">{l.titleIds.length}</span></button>
                {li === lane && l.titleIds.map((id, i) => { const t = s.title(id)!; const p = s.progress(id)
                  return (
                    <button key={id} onClick={() => (i === idx ? nav(`/title/${id}`) : setIdx(i))} style={{ display: 'flex', gap: 12, alignItems: 'center', width: '100%', padding: '7px 10px', border: 0, background: i === idx ? 'rgba(255,255,255,.07)' : 'none', borderRadius: 2, textAlign: 'left' }}>
                      <span className="dim" style={{ flex: 'none', width: 18, font: '500 11px var(--font)' }}>{i + 1}</span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', font: `${i === idx ? 600 : 400} 15px/1.25 var(--font)`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</span>
                        <span className="muted" style={{ display: 'block', font: '500 11px var(--font)', marginTop: 2 }}>{[t.year || '', t.genre, runLabel(t.runtimeMin, t.kind === 'series')].filter(Boolean).join(' · ')}</span>
                        {p && p.state !== 'watched' && <span style={{ display: 'block', position: 'relative', height: 2, background: 'rgba(255,255,255,.2)', marginTop: 6 }}><span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${p.fraction * 100}%`, background: 'var(--c-accent)' }} /></span>}
                      </span>
                    </button>) })}
              </div>))}
          </div>
        </div>)}
    </div>)
}

export function leftLabel(t: { seasons?: unknown }, p?: { episode?: { season: number; number: number }; minutesLeft: number; state: string }) {
  if (!p) return ''
  if (p.state === 'watched') return 'Watched'
  return `${p.episode ? `S${p.episode.season} E${p.episode.number} · ` : ''}${p.minutesLeft} min left`
}

export function ThreadInline({ p }: { p: NonNullable<ReturnType<ReturnType<typeof useSource>['progress']>> }) {
  const pct = p.fraction * 100
  const words = p.state === 'waiting' ? 'Waiting to sync' : p.state === 'two-places' ? 'Two places · you choose' : p.state === 'on-device' ? `${p.minutesLeft} min left · on device` : `${p.minutesLeft} min left`
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${Math.round(pct)} percent, ${words}`}>
      <div style={{ flex: 1, position: 'relative', height: 2, background: 'rgba(255,255,255,.24)' }}>
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, background: p.state === 'waiting' ? 'repeating-linear-gradient(90deg,var(--c-accent) 0 6px,transparent 6px 10px)' : 'var(--c-accent)' }} />
        <div style={{ position: 'absolute', left: `${pct}%`, top: -4, width: p.state === 'on-device' || p.state === 'waiting' ? 10 : 2, height: 10, marginLeft: p.state === 'on-device' || p.state === 'waiting' ? -5 : -1, background: p.state === 'on-device' || p.state === 'waiting' ? 'var(--c-bg)' : 'var(--c-accent)', border: p.state === 'on-device' || p.state === 'waiting' ? '2px solid var(--c-accent)' : 'none' }} />
        {p.state === 'two-places' && p.secondFraction != null && <div style={{ position: 'absolute', left: `${p.secondFraction * 100}%`, top: -4, width: 10, height: 10, marginLeft: -5, border: '2px solid var(--c-attn)', background: 'var(--c-bg)' }} />}
      </div>
      <span className="thread-words" style={{ color: p.state === 'two-places' ? 'var(--c-attn)' : undefined }}>{words}</span>
    </div>)
}
