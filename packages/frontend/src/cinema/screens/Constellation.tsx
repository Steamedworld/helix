import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CaretLeft, ListBullets, ShareNetwork } from '@phosphor-icons/react'
import { useSource, useStage } from '../CinemaContext'
import { Key } from '../components/Key'
import { EmptyState, LoadingGrid } from '../components/States'
import { getConstellation, getDiscoveryThemes, type ConstellationData, type CulturalEdge, type GraphEdge, type GraphNode, type Provenance, type Relation, type ThemeEntry } from '../../api/constellation'
import { AVAILABILITY_TEXT, predicateText, type CulturalAvailability } from '../../api/culturalMember'
import { useCulturalHome } from './Pathways'

const page: React.CSSProperties = { position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.88)', display: 'flex', animation: 'cosIn .3s both' }

/** What each relation means, in the member's words. Provenance is always shown beside it. */
export const RELATION_LABEL: Record<Relation, string> = {
  theme: 'Theme', creator: 'Creator', shared_theme: 'Shared theme', shared_creator: 'Same creator', collaboration: 'Same cast',
  similar: 'Similar meaning', contrast: 'Different treatment', co_theme: 'Appears with',
}
export const PROVENANCE_LABEL: Record<Provenance, { short: string; long: string }> = {
  verified: { short: 'FACT', long: 'Catalogue fact: read directly from stored credits.' },
  inferred: { short: 'INFERRED', long: 'Inferred from wording in the stored metadata. It can be wrong; the evidence below is what it rests on.' },
  similarity: { short: 'SIMILARITY', long: 'A similarity score from the local model. It suggests, it does not state a fact.' },
  admin: { short: 'ADMIN-CONFIRMED', long: 'An administrator reviewed and confirmed this connection.' },
}
/**
 * Wave XI-B compatibility: a Home newer than this client may send relation or provenance values it does not know.
 * They are shown plainly and never claimed as a fact, instead of failing the screen.
 */
const UNKNOWN_PROVENANCE = { short: 'UNRECOGNISED', long: 'This client does not recognise how this connection was made, so it makes no claim about it.' }
export const relationLabel = (r: string): string => (RELATION_LABEL as Record<string, string>)[r] ?? (r.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) || 'Related')
export const provenanceLabel = (p: string): { short: string; long: string } => (PROVENANCE_LABEL as Record<string, { short: string; long: string }>)[p] ?? UNKNOWN_PROVENANCE
const NOTICE: Record<string, string> = {
  sparse_metadata: 'This title has little description or genre data, so few connections can be drawn. Helix does not guess to fill the gap.',
  index_warming: 'Helix is still reading part of your library. More connections may appear shortly.',
  no_connections: 'No connections found among the titles you can see.',
}
const FIELD: Record<string, string> = { title: 'Title', originalTitle: 'Original title', overview: 'Description', genres: 'Genres', credits: 'Credits' }
/** The most nodes the map draws; the list always shows everything the server returned. */
export const MAP_CAP = 24

export const focusParam = (n: GraphNode): string => (n.type === 'title' ? `title:${n.id}` : n.type === 'theme' ? n.id : `creator:${n.label}`)

export function Constellation() {
  const s = useSource(); const nav = useNavigate(); const loc = useLocation()
  const [sp] = useSearchParams()
  const focus = sp.get('focus')
  const enabled = s.discovery?.().constellations === true
  const back = ((loc.state as { from?: string } | null)?.from) ?? 'Back'
  if (!enabled) return <div data-screen-label="Constellation" style={{ ...page, display: 'block' }}><EmptyState title="Constellations are off" text={s.kind === 'demo' ? 'This preview has no library data to connect. Constellations appear when your Home has Helix Intelligence turned on.' : 'An administrator has not turned on Helix Intelligence for this Home. Search and Related keep working as before.'} action="Back" onAction={() => nav(-1)} /></div>
  return focus ? <Graph key={focus} focus={focus} back={back} /> : <ThemeIndex />
}

