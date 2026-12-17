import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MagnifyingGlass, CaretRight, SquaresFour, Rows, List as ListIcon, X, Play, Plus, Check, DownloadSimple, CaretDown, CaretUp, CaretLeft } from '@phosphor-icons/react'
import { runLabel, seriesCount, tint, useCinema, useSource, useStage, whereOf } from '../CinemaContext'
import { Key } from '../components/Key'
import { Poster, SectionLabel } from '../components/Tiles'
import { EmptyState, LoadingGrid } from '../components/States'
import { Thread } from '../components/Thread'
import type { CinemaTitle, Collection, LibraryQuery, SearchUnderstanding } from '../data/types'
import { NOTICE, UNSUPPORTED_TEXT, splitUnsupported } from './AskHelix'
import { useCulturalHome } from './Pathways'

type Adjust = NonNullable<LibraryQuery['adjust']>
const chipStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, height: 30, padding: '0 4px 0 10px', border: '1px solid var(--c-line)', borderRadius: 2, background: 'var(--c-fill)', font: '500 13px var(--font)' }
const numStyle: React.CSSProperties = { width: 76, height: 30, borderRadius: 2, border: '1px solid var(--c-line)', background: '#131315', color: 'var(--c-text)', padding: '0 8px', font: '500 13px var(--font)' }

/** What the Home understood from a discovery request: every condition removable, years and length adjustable, gaps named. */
export function Understanding({ u, onRemove, onRestore, onAdjust, onWordsOnly, onAsk }: { u: SearchUnderstanding; onRemove: (id: string) => void; onRestore: (id: string) => void; onAdjust: (a: Adjust) => void; onWordsOnly: () => void; onAsk?: () => void }) {
  const [edit, setEdit] = useState<'year' | 'runtime' | null>(null)
  const [a, setA] = useState<{ from: string; to: string }>({ from: '', to: '' })
  const num = (v: string, lo: number, hi: number) => { const n = Number(v); return v.trim() && Number.isInteger(n) && n >= lo && n <= hi ? n : undefined }
  const apply = () => {
    if (edit === 'year') onAdjust({ yearFrom: num(a.from, 1870, 2200), yearTo: num(a.to, 1870, 2200) })
    if (edit === 'runtime') onAdjust({ minMinutes: num(a.from, 10, 600), maxMinutes: num(a.to, 10, 600) })
    setEdit(null)
  }
  return (
    <section aria-label="What Helix understood" data-testid="understanding" style={{ marginTop: 16 }}>
      <div className="t-label" style={{ fontSize: 10, marginBottom: 8 }}>UNDERSTOOD</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {u.understood.map((c) => (
          <span key={c.id} style={chipStyle} data-chip={c.id}>
            {c.kind === 'year' || c.kind === 'runtime'
              ? <button onClick={() => { setEdit(c.kind as 'year' | 'runtime'); setA({ from: '', to: '' }) }} aria-label={`Change ${c.label}`} title="Change" style={{ border: 0, background: 'none', color: 'var(--c-text)', font: 'inherit', padding: 0, textDecoration: 'underline dotted' }}>{c.label}</button>
              : <span style={{ color: c.kind === 'exclude' ? 'var(--c-attn)' : undefined }}>{c.label}</span>}
            <button onClick={() => onRemove(c.id)} aria-label={`Remove ${c.label}`} title="Remove" style={{ width: 26, height: 26, border: 0, background: 'none', color: 'var(--c-muted)', display: 'grid', placeItems: 'center' }}><X size={13} aria-hidden /></button>
          </span>))}
        {u.understood.length === 0 && <span className="muted" style={{ fontSize: 13 }}>No conditions left.</span>}
      </div>
      {edit && <form onSubmit={(e) => { e.preventDefault(); apply() }} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
        <label className="muted" style={{ fontSize: 13 }}>{edit === 'year' ? 'From year' : 'At least (min)'} <input aria-label={edit === 'year' ? 'From year' : 'Minimum minutes'} inputMode="numeric" value={a.from} onChange={(e) => setA({ ...a, from: e.target.value })} style={numStyle} /></label>
        <label className="muted" style={{ fontSize: 13 }}>{edit === 'year' ? 'to' : 'at most (min)'} <input aria-label={edit === 'year' ? 'To year' : 'Maximum minutes'} inputMode="numeric" value={a.to} onChange={(e) => setA({ ...a, to: e.target.value })} style={numStyle} /></label>
        <Key style={{ minHeight: 30, height: 30, fontSize: 13 }} onClick={apply}>Apply</Key>
        <Key style={{ minHeight: 30, height: 30, fontSize: 13 }} onClick={() => setEdit(null)}>Cancel</Key>
      </form>}
      {u.removed.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Removed: {u.removed.map((id) => <button key={id} onClick={() => onRestore(id)} style={{ border: 0, background: 'none', color: 'var(--c-accent)', font: '600 12px var(--font)', padding: '0 6px' }} aria-label={`Put back ${id.split(':').slice(1).join(':') || id}`}>{id.split(':').slice(1).join(':') || id} · put back</button>)}</div>}
      {splitUnsupported(u.unsupported).missing.length > 0 && <div role="note" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.5 }}>Not used: {splitUnsupported(u.unsupported).missing.map((x) => UNSUPPORTED_TEXT[x] ?? x).join(', ')}. Your libraries don’t record {splitUnsupported(u.unsupported).missing.length === 1 ? 'this' : 'these'}, so Helix doesn’t guess.</div>}
      {splitUnsupported(u.unsupported).notes.map((n) => <div key={n} role="note" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.5 }}>{n}</div>)}
      {u.notices.filter((n) => NOTICE[n]).map((n) => <div key={n} className="muted" style={{ fontSize: 12, marginTop: 6 }}>{NOTICE[n]}</div>)}
      {u.relaxations.length > 0 && <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>Closest: {u.relaxations.map((r) => `without ${r.drop}, ${r.total} ${r.total === 1 ? 'title' : 'titles'}`).join(' · ')}</div>}
      <div style={{ display: 'flex', gap: 14, marginTop: 10, flexWrap: 'wrap' }}>
        <button onClick={onWordsOnly} style={{ border: 0, background: 'none', color: 'var(--c-accent)', font: '600 13px var(--font)', padding: 0 }}>Search these words instead</button>
        {onAsk && <button onClick={onAsk} style={{ border: 0, background: 'none', color: 'var(--c-accent)', font: '600 13px var(--font)', padding: 0 }}>Continue in Ask Helix</button>}
      </div>
    </section>)
}