function ThemeIndex() {
  const nav = useNavigate()
  const [themes, setThemes] = useState<ThemeEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  useStage(undefined)
  useEffect(() => { let on = true; void getDiscoveryThemes().then((r) => { if (!on) return; if (r.ok) setThemes(r.data.themes); else setFailed(true) }); return () => { on = false } }, [])
  return (
    <div data-screen-label="Constellation themes" style={{ ...page, display: 'block', overflow: 'auto', padding: '22px 28px 60px' }}>
      <h1 className="t-title" style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Constellations</h1>
      <p className="muted" style={{ fontSize: 14, margin: '8px 0 20px', maxWidth: 640, lineHeight: 1.5 }}>Themes found in the descriptions of titles you can see. They are inferred from wording, so each one shows its evidence.</p>
      {!themes && !failed && <LoadingGrid label="Reading themes…" count={6} />}
      {failed && <EmptyState title="Themes couldn’t load" text="The Home didn’t answer. Try again in a moment." />}
      {themes && themes.length === 0 && <EmptyState title="No themes yet" text="Themes appear once your titles have descriptions or genres to read. Helix does not invent themes for sparse metadata." />}
      {themes && themes.length > 0 && <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', gap: 10 }}>
        {themes.map((t) => <li key={t.id}><button onClick={() => nav(`/constellation?focus=theme:${t.id}`)} className="panel" style={{ width: '100%', padding: '12px 14px', textAlign: 'left', minHeight: 84 }}>
          <span style={{ font: '500 17px/1.2 var(--font)' }}>{t.label}</span><span className="muted" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>{t.count} {t.count === 1 ? 'title' : 'titles'} · {t.definition}</span></button></li>)}</ul>}
    </div>)
}