const page = (bg = 'rgba(5,5,6,.92)'): React.CSSProperties => ({ position: 'absolute', inset: '0 0 0 72px', background: bg, overflow: 'auto', padding: '22px 28px 60px', animation: 'cosIn .3s both' })

function CollectionCard({ c, onClick, h = 96 }: { c: Collection; onClick: () => void; h?: number }) {
  const s = useSource()
  return (
    <button onClick={onClick} className="panel" style={{ padding: 0, overflow: 'hidden', textAlign: 'left', display: 'block' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 1, height: h }}>
        {[0, 1, 2, 3].map((i) => { const t = s.title(c.titleIds[i]); return <div key={i} style={{ background: t ? tint(t.hue) : 'var(--c-fill)', overflow: 'hidden' }}>{t && <div style={{ width: '100%', height: '100%', background: `url('${t.art.thumb}') center/cover` }} />}</div> })}
      </div>
      <div style={{ padding: '11px 14px' }}>
        <div style={{ font: '600 15px var(--font)' }}>{c.title}</div>
        <div className="muted" style={{ font: '500 11px var(--font)', marginTop: 3 }}>{c.type.toUpperCase()} · {c.scope.toUpperCase()} · {String(c.titleIds.length).padStart(2, '0')} TITLES</div>
        {h > 100 && <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>{c.rule}</div>}
      </div>
    </button>)
}

export function Explore() {
  const s = useSource(); const nav = useNavigate()
  const culture = useCulturalHome(s.kind === 'helix')
  const hs = s.homeState()
  useStage(undefined)
  useEffect(() => { s.ensureCollections?.() }, [s])
  const genres = [...new Set(s.titles().map((t) => t.genre))].filter(Boolean).sort()
  const homes = s.homes().filter((h) => h.id !== 'home')
  if (hs === 'loading') return <div style={page()}><LoadingGrid /></div>
  if (hs === 'empty') return <div style={page()}><EmptyState title="Nothing to explore" text="Libraries appear here once your Home has scanned them." /></div>
  const recent = (s.lanes().find((l) => l.id === 'recent')?.titleIds ?? []).map((id) => s.title(id)).filter((t): t is NonNullable<typeof t> => !!t)
  return (
    <div data-screen-label="Explore" style={page('rgba(5,5,6,.88)')}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}><h1 className="t-title" style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Explore</h1><span className="t-label">{s.titles().length} titles · {genres.length} genres · {s.collections().length} collections</span></div>
      {(s.discovery?.().curator || s.discovery?.().constellations || s.discovery?.().ask || !!culture?.pathways) && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '14px 0 0' }}>
        {!!culture?.pathways && <Key onClick={() => nav('/pathways')}>Pathways</Key>}
        {s.discovery?.().constellations && <Key onClick={() => nav('/constellation')}>Themes and connections</Key>}
        {s.discovery?.().curator && <Key onClick={() => nav('/curator')}>Personal Curator</Key>}
        {s.discovery?.().ask && <Key onClick={() => nav('/ask')}>Ask Helix</Key>}
      </div>}
      <SectionLabel>GENRES</SectionLabel>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 10 }}>
        {genres.map((g) => { const ts = s.titles().filter((t) => t.genre === g); return (
          <button key={g} onClick={() => nav(`/library?genre=${encodeURIComponent(g)}`)} className="panel" style={{ height: 92, padding: '12px 14px', background: `oklch(0.3 0.07 ${ts[0].hue})`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', textAlign: 'left' }}>
            <span style={{ font: '500 11px var(--font)', color: 'rgba(255,255,255,.8)', letterSpacing: '.04em' }}>{String(ts.length).padStart(2, '0')} {ts.length === 1 ? 'TITLE' : 'TITLES'}</span><span style={{ font: '500 18px/1.1 var(--font)', letterSpacing: '-.01em' }}>{g}</span></button>) })}
      </div>
      <SectionLabel right={<button onClick={() => nav('/library?sec=collections')} style={{ border: 0, background: 'none', color: 'var(--c-accent)', font: '600 13px var(--font)' }}>All collections</button>}>COLLECTIONS</SectionLabel>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 14 }}>
        {s.collections().map((c) => <CollectionCard key={c.id} c={c} onClick={() => nav(`/library?sec=collections&coll=${c.id}`)} />)}
      </div>
      {homes.length > 0 && <SectionLabel>FROM TRUSTED HOMES</SectionLabel>}
      {homes.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 10 }}>
        {homes.map((h) => (
          <button key={h.id} onClick={() => nav('/homes')} className="panel" style={{ padding: 14, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="dot" style={{ width: 8, height: 8, background: h.reachable ? 'var(--c-remote)' : 'var(--c-attn)' }} />
            <span style={{ flex: 1 }}><span style={{ display: 'block', font: '600 15px var(--font)' }}>{h.name}</span>
              <span className="muted" style={{ display: 'block', fontSize: 13, marginTop: 2 }}>{h.reachable ? `${s.titles().filter((t) => t.sources.includes(h.id)).length} titles · ${h.permission === 'play' ? 'browse and play' : 'browse only'}` : 'Not responding'}</span></span>
            <CaretRight size={16} color="var(--c-muted)" aria-hidden /></button>))}
      </div>}
      <SectionLabel>RECENTLY ADDED</SectionLabel>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(132px,1fr))', gap: '18px 14px' }}>
        {recent.map((t) => <Poster key={t.id} t={t} onClick={() => nav(`/title/${t.id}`)} />)}
      </div>
    </div>)
}

export function Search() {
  const s = useSource(); const nav = useNavigate()
  const [q, setQ] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useStage(undefined)
  useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 60); return () => clearTimeout(t) }, [])
  const homes = s.homes()
  const needle = q.trim().toLowerCase()
  // Interpretation edits belong to one request: typing a new one starts clean.
  const [drop, setDrop] = useState<string[]>([])
  const [adjust, setAdjust] = useState<Adjust>({})
  const [wordsOnly, setWordsOnly] = useState(false)
  useEffect(() => { setDrop([]); setAdjust({}); setWordsOnly(false) }, [needle])
  const interpret = s.discovery?.().ask === true && !wordsOnly
  const lq: LibraryQuery = useMemo(() => (interpret ? { q: needle, interpret: true, drop, adjust } : { q: needle }), [needle, interpret, drop, adjust])
  useEffect(() => { if (!needle) return; const t = setTimeout(() => s.ensureLibrary?.(lq), 250); return () => clearTimeout(t) }, [needle, lq, s])
  const u = needle && interpret ? s.understanding?.(lq) : undefined
  const discovery = u?.intent === 'discovery'
  const titles = needle ? s.library(lq) : []
  const people = useMemo(() => {
    if (!needle || discovery) return []
    const out: Array<{ name: string; role: string; ids: string[] }> = []
    for (const t of s.titles()) {
      for (const c of t.cast) if (c.name.toLowerCase().includes(needle)) out.push({ name: c.name, role: `${c.role} · ${t.title}`, ids: [t.id] })
      if (t.director.toLowerCase().includes(needle)) out.push({ name: t.director.replace('Created by ', ''), role: `Director · ${t.title}`, ids: [t.id] })
    }
    return out
  }, [needle, discovery, s])
  const colls = s.collections().filter((c) => needle && !discovery && c.title.toLowerCase().includes(needle))
  const none = needle && !titles.length && !people.length && !colls.length && !discovery
  return (
    <div data-screen-label="Search" style={page()}>
      <div style={{ maxWidth: 860 }}>
        <div style={{ position: 'relative' }}>
          <MagnifyingGlass size={24} color="var(--c-muted)" style={{ position: 'absolute', left: 0, top: 16 }} aria-hidden />
          <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title, person, genre, year" aria-label="Search"
            style={{ width: '100%', height: 56, border: 0, borderBottom: '1px solid var(--c-line)', background: 'none', color: 'var(--c-text)', padding: '0 0 0 40px', font: '300 30px var(--font)', letterSpacing: '-.02em', outline: 'none' }} />
        </div>
        {!needle && <div style={{ marginTop: 26 }}>
          {!!s.recentSearches && <><div className="t-label" style={{ fontSize: 10, marginBottom: 10 }}>RECENT</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{s.recentSearches!().map((r) => <button key={r} onClick={() => setQ(r)} style={{ height: 34, padding: '0 12px', border: '1px solid var(--c-line)', borderRadius: 2, background: 'var(--c-fill)', font: '500 13px var(--font)' }}>{r}</button>)}</div></>}
          <div className="muted" style={{ fontSize: 13, marginTop: 22, lineHeight: 1.5, maxWidth: 460 }}>Search covers this Home and every library a Trusted Home shares with you. Titles you can browse but not play are marked.</div></div>}
        {none && <div style={{ marginTop: 44 }}><div style={{ font: '300 26px var(--font)', letterSpacing: '-.02em' }}>Nothing matches “{q}”</div><div className="muted" style={{ fontSize: 14, marginTop: 8 }}>Check the spelling, or try a director, a year or a genre.</div></div>}
        <div role="status" aria-live="polite" className="sr-only">{needle ? `${titles.length} titles` : ''}</div>
        {!!needle && !discovery && s.discovery?.().mode === 'strong' && <div className="muted" style={{ fontSize: 12, marginTop: 12 }}>Matching by your words. Matching by meaning is not available right now.</div>}
        {discovery && u && <Understanding u={u}
          onRemove={(id) => { setDrop([...new Set([...drop, id])]); if (id === 'year') setAdjust({ ...adjust, yearFrom: undefined, yearTo: undefined }); if (id === 'runtime') setAdjust({ ...adjust, minMinutes: undefined, maxMinutes: undefined }) }}
          onRestore={(id) => setDrop(drop.filter((x) => x !== id))}
          onAdjust={(a) => { setDrop(drop.filter((x) => !(a.yearFrom !== undefined || a.yearTo !== undefined ? x === 'year' : x === 'runtime'))); setAdjust({ ...adjust, ...a }) }}
          onWordsOnly={() => setWordsOnly(true)}
          onAsk={() => nav(`/ask?q=${encodeURIComponent(q.trim())}`)} />}
        {discovery && titles.length === 0 && <div style={{ marginTop: 28 }}><div style={{ font: '300 24px var(--font)', letterSpacing: '-.02em' }}>Nothing in your libraries fits all of that</div><div className="muted" style={{ fontSize: 14, marginTop: 8 }}>Remove a condition above, or search these words instead.</div></div>}
        {wordsOnly && !!needle && s.discovery?.().ask && <div className="muted" style={{ fontSize: 12, marginTop: 12 }}>Searching your words exactly as typed. <button onClick={() => setWordsOnly(false)} style={{ border: 0, background: 'none', color: 'var(--c-accent)', font: '600 12px var(--font)', padding: 0 }}>Read it as a request again</button></div>}
        {titles.length > 0 && <><div className="t-label" style={{ fontSize: 10, margin: '26px 0 6px' }}>TITLES · {titles.length}</div>
          {titles.map((t) => { const w = whereOf(t, homes); return (
            <button key={t.id} onClick={() => nav(`/title/${t.id}`)} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: 8, width: '100%', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', background: 'none', textAlign: 'left', borderRadius: 2 }}>
              <div style={{ flex: 'none', width: 96, aspectRatio: '16/9', background: `${tint(t.hue)} url('${t.art.thumb}') center/cover`, borderRadius: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 15px var(--font)' }}>{t.title}</div><div className="muted" style={{ fontSize: 13 }}>{[t.year || '', t.genre, t.director].filter(Boolean).join(' · ')}</div>
                {(() => { const why = s.matchWhy?.(lq, t.id); if (!why) return null
                  if (why.reasons?.length) return <div className="muted" style={{ fontSize: 11, marginTop: 3, letterSpacing: '.02em' }}>{why.reasons.slice(0, 3).map((r, i) => <span key={i}>{i > 0 ? ' · ' : ''}{r.text}{r.truth === 'inferred' ? ' (inferred)' : ''}</span>)}</div>
                  return <div className="muted" style={{ fontSize: 11, marginTop: 3, letterSpacing: '.04em' }} title={why.by.includes('meaning') ? 'Matched by what the description is about: an inference, not a fact in the catalogue.' : 'Matched words in the catalogue.'}>
                    {why.by.includes('meaning') ? 'MATCHED BY MEANING · INFERRED' : 'MATCHED YOUR WORDS'}{why.by.includes('text') && why.terms.length > 0 ? ` · ${why.terms.slice(0, 4).join(', ')}` : ''}</div> })()}</div>
              <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, whiteSpace: 'nowrap' }}><span className="dot" style={{ background: w.dot }} />{w.label}{w.remote && s.homes().find((h) => h.id === t.sources[0])?.permission === 'view' ? ' · browse only' : ''}</span>
            </button>) })}</>}
        {people.length > 0 && <><div className="t-label" style={{ fontSize: 10, margin: '26px 0 6px' }}>PEOPLE</div>
          {people.map((p, i) => <button key={i} onClick={() => nav(`/title/${p.ids[0]}`)} style={{ display: 'flex', gap: 14, alignItems: 'baseline', padding: '10px 8px', width: '100%', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', background: 'none', textAlign: 'left' }}><span style={{ font: '600 15px var(--font)' }}>{p.name}</span><span className="muted" style={{ flex: 1, fontSize: 13 }}>{p.role}</span></button>)}</>}
        {colls.length > 0 && <><div className="t-label" style={{ fontSize: 10, margin: '26px 0 6px' }}>COLLECTIONS</div>
          {colls.map((c) => <button key={c.id} onClick={() => nav(`/library?sec=collections&coll=${c.id}`)} style={{ display: 'flex', gap: 14, alignItems: 'baseline', padding: '10px 8px', width: '100%', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', background: 'none', textAlign: 'left' }}><span style={{ font: '600 15px var(--font)' }}>{c.title}</span><span className="muted" style={{ flex: 1, font: '500 11px var(--font)' }}>{c.type} · {c.titleIds.length} titles</span></button>)}</>}
      </div>
    </div>)
}

type Sec = 'all' | 'films' | 'series' | 'collections' | 'watchlist' | 'history'
const SECS: Array<[Sec, string]> = [['all', 'All'], ['films', 'Films'], ['series', 'Series'], ['collections', 'Collections'], ['watchlist', 'Watchlist'], ['history', 'History']]
type View = 'poster' | 'landscape' | 'list'
const selectStyle: React.CSSProperties = { height: 30, borderRadius: 2, background: '#131315', border: '1px solid var(--c-line)', color: 'var(--c-text)', padding: '0 6px', font: '500 13px var(--font)' }

export function Library() {
  const s = useSource(); const nav = useNavigate(); const { toast } = useCinema()
  const [params, setParams] = useSearchParams()
  const sec = (params.get('sec') as Sec) || 'all'
  const collId = params.get('coll')
  const [genre, setGenre] = useState(params.get('genre') ?? '')
  const [src, setSrc] = useState('all')
  const [sort, setSort] = useState<'title' | 'year' | 'recent'>('title')
  const [unw, setUnw] = useState(false)
  const [q, setQ] = useState('')
  const [view, setView] = useState<View>('poster')
  const [sel, setSel] = useState<string | null>(null)
  const [wide, setWide] = useState(window.innerWidth)
  const hs = s.homeState()
  const homes = s.homes()
  useEffect(() => { const r = () => setWide(window.innerWidth); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r) }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && sel) setSel(null) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [sel])
  const setSec = (x: Sec) => { setParams(x === 'all' ? {} : { sec: x }); setSel(null) }
  const watchlist = s.watchlist()
  const coll = s.collections().find((c) => c.id === collId)
  useEffect(() => { s.ensureCollections?.() }, [s])
  useEffect(() => { const t = setTimeout(() => s.ensureLibrary?.({ kind: sec === 'films' ? 'film' : sec === 'series' ? 'series' : 'all', genre: genre || undefined, sort, q: q || undefined }), q ? 250 : 0); return () => clearTimeout(t) }, [s, sec, genre, sort, q])
  let items: CinemaTitle[] = s.library({ kind: sec === 'films' ? 'film' : sec === 'series' ? 'series' : 'all', genre: genre || undefined, source: src === 'local' ? 'home' : src === 'remote' ? 'remote' : undefined, sort, q: q || undefined })
  if (src === 'remote') items = items.filter((t) => t.sources[0] !== 'home')
  if (sec === 'watchlist') items = items.filter((t) => watchlist.includes(t.id))
  if (sec === 'collections' && coll) items = coll.titleIds.map((id) => s.title(id)!).filter(Boolean)
  if (unw) items = items.filter((t) => !s.progress(t.id))
  const history = s.history().map((h) => ({ ...h, t: s.title(h.titleId)! })).filter((h) => h.t && (!q || h.t.title.toLowerCase().includes(q.toLowerCase())))
  const inspect = !!sel && sec !== 'history' && sec !== 'collections' || (!!sel && sec === 'collections' && !!coll)
  const docked = wide >= 1080
  const selTitle = sel ? s.title(sel) : undefined
  useStage(selTitle?.id)
  const filtered = !!(genre || src !== 'all' || unw || q)
  const showColls = sec === 'collections' && !coll
  const tools = sec !== 'history' && !showColls
  const reach = homes.filter((h) => h.id === 'home' || h.permission !== 'none')
  const countLine = sec === 'history' ? `${history.length} watched` : showColls ? `${s.collections().length} collections` : `${items.length === s.titles().length ? items.length : `${items.length} of ${s.titles().length}`} titles · ${reach.filter((h) => h.reachable).length} of ${reach.length} homes reachable`

  if (hs === 'loading') return <div style={{ ...page(), padding: 24 }}><LoadingGrid /></div>
  return (
    <div data-screen-label="Library" style={{ position: 'absolute', inset: '0 0 0 72px', display: 'flex', background: 'rgba(5,5,6,.92)', animation: 'cosIn .3s both' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 'none', padding: '14px 24px 0', borderBottom: '1px solid var(--c-line)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <h1 style={{ font: '300 26px var(--font)', letterSpacing: '-.03em', whiteSpace: 'nowrap', margin: 0 }}>Library</h1>
            <span className="t-label" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{countLine}</span><span style={{ flex: 1 }} />
            <div style={{ position: 'relative', flex: '0 1 300px', minWidth: 120 }}>
              <MagnifyingGlass size={16} color="var(--c-muted)" style={{ position: 'absolute', left: 11, top: 9 }} aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter this view" aria-label="Filter library" style={{ width: '100%', height: 34, borderRadius: 2, border: '1px solid var(--c-line)', background: 'var(--c-fill)', color: 'var(--c-text)', padding: '0 12px 0 34px', font: '500 13px var(--font)', outline: 'none' }} /></div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <div role="tablist" aria-label="Library sections" style={{ display: 'flex', gap: 2, marginRight: 8 }}>
              {SECS.map(([k, l]) => <button key={k} role="tab" aria-selected={sec === k} onClick={() => setSec(k)} style={{ height: 40, padding: '0 12px', border: 0, borderBottom: `2px solid ${sec === k ? 'var(--c-accent)' : 'transparent'}`, marginBottom: -1, background: 'none', color: sec === k ? 'var(--c-text)' : 'var(--c-muted)', font: '600 13px var(--font)', whiteSpace: 'nowrap' }}>{l}{k === 'watchlist' ? ` ${watchlist.length}` : ''}</button>)}
            </div>
            <span style={{ flex: 1 }} />
            {tools && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', ...(inspect && docked ? { flexBasis: '100%', justifyContent: 'flex-end', paddingBottom: 6 } : {}) }}>
              <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="Genre" style={selectStyle}><option value="">All genres</option>{s.genres().map((g) => <option key={g}>{g}</option>)}</select>
              <select value={src} onChange={(e) => setSrc(e.target.value)} aria-label="Source" style={selectStyle}><option value="all">All sources</option><option value="local">This Home</option><option value="remote">Trusted Homes</option></select>
              <button onClick={() => setUnw(!unw)} aria-pressed={unw} style={{ height: 30, padding: '0 10px', borderRadius: 2, border: `1px solid ${unw ? 'var(--c-accent)' : 'var(--c-line)'}`, background: unw ? 'rgba(217,209,193,.12)' : 'var(--c-fill)', color: unw ? 'var(--c-accent)' : 'var(--c-text)', font: '600 13px var(--font)' }}>Unwatched</button>
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort" style={selectStyle}><option value="title">Title A–Z</option><option value="year">Year</option><option value="recent">Recently added</option></select>
              <div role="group" aria-label="View" style={{ display: 'flex', border: '1px solid var(--c-line)', borderRadius: 2, padding: 2, marginBottom: 6 }}>
                {([['poster', SquaresFour, 'Posters'], ['landscape', Rows, 'Landscape'], ['list', ListIcon, 'Compact list']] as const).map(([v, I, a]) => <button key={v} onClick={() => setView(v)} aria-label={a} aria-pressed={view === v} title={a} style={{ width: 32, height: 24, border: 0, borderRadius: 1, background: view === v ? 'var(--c-text)' : 'none', color: view === v ? 'var(--c-on-accent)' : 'var(--c-muted)' }}><I size={15} aria-hidden /></button>)}
              </div></div>}
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '18px 24px 40px' }}>
          {sec === 'collections' && coll && <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
            <Key style={{ minHeight: 32, height: 32, padding: '0 12px 0 8px', fontSize: 13 }} onClick={() => setParams({ sec: 'collections' })}><CaretLeft aria-hidden />Collections</Key>
            <span style={{ font: '500 20px var(--font)', letterSpacing: '-.01em' }}>{coll.title}</span><span className="t-label">{coll.type} · {coll.scope} · {coll.rule}</span></div>}
          {showColls && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 14 }}>{s.collections().map((c) => <CollectionCard key={c.id} c={c} h={120} onClick={() => setParams({ sec: 'collections', coll: c.id })} />)}</div>}
          {hs === 'empty' && <EmptyState title="No titles yet" text="This Home hasn’t scanned any libraries. Titles appear here as soon as they are added." />}
          {hs !== 'empty' && sec === 'history' && (
            <div style={{ maxWidth: 860 }}>{history.length === 0 && <EmptyState title="Nothing watched yet" text="Titles you finish or leave part-way appear here, newest first." />}
              {history.map((h, i) => { const p = s.progress(h.titleId); return (
                <button key={i} onClick={() => nav(`/title/${h.titleId}`)} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '9px 8px', width: '100%', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', background: 'none', textAlign: 'left' }}>
                  <span className="muted" style={{ flex: 'none', width: 78, font: '500 11px var(--font)' }}>{h.when}</span>
                  <div style={{ flex: 'none', width: 88, aspectRatio: '16/9', background: `${tint(h.t.hue)} url('${h.t.art.thumb}') center/cover`, borderRadius: 2 }} />
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 14px var(--font)' }}>{h.t.title}{h.episodeLabel ? ` · ${h.episodeLabel}` : ''}</div>
                    <div style={{ position: 'relative', height: 2, background: 'rgba(255,255,255,.2)', marginTop: 8, maxWidth: 320 }}><div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${(p?.state === 'watched' || !p ? 1 : p.fraction) * 100}%`, background: p && p.state !== 'watched' ? 'var(--c-accent)' : 'var(--c-muted)' }} /></div></div>
                  <span className="muted" style={{ font: '500 12px var(--font)' }}>{!p || p.state === 'watched' ? 'Watched' : `${p.minutesLeft} min left`}</span></button>) })}
            </div>)}
          {hs !== 'empty' && sec !== 'history' && !showColls && items.length === 0 && (
            <div style={{ padding: '56px 0', maxWidth: 440 }}><div style={{ font: '300 28px var(--font)', letterSpacing: '-.03em' }}>{sec === 'watchlist' ? 'Your Watchlist is empty' : 'Nothing matches'}</div>
              <div className="muted" style={{ fontSize: 14, marginTop: 8, lineHeight: 1.5 }}>{sec === 'watchlist' ? 'Add a title from Ambient, Detail or the Inspector and it will wait for you here.' : 'No titles match those filters.'}</div>
              {filtered && <Key style={{ marginTop: 16 }} onClick={() => { setGenre(''); setSrc('all'); setUnw(false); setQ('') }}>Reset filters</Key>}</div>)}
          {hs !== 'empty' && sec !== 'history' && !showColls && items.length > 0 && view !== 'list' && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill,minmax(${view === 'poster' ? 148 : 240}px,1fr))`, gap: '22px 14px' }}>
              {items.map((t) => { const w = whereOf(t, homes); const p = s.progress(t.id); return <Poster key={t.id} t={t} landscape={view === 'landscape'} progress={p} done={p?.state === 'watched'} selected={sel === t.id} dim={w.down || homes.find((h) => h.id === t.sources[0])?.permission === 'view'} where={w}
                onClick={() => (docked ? setSel(t.id) : nav(`/title/${t.id}`))} onDoubleClick={() => nav(`/title/${t.id}`)} /> })}
            </div>)}
          {hs !== 'empty' && sec !== 'history' && !showColls && items.length > 0 && view === 'list' && (
            <div style={{ minWidth: 820 }} role="table" aria-label="Titles">
              <div role="row" style={{ display: 'grid', gridTemplateColumns: 'minmax(170px,2.2fr) 48px minmax(110px,1.3fr) minmax(90px,1fr) 64px 70px minmax(110px,1fr) 110px', gap: 12, padding: '0 10px 8px', borderBottom: '1px solid var(--c-line)' }} className="t-label">
                {['TITLE', 'YEAR', 'DIRECTOR', 'GENRE', 'LENGTH', 'QUALITY', 'SOURCE', 'STATUS'].map((h) => <span key={h} role="columnheader" style={{ fontSize: 10 }}>{h}</span>)}</div>
              {items.map((t) => { const w = whereOf(t, homes); const p = s.progress(t.id); return (
                <button key={t.id} role="row" onClick={() => (docked ? setSel(t.id) : nav(`/title/${t.id}`))} onDoubleClick={() => nav(`/title/${t.id}`)} style={{ display: 'grid', gridTemplateColumns: 'minmax(170px,2.2fr) 48px minmax(110px,1.3fr) minmax(90px,1fr) 64px 70px minmax(110px,1fr) 110px', gap: 12, alignItems: 'center', height: 44, padding: '0 10px', width: '100%', border: 0, borderBottom: '1px solid rgba(255,255,255,.04)', fontSize: 13, textAlign: 'left', background: sel === t.id ? 'rgba(255,255,255,.08)' : 'none', opacity: w.down ? .5 : 1 }}>
                  <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</span><span className="muted">{t.year || ""}</span><span className="muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.director}</span><span className="muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.genre}</span>
                  <span className="muted">{runLabel(t.runtimeMin, t.kind === "series")}</span><span className="muted">{t.quality}</span><span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: w.dot }} />{w.label}</span>
                  <span className="muted">{p ? (p.state === 'watched' ? 'Watched' : `${p.minutesLeft} min left`) : 'Unwatched'}</span></button>) })}
            </div>)}
        </div>
      </div>
      {inspect && selTitle && docked && <Inspector key={selTitle.id} t={selTitle} onClose={() => setSel(null)} />}
    </div>)
}

export function Inspector({ t, onClose }: { t: CinemaTitle; onClose: () => void }) {
  const s = useSource(); const nav = useNavigate(); const { toast } = useCinema()
  const [open, setOpen] = useState<Record<string, boolean>>({ eps: true, src: true })
  const p = s.progress(t.id); const homes = s.homes(); const w = whereOf(t, homes)
  const inList = s.watchlist().includes(t.id)
  const prov = t.art.framing === 'provisional'
  const sections: Array<[string, string, number | string, React.ReactNode]> = []
  const [season, setSeason] = useState<number | null>(null)
  useEffect(() => { void s.ensureTitle?.(t.id) }, [t.id, s])
  const seasons = t.seasons ?? []
  const seasonIdx = Math.min(season ?? Math.max(0, seasons.findIndex((x) => x.some((e) => e.season === p?.episode?.season))), Math.max(0, seasons.length - 1))
  if (t.seasons) sections.push(['eps', 'EPISODES', t.seasons.flat().length, <>
    {seasons.length > 1 && <div role="group" aria-label="Season" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '4px 0 8px' }}>{seasons.map((x, i) => <button key={i} onClick={() => setSeason(i)} aria-pressed={seasonIdx === i} style={{ height: 26, padding: '0 9px', border: `1px solid ${seasonIdx === i ? 'var(--c-accent)' : 'var(--c-line)'}`, borderRadius: 2, background: seasonIdx === i ? 'rgba(217,209,193,.12)' : 'none', color: seasonIdx === i ? 'var(--c-accent)' : 'var(--c-muted)', font: '600 10px var(--font)', letterSpacing: '.08em' }}>S{x[0]?.season ?? i + 1}</button>)}</div>}
    {(seasons[seasonIdx] ?? []).map((e) => { const ep = p?.episode; const cur = !!ep && ep.season === e.season && ep.number === e.number; const watched = e.watched ?? (!!ep && (e.season < ep.season || (e.season === ep.season && e.number < ep.number))); return <Row key={`${e.season}-${e.number}`} k={`${e.season}.${e.number}`} a={e.title} b={cur ? `${p!.minutesLeft} min left` : watched ? 'Watched' : e.fraction ? `${Math.max(1, Math.round(e.runtimeMin * (1 - e.fraction)))} min left` : e.runtimeMin ? `${e.runtimeMin} min` : ''} dim={watched} hot={cur} onClick={() => nav(`/watch/${t.id}?ep=${e.season}-${e.number}`)} />})}</>])
  sections.push(['src', 'EDITIONS AND SOURCES', t.sources.length + (t.editions?.length ?? 0), <>
    {t.sources.map((sid) => { const h = homes.find((x) => x.id === sid); return <Row key={sid} dot={h && !h.reachable ? 'var(--c-attn)' : sid === 'home' ? 'var(--c-ok)' : 'var(--c-remote)'} a={h?.name ?? 'This Home'} b={h && !h.reachable ? 'Not responding' : sid === 'home' ? 'Available' : h?.permission === 'view' ? 'Browse only' : 'Browse and play'} /> })}
    {t.editions?.map((e) => <Row key={e.name} a={e.name} b={e.spec} mono />)}</>])
  sections.push(['tech', 'TECHNICAL', '', <><Row a="Video" b={t.quality} mono /><Row a="Audio" b={t.audio} mono /><Row a="Runtime" b={`${t.runtimeMin} min`} mono /></>])
  if (t.cast.length) sections.push(['cast', 'CAST AND CREW', t.cast.length + 1, <><Row a={t.director} b="Director" />{t.cast.map((c) => <Row key={c.name} a={c.name} b={c.role} />)}</>])
  return (
    <aside aria-label="Inspector" style={{ flex: 'none', width: 372, borderLeft: '1px solid var(--c-line)', background: 'var(--c-inspector)', display: 'flex', flexDirection: 'column', animation: 'cosUp .2s both' }}>
      <div style={{ position: 'relative', flex: 'none', aspectRatio: '16/9', background: tint(t.hue), overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0, background: `url('${t.art.backdrop}') center/${prov ? 'contain' : 'cover'} no-repeat` }} />
        <button onClick={onClose} aria-label="Close inspector" style={{ position: 'absolute', right: 8, top: 8, width: 28, height: 28, borderRadius: 2, border: 0, background: 'rgba(0,0,0,.7)', color: 'var(--c-text)' }}><X size={13} aria-hidden /></button>
      </div>
      <div style={{ padding: '16px 18px 28px', display: 'flex', flexDirection: 'column', gap: 14, overflow: 'auto' }}>
        <div><div style={{ font: '300 26px/1.05 var(--font)', letterSpacing: '-.03em' }}>{t.title}</div><div className="muted" style={{ fontSize: 13, marginTop: 6 }}>{[t.year || '', t.genre, t.kind === 'series' ? seriesCount(t) : runLabel(t.runtimeMin)].filter(Boolean).join(' · ')}</div></div>
        {p && <Thread fraction={p.fraction} state={p.state} secondFraction={p.secondFraction} minutesLeft={p.minutesLeft} />}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: 8 }}>
          <Key variant="primary" disabled={w.down} style={{ minHeight: 40, height: 40, padding: '0 10px', fontSize: 13 }} onClick={() => nav(`/watch/${t.id}`)}><Play weight="fill" aria-hidden />{w.down ? 'Unreachable' : p && p.state !== 'watched' ? 'Resume' : 'Play'}</Key>
          <Key style={{ minHeight: 40, height: 40, padding: '0 14px', fontSize: 13 }} onClick={() => nav(`/title/${t.id}`)}>Open</Key>
          <Key variant="icon" pressed={inList} aria-label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} style={{ width: 40, minHeight: 40, height: 40 }} onClick={() => { s.toggleWatchlist(t.id); toast(inList ? 'Removed from Watchlist' : 'Added to Watchlist') }}>{inList ? <Check size={17} aria-hidden /> : <Plus size={17} aria-hidden />}</Key>
          <Key variant="icon" aria-label="Download to a phone or tablet" title="Download to a phone or tablet" style={{ width: 40, minHeight: 40, height: 40 }} onClick={() => toast('Downloads are started from the Helix app on a phone or tablet.')}><DownloadSimple size={17} aria-hidden /></Key>
        </div>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{t.synopsis}</div>
        {sections.map(([k, l, n, body]) => (
          <div key={k}>
            <button onClick={() => setOpen({ ...open, [k]: !open[k] })} aria-expanded={!!open[k]} className="t-label" style={{ display: 'flex', alignItems: 'center', width: '100%', height: 32, padding: 0, border: 0, borderBottom: '1px solid var(--c-line)', background: 'none', textAlign: 'left', fontSize: 10 }}>
              <span style={{ flex: 1 }}>{l}</span><span className="dim" style={{ marginRight: 8 }}>{n}</span>{open[k] ? <CaretUp aria-hidden /> : <CaretDown aria-hidden />}</button>
            {open[k] && body}
          </div>))}
      </div>
    </aside>)
}
function Row({ a, b, k, dot, mono, onClick, dim, hot }: { a: string; b?: string; k?: string; dot?: string; mono?: boolean; onClick?: () => void; dim?: boolean; hot?: boolean }) {
  const C = onClick ? 'button' : 'div'
  return (
    <C onClick={onClick} style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '7px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 13, width: '100%', border: 0, borderBottomStyle: 'solid', borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,.05)', background: 'none', textAlign: 'left', color: 'inherit', cursor: onClick ? 'pointer' : 'default' }}>
      {dot && <span className="dot" style={{ background: dot }} />}{k && <span className="muted" style={{ flex: 'none', minWidth: 22, font: '500 11px var(--font)' }}>{k}</span>}
      <span style={{ flex: 1, minWidth: 0, color: dim ? 'var(--c-muted)' : undefined, fontWeight: hot ? 600 : undefined }}>{a}</span>{b && <span className={hot ? undefined : 'muted'} style={{ font: mono ? '400 12px var(--mono)' : '500 11px var(--font)', textAlign: 'right', color: hot ? 'var(--c-accent)' : undefined }}>{b}</span>}
    </C>)
}