function Graph({ focus, back }: { focus: string; back: string }) {
  const s = useSource(); const nav = useNavigate()
  const [data, setData] = useState<ConstellationData | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'failed'>('loading')
  const [sel, setSel] = useState<string | null>(null)
  const [off, setOff] = useState<Set<Relation>>(new Set())
  // Wave XI-D: published relationships are a separate layer the member turns on. Never merged into Helix's edges or scores.
  const [layer, setLayer] = useState(false)
  const culture = useCulturalHome(s.kind === 'helix')
  const [view, setView] = useState<'map' | 'list'>(() => (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) || (typeof window !== 'undefined' && window.innerWidth < 900) ? 'list' : 'map')

  useEffect(() => {
    let on = true
    setState('loading'); setSel(null); setData(null)
    void getConstellation(focus).then((r) => {
      if (!on) return
      if (r.ok) { setData(r.data); setState('ok') } else setState(/not found/i.test(r.error ?? '') ? 'missing' : 'failed')
    })
    return () => { on = false }
  }, [focus])

  const focusTitleId = data?.focus.type === 'title' ? data.focus.id : undefined
  useEffect(() => { if (focusTitleId) void s.ensureTitle?.(focusTitleId) }, [focusTitleId, s])
  useStage(focusTitleId)

  const edges = useMemo(() => (data ? data.edges.filter((e) => !off.has(e.relation)) : []), [data, off])
  const byNode = useMemo(() => {
    const m = new Map<string, GraphEdge[]>()
    for (const e of edges) for (const id of [e.from, e.to]) m.set(id, [...(m.get(id) ?? []), e])
    return m
  }, [edges])
  const others = useMemo(() => (data ? data.nodes.filter((n) => n.id !== data.focus.id && (byNode.get(n.id)?.length ?? 0) > 0) : []), [data, byNode])
  const present = useMemo(() => [...new Set((data?.edges ?? []).map((e) => e.relation))].sort(), [data])

  const go = (n: GraphNode) => nav(`/constellation?focus=${encodeURIComponent(focusParam(n))}`, { state: { from: data?.focus.label ?? 'Back' } })
  const selected = sel ? data?.nodes.find((n) => n.id === sel) : undefined
  const selEdges = selected ? (byNode.get(selected.id) ?? []).filter((e) => e.from === data?.focus.id || e.to === data?.focus.id || e.from === selected.id || e.to === selected.id) : []

  if (state === 'loading') return <div style={{ ...page, display: 'block', padding: 28 }}><LoadingGrid label="Finding connections…" count={4} /></div>
  if (state === 'missing') return <div style={{ ...page, display: 'block' }}><EmptyState title="That isn’t here" text="It may have been removed, or it isn’t in a library you can see." action="Back" onAction={() => nav(-1)} /></div>
  if (state === 'failed' || !data) return <div style={{ ...page, display: 'block' }}><EmptyState title="Connections couldn’t load" text="The Home didn’t answer. Nothing was guessed in its place." action="Back" onAction={() => nav(-1)} /></div>

  const kindLabel = data.focus.type === 'title' ? 'TITLE' : data.focus.type === 'theme' ? 'THEME' : 'CREATOR'
  return (
    <div data-screen-label="Constellation" className="cos-constellation" style={page}>
      <div className="cos-constellation-main" style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '18px 28px 60px', background: 'linear-gradient(90deg,rgba(5,5,6,.6),rgba(5,5,6,.3))' }}>
        <Key style={{ minHeight: 34, height: 34, padding: '0 14px 0 10px', fontSize: 13 }} onClick={() => nav(-1)}><CaretLeft aria-hidden />{back}</Key>
        <div className="t-label" style={{ color: 'var(--c-accent)', letterSpacing: '.14em', marginTop: 16 }}>CONSTELLATION · {kindLabel}</div>
        <h1 className="t-display" style={{ fontSize: 'clamp(28px,4vw,56px)', margin: '8px 0 6px', fontWeight: 300, textWrap: 'balance' as never }}>{data.focus.label}{data.focus.year ? <span className="muted" style={{ fontSize: '.45em', marginLeft: 12 }}>{data.focus.year}</span> : null}</h1>
        {data.focus.definition && <p className="muted" style={{ margin: '0 0 8px', fontSize: 14, maxWidth: 560 }}>{data.focus.definition}</p>}
        {typeof data.focus.count === 'number' && data.focus.type !== 'title' && <div className="muted" style={{ fontSize: 13 }}>{data.focus.count} {data.focus.count === 1 ? 'title' : 'titles'} you can see</div>}
        {data.notices.map((n) => <div key={n} role="status" className="muted" style={{ fontSize: 13, margin: '10px 0', maxWidth: 620, lineHeight: 1.5 }}>{NOTICE[n]}</div>)}
        {data.truncated && <div className="muted" style={{ fontSize: 13, margin: '8px 0' }}>Showing the strongest connections. More exist.</div>}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '16px 0' }}>
          <div role="group" aria-label="Filter connections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {present.map((r) => <Key key={r} pressed={!off.has(r)} style={{ height: 30, fontSize: 12, padding: '0 10px' }} onClick={() => setOff((o) => { const n = new Set(o); if (n.has(r)) n.delete(r); else n.add(r); return n })}>{relationLabel(r)}</Key>)}</div>
          {!!data.culturalEdges?.length && <Key pressed={layer} style={{ height: 30, fontSize: 12, padding: '0 10px' }} onClick={() => setLayer((v) => !v)}>Published relationships{culture ? ` (${culture.attribution.producerName})` : ''}</Key>}
          <span style={{ flex: 1 }} />
          <div role="group" aria-label="View" style={{ display: 'flex', gap: 6 }}>
            <Key pressed={view === 'map'} aria-label="Map view" style={{ height: 30, fontSize: 12, padding: '0 10px' }} onClick={() => setView('map')}><ShareNetwork aria-hidden />Map</Key>
            <Key pressed={view === 'list'} aria-label="List view" style={{ height: 30, fontSize: 12, padding: '0 10px' }} onClick={() => setView('list')}><ListBullets aria-hidden />List</Key></div>
        </div>

        {others.length === 0 && <div className="muted" style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 560 }}>{data.edges.length ? 'Every connection is filtered out. Turn a filter back on to see them.' : 'Nothing to connect to yet.'}</div>}
        {view === 'map' && others.length > 0 && <RadialMap data={data} nodes={others.slice(0, MAP_CAP)} edges={edges} cultural={layer ? data.culturalEdges ?? [] : []} selected={sel} onSelect={setSel} total={others.length} />}
        {view === 'list' && others.length > 0 && <NodeList data={data} nodes={others} byNode={byNode} selected={sel} onSelect={setSel} />}
        {layer && data.culturalEdges && <PublishedLayer data={data} producer={culture?.attribution.producerName ?? null} asOf={culture?.source.asOf ?? null} />}
        <div className="muted" style={{ fontSize: 12, marginTop: 22, lineHeight: 1.5, maxWidth: 620 }}>Not drawn from your metadata, so not shown: narrative structure, cinematic tradition, cultural and historical context, atmosphere and tone. Helix does not guess at these.</div>
      </div>
      <Inspector focus={data.focus} node={selected} edges={selEdges} onClose={() => setSel(null)} onExplore={go} />
    </div>)
}

/** Accessible alternative to the map and the primary view on small or reduced-motion screens: grouped, keyboard-friendly rows. */
function NodeList({ data, nodes, byNode, selected, onSelect }: { data: ConstellationData; nodes: GraphNode[]; byNode: Map<string, GraphEdge[]>; selected: string | null; onSelect: (id: string) => void }) {
  const groups = new Map<string, GraphNode[]>()
  for (const n of nodes) { const e = (byNode.get(n.id) ?? [])[0]; const g = e ? relationLabel(e.relation) : 'Related'; groups.set(g, [...(groups.get(g) ?? []), n]) }
  return (
    <div>{[...groups.entries()].map(([g, ns]) => (
      <section key={g} aria-label={g} style={{ marginBottom: 18 }}>
        <div className="t-label" style={{ marginBottom: 6 }}>{g.toUpperCase()}</div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{ns.map((n) => { const e = (byNode.get(n.id) ?? [])[0]; return (
          <li key={n.id}><button onClick={() => onSelect(n.id)} aria-pressed={selected === n.id} style={{ width: '100%', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline', padding: '10px 6px', border: 0, borderBottom: '1px solid rgba(255,255,255,.06)', background: selected === n.id ? 'rgba(217,209,193,.1)' : 'none', color: 'var(--c-text)', textAlign: 'left', font: '500 15px var(--font)' }}>
            <span style={{ flex: '1 1 160px', minWidth: 0 }}>{n.label}{n.year ? <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{n.year}</span> : null}</span>
            {e && <><span className="chip" style={{ fontSize: 10 }}>{provenanceLabel(e.provenance).short}</span><span className="muted" style={{ fontSize: 12, minWidth: 64, textAlign: 'right' }}>{e.band}</span></>}
          </button></li>) })}</ul></section>))}
      <span className="muted" style={{ fontSize: 12 }}>{data.nodes.length - 1} connected</span></div>)
}

/** Bounded radial map: the focus in the centre, at most MAP_CAP neighbours on one or two rings. Deterministic layout, no physics. */
function RadialMap({ data, nodes, edges, cultural = [], selected, onSelect, total }: { data: ConstellationData; nodes: GraphNode[]; edges: GraphEdge[]; cultural?: CulturalEdge[]; selected: string | null; onSelect: (id: string) => void; total: number }) {
  const W = 760, H = 520, cx = W / 2, cy = H / 2
  const pos = new Map<string, { x: number; y: number }>()
  nodes.forEach((n, i) => {
    const inner = nodes.length > 12 ? i % 2 === 0 : true
    const ring = inner ? 170 : 235
    const slots = nodes.length > 12 ? Math.ceil(nodes.length / 2) : nodes.length
    const k = nodes.length > 12 ? Math.floor(i / 2) : i
    const a = (k / slots) * Math.PI * 2 - Math.PI / 2 + (inner ? 0 : Math.PI / slots)
    pos.set(n.id, { x: cx + Math.cos(a) * ring * (inner ? 1.45 : 1.3), y: cy + Math.sin(a) * ring }) // keeps 128-wide labels inside the 760 frame
  })
  const shown = new Set([data.focus.id, ...nodes.map((n) => n.id)])
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Map of ${nodes.length} connections around ${data.focus.label}. The list view shows the same connections as text.`} style={{ width: '100%', maxWidth: 900, height: 'auto', background: 'rgba(255,255,255,.02)', border: '1px solid var(--c-line)', borderRadius: 2 }}>
        {edges.filter((e) => shown.has(e.from) && shown.has(e.to)).map((e) => { const a = e.from === data.focus.id ? { x: cx, y: cy } : pos.get(e.from); const b = e.to === data.focus.id ? { x: cx, y: cy } : pos.get(e.to); if (!a || !b) return null
          return <line key={e.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--c-accent)" strokeOpacity={selected && e.from !== selected && e.to !== selected ? 0.12 : 0.3 + e.strength * 0.5} strokeWidth={1 + e.strength * 2} strokeDasharray={e.provenance === 'verified' ? undefined : e.provenance === 'similarity' ? '2 5' : '7 5'} /> })}
        {/* Published relationships: their own line family (doubled, unscored), only between titles already on the map. */}
        {cultural.filter((e) => shown.has(e.from) && shown.has(e.to)).map((e) => { const a = e.from === data.focus.id ? { x: cx, y: cy } : pos.get(e.from); const b = e.to === data.focus.id ? { x: cx, y: cy } : pos.get(e.to); if (!a || !b) return null
          return <g key={e.id} aria-hidden><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--c-remote)" strokeOpacity={0.85} strokeWidth={5} /><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--c-panel)" strokeWidth={2} /></g> })}
        <g aria-hidden><circle cx={cx} cy={cy} r={46} fill="var(--c-accent)" /><text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--c-on-accent)">{data.focus.label.length > 12 ? `${data.focus.label.slice(0, 11)}…` : data.focus.label}</text></g>
        {nodes.map((n) => { const p = pos.get(n.id)!; const on = selected === n.id; return (
          <g key={n.id} role="button" tabIndex={0} aria-label={`${n.label}, ${n.type}`} aria-pressed={on} onClick={() => onSelect(n.id)} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(n.id) } }} style={{ cursor: 'pointer' }}>
            {/* Theme and creator shapes are tinted; an opaque underlay keeps edges from showing through the label. */}
            {n.type === 'title' ? <rect x={p.x - 62} y={p.y - 14} width={124} height={28} rx={2} fill="var(--c-panel)" stroke={on ? 'var(--c-text)' : 'var(--c-line)'} strokeWidth={on ? 2 : 1} />
              : n.type === 'theme' ? <>{[0, 1].map((layer) => <polygon key={layer} points={`${p.x - 64},${p.y} ${p.x - 52},${p.y - 15} ${p.x + 52},${p.y - 15} ${p.x + 64},${p.y} ${p.x + 52},${p.y + 15} ${p.x - 52},${p.y + 15}`} fill={layer === 0 ? 'var(--c-panel)' : 'rgba(217,209,193,.1)'} stroke={layer === 0 ? 'none' : on ? 'var(--c-text)' : 'var(--c-accent)'} strokeWidth={on ? 2 : 1} />)}</>
              : <>{[0, 1].map((layer) => <ellipse key={layer} cx={p.x} cy={p.y} rx={62} ry={15} fill={layer === 0 ? 'var(--c-panel)' : 'rgba(127,184,214,.1)'} stroke={layer === 0 ? 'none' : on ? 'var(--c-text)' : 'var(--c-remote)'} strokeWidth={on ? 2 : 1} />)}</>}
            <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fill="var(--c-text)">{n.label.length > 19 ? `${n.label.slice(0, 18)}…` : n.label}</text></g>) })}
      </svg>
      <figcaption className="muted" style={{ fontSize: 12, marginTop: 8 }}>Solid line: catalogue fact. Dashed: inferred. Dotted: similarity.{cultural.length ? ' Double line: published relationship, not scored.' : ''}{total > nodes.length ? ` Showing ${nodes.length} of ${total}; open the list for all.` : ''}</figcaption>
    </figure>)
}

export function Inspector({ focus, node, edges, onClose, onExplore }: { focus: GraphNode; node?: GraphNode; edges: GraphEdge[]; onClose: () => void; onExplore: (n: GraphNode) => void }) {
  const nav = useNavigate()
  return (
    <aside aria-label="Inspector" style={{ flex: 'none', width: 'min(372px,42vw)', borderLeft: '1px solid var(--c-line)', background: 'var(--c-inspector)', display: 'flex', flexDirection: 'column', overflow: 'auto', padding: 20 }}>
      {!node && <div className="muted" style={{ fontSize: 14, lineHeight: 1.55 }}><div className="t-label" style={{ marginBottom: 8 }}>WHY CONNECTED</div>Choose a connection to see why {focus.label} is linked to it, what that rests on, and how sure Helix is.</div>}
      {node && <>
        <div style={{ display: 'flex', alignItems: 'baseline' }}><div className="t-label">{node.type === 'title' ? 'TITLE' : node.type === 'theme' ? 'THEME' : 'CREATOR'}</div><span style={{ flex: 1 }} /><button onClick={onClose} aria-label="Close inspector" style={{ border: 0, background: 'none', color: 'var(--c-muted)', font: '600 12px var(--font)' }}>Close</button></div>
        <h2 style={{ font: '500 22px/1.2 var(--font)', margin: '8px 0 4px' }}>{node.label}</h2>
        {node.definition && <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>{node.definition}</p>}
        {edges.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No connection to show with the current filters.</p>}
        {edges.map((e) => (
          <section key={e.id} style={{ borderTop: '1px solid var(--c-line)', marginTop: 12, paddingTop: 12 }} aria-label={`${relationLabel(e.relation)} connection`}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span style={{ font: '600 13px var(--font)' }}>{relationLabel(e.relation)}</span><span className="chip" style={{ fontSize: 10 }}>{provenanceLabel(e.provenance).short}</span><span className="muted" style={{ fontSize: 12, marginLeft: 'auto' }}>{e.band} evidence</span></div>
            <p style={{ fontSize: 14, lineHeight: 1.5, margin: '8px 0' }}>{e.explanation}</p>
            <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, margin: '0 0 8px' }}>{provenanceLabel(e.provenance).long}</p>
            {e.evidence.length > 0 && <div><div className="t-label" style={{ fontSize: 10, marginBottom: 4 }}>EVIDENCE</div>
              {e.evidence.slice(0, 4).map((ev, i) => <blockquote key={i} style={{ margin: '0 0 6px', padding: '4px 0 4px 10px', borderLeft: '2px solid var(--c-line)', fontSize: 13, lineHeight: 1.45 }}><span className="muted" style={{ fontSize: 11, display: 'block' }}>{FIELD[ev.field] ?? ev.field}</span>{ev.snippet}</blockquote>)}</div>}
          </section>))}
        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          <Key variant="primary" onClick={() => onExplore(node)}>Explore from here</Key>
          {node.type === 'title' && <Key onClick={() => nav(`/title/${node.id}`)}>Open title</Key>}
        </div>
      </>}
    </aside>)
}

/**
 * Wave XI-D: the published-relationship layer as an accessible list, grouped by relation. Titles in the member's libraries
 * open normally; a public work outside them shows only its title and a plain state, never a Helix card or action.
 */
function PublishedLayer({ data, producer, asOf }: { data: ConstellationData; producer: string | null; asOf: string | null }) {
  const nav = useNavigate()
  const label = (id: string) => data.nodes.find((n) => n.id === id)?.label ?? data.culturalNodes?.find((n) => n.id === id)?.label ?? null
  const outside = new Map((data.culturalNodes ?? []).map((n) => [n.id, n]))
  const groups = new Map<string, CulturalEdge[]>()
  for (const e of data.culturalEdges ?? []) { if (!label(e.from) || !label(e.to)) continue; groups.set(e.relation, [...(groups.get(e.relation) ?? []), e]) }
  const end = (id: string) => {
    const o = outside.get(id)
    if (o) return <span>{o.label}{o.year ? <span className="muted"> {o.year}</span> : null} <span className="muted" style={{ fontSize: 12 }}>· {AVAILABILITY_TEXT[(o.availability as CulturalAvailability)] ?? 'Not in your libraries'}</span></span>
    return <button onClick={() => nav(`/title/${id}`)} style={{ border: 0, background: 'none', color: 'var(--c-text)', padding: 0, font: '500 14px var(--font)' }}>{label(id)}</button>
  }
  return (
    <section aria-label="Published relationships" style={{ marginTop: 20, maxWidth: 760 }}>
      <div className="t-label" style={{ marginBottom: 4 }}>PUBLISHED RELATIONSHIPS{producer ? ` · ${producer.toUpperCase()}` : ''}</div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 8px', lineHeight: 1.5 }}>Statements by the publisher{asOf ? ` (package of ${new Date(asOf).toLocaleDateString()})` : ''}. They are not scored and Helix did not verify them.</p>
      {[...groups.entries()].map(([rel, es]) => (
        <div key={rel} style={{ marginBottom: 12 }}>
          <div className="t-label" style={{ fontSize: 10, marginBottom: 4 }}>{predicateText(rel).toUpperCase()}</div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{es.map((e) => <li key={e.id} style={{ fontSize: 14, padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,.06)' }}>
            <span className="chip" style={{ fontSize: 10, marginRight: 8 }}>PUBLISHED</span>{end(e.from)} <span className="muted">{predicateText(rel).toLowerCase()}</span> {end(e.to)}
            {e.note && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{e.note}</div>}</li>)}</ul></div>))}
    </section>)
}
