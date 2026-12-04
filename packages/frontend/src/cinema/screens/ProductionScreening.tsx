import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CaretLeft } from '@phosphor-icons/react'
import type { WatchState } from '@helix/shared'
import { useSource, useStage } from '../CinemaContext'
import { Key } from '../components/Key'
import { Thread } from '../components/Thread'
import { LoadingGrid } from '../components/States'
import { getPlaybackSource, type PlaybackSource, type PlaybackCode } from '../../api/playback'
import { getWatchState, onProgressConflict, resolveProgressConflict } from '../../api/watchstate'
import { getEpisode, getNextEpisode, getShowUpNext } from '../../api/tv'
import { switchedResume } from '../../lib/switchResume'
import { getViewerPreferences } from '../../api/playbackEngine'
import { usePlaybackRefresh } from '../../hooks/usePlaybackRefresh'
import { LocalEnginePlayer } from '../../components/player/LocalEnginePlayer'
import { DirectPlayer, PlayerUnavailable } from '../../pages/MediaDetail'

/**
 * Screening over the qualified Helix browser player. This component does not play media itself: it
 * resolves which item to play, loads the viewer's own saved place and a session-bound source, and hands
 * both to the existing LocalEnginePlayer / DirectPlayer (decision engine, session lifecycle, revision-safe
 * progress, failover, resume choice). The Thread shows only the last place the server CONFIRMED.
 */
const fmt = (sec: number) => { const t = Math.max(0, Math.floor(sec)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), r = t % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}` }

export function ProductionScreening() {
  const { id } = useParams(); const [q] = useSearchParams()
  const s = useSource(); const nav = useNavigate()
  const t = id ? s.title(id) : undefined
  const [itemId, setItemId] = useState<string | null>(null)
  const [resolveErr, setResolveErr] = useState('')
  useStage(t?.id, 0.5)

  useEffect(() => { if (id && !t) void s.ensureTitle?.(id) }, [id, t, s])

  // Which media item plays: a film is itself; a series plays the chosen episode, else the saved place, else Up Next.
  useEffect(() => {
    if (!t) return
    setItemId(null); setResolveErr('')
    if (t.kind === 'film') { setItemId(t.id); return }
    let on = true
    void (async () => {
      await s.ensureTitle?.(t.id)
      const cur = s.title(t.id)!
      const eps = (cur.seasons ?? []).flat()
      const want = q.get('ep')
      const pick = want ? eps.find((e) => `${e.season}-${e.number}` === want) : undefined
      if (pick?.id) return on && setItemId(pick.id)
      const prog = s.progress(t.id)?.episode
      const saved = prog && eps.find((e) => e.season === prog.season && e.number === prog.number)
      if (saved?.id && q.get('from') !== 'start') return on && setItemId(saved.id)
      const up = await getShowUpNext(t.id)
      if (on && up.ok && up.data.episode) return setItemId(up.data.episode.id)
      const first = eps.find((e) => e.playable !== false && e.id)
      if (on) first?.id ? setItemId(first.id) : setResolveErr('No playable episode is available.')
    })()
    return () => { on = false }
  }, [t?.id, q.get('ep'), q.get('from')]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!t) return <Shell><div style={{ padding: 28 }}><LoadingGrid label="Opening…" count={3} /></div></Shell>
  return (
    <Shell>
      <Header title={t.title} onBack={() => nav(-1)} />
      {resolveErr ? <Notice text={resolveErr} /> : itemId ? <Playback key={itemId} itemId={itemId} titleId={t.id} fromStart={q.get('from') === 'start'} /> : <div role="status" style={{ padding: 28 }} className="muted">Preparing playback…</div>}
    </Shell>)
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div data-screen-label="Screening" className="screening-host" style={{ position: 'absolute', inset: 0, zIndex: 40, display: 'flex', flexDirection: 'column', background: 'rgba(5,5,6,.82)', overflow: 'auto' }}>{children}</div>
}
function Header({ title, onBack, sub }: { title: string; onBack: () => void; sub?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 20px', flex: 'none' }}>
      <Key style={{ minHeight: 34, height: 34, padding: '0 14px 0 10px', fontSize: 13, background: 'rgba(5,5,6,.6)' }} onClick={onBack}><CaretLeft aria-hidden />Back</Key>
      <div style={{ minWidth: 0 }}><div style={{ font: '300 22px var(--font)', letterSpacing: '-.02em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>{sub && <div className="muted" style={{ fontSize: 13 }}>{sub}</div>}</div>
    </div>)
}
function Notice({ text }: { text: string }) { return <div role="alert" className="banner" style={{ margin: '0 20px' }}><span className="dot" style={{ background: 'var(--c-attn)' }} />{text}</div> }

function Playback({ itemId, titleId, fromStart }: { itemId: string; titleId: string; fromStart: boolean }) {
  const s = useSource(); const nav = useNavigate()
  const [raw, setRaw] = useState<PlaybackSource | null>(null)
  const [unavailable, setUnavailable] = useState<{ reason: string; code: PlaybackCode | null; nodeName: string | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [ws, setWs] = useState<WatchState | null>(null)
  const [wsLoaded, setWsLoaded] = useState(false)
  const [conflict, setConflict] = useState<WatchState | null>(null)
  // "Continue on another copy" arrives with the confirmed position; it is the viewer's choice, so it is applied without asking.
  const switched = switchedResume(useLocation().state)
  const [override, setOverride] = useState<number | null>(fromStart ? 0 : switched)
  const [next, setNext] = useState<{ id: string; label: string } | 'finished' | null>(null)
  const [autoplay, setAutoplay] = useState(true)
  const [proxyError, setProxyError] = useState('')
  const [epLabel, setEpLabel] = useState('')

  useEffect(() => { void getViewerPreferences().then((r) => { if (r.ok) setAutoplay((r.data as { autoplayNext?: boolean }).autoplayNext !== false) }) }, [])
  useEffect(() => onProgressConflict((c) => { if (c.mediaItemId === itemId) setConflict(c.current) }), [itemId])
  useEffect(() => {
    let on = true
    setLoading(true); setWsLoaded(false)
    void getWatchState(itemId).then((r) => { if (on) { setWs(r.ok ? r.data : null); setWsLoaded(true) } })
    void getPlaybackSource(itemId).then((r) => {
      if (!on) return
      if (r.ok && !r.data.unavailable) setRaw(r.data.source)
      else if (r.ok && r.data.unavailable) setUnavailable({ reason: r.data.reason, code: r.data.code, nodeName: r.data.nodeName ?? null })
      else setUnavailable({ reason: 'Could not fetch playback source.', code: 'unavailable', nodeName: null })
      setLoading(false)
    })
    const eps = (s.title(titleId)?.seasons ?? []).flat().find((e) => e.id === itemId)
    setEpLabel(eps ? `S${eps.season} E${eps.number} · ${eps.title}` : '')
    return () => { on = false }
  }, [itemId, titleId, s])

  // Leaving playback: refresh this title's progress from the server so Ambient, Detail and Library agree.
  useEffect(() => () => { void s.refreshProgress?.(titleId) }, [titleId, s])

  const refreshable = raw && (raw.code === 'local_playable' || raw.code === 'remote_direct') ? raw : null
  const { source, refreshError } = usePlaybackRefresh(refreshable, itemId)
  const saved = override ?? (ws && !ws.completed ? ws.position_seconds : 0)

  const onEnded = useCallback(async () => {
    const n = await getNextEpisode(itemId)
    if (n.ok) setNext({ id: n.data.episode.id, label: `S${n.data.episode.seasonNumber} E${n.data.episode.episodeNumber} · ${n.data.episode.title}` }); else setNext('finished')
  }, [itemId])
  const playNext = useCallback((nid: string) => { const e = (s.title(titleId)?.seasons ?? []).flat().find((x) => x.id === nid); nav(e ? `/watch/${titleId}?ep=${e.season}-${e.number}` : `/watch/${titleId}`, { replace: true }) }, [nav, s, titleId])
  const timer = useRef<number>()
  useEffect(() => { window.clearTimeout(timer.current); if (autoplay && next && next !== 'finished') timer.current = window.setTimeout(() => playNext(next.id), 8000); return () => window.clearTimeout(timer.current) }, [next, autoplay, playNext])

  const isEpisode = (s.title(titleId)?.kind ?? 'film') === 'series'
  const thread = useMemo(() => ws && ws.duration_seconds ? { f: Math.min(1, ws.position_seconds / ws.duration_seconds), left: Math.max(0, Math.ceil((ws.duration_seconds - ws.position_seconds) / 60)), done: ws.completed } : null, [ws])
  const player = loading || !wsLoaded ? <div role="status" className="muted" style={{ padding: 28 }}>Checking playback source…</div>
    : source && source.code === 'local_playable' ? (
      <LocalEnginePlayer key={`${itemId}:${override ?? 'saved'}`} mediaItemId={itemId} title={epLabel} resumePosition={saved} askToResume={override === null}
        onProgressSaved={setWs} onEnded={isEpisode ? onEnded : undefined} fallbackStreamUrl={source.streamUrl} />)
    : source ? (<>
      <DirectPlayer key={`${itemId}:${override ?? 'saved'}`} source={source} mediaItemId={itemId} mediaItemKind={isEpisode ? 'episode' : 'movie'} initialPosition={saved} onProgressSaved={setWs}
        refreshError={refreshError} onProxyError={() => setProxyError('This Home couldn’t reach the Trusted Home. The remote Home may be offline.')} resumeConfirmed={override !== null} />
      {proxyError && <Notice text={proxyError} />}</>)
    : <PlayerUnavailable reason={unavailable?.reason ?? 'Playback is not available.'} code={unavailable?.code} nodeName={unavailable?.nodeName} />
  return (
    <div style={{ padding: '0 20px 28px', maxWidth: 1280, width: '100%', margin: '0 auto' }}>
      {epLabel && <div className="t-label" style={{ marginBottom: 10 }}>{epLabel}</div>}
      {thread && <div style={{ maxWidth: 420, marginBottom: 12 }}><Thread fraction={thread.f} state={thread.done ? 'watched' : 'saved'} minutesLeft={thread.done ? undefined : thread.left} /></div>}
      {conflict && <div role="alert" className="banner" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ flex: 1, minWidth: 220 }}>Your progress changed on another device (now at {fmt(conflict.position_seconds)}). Helix kept the newer progress and paused saving from this screen.</span>
        <Key variant="primary" onClick={() => { const c = resolveProgressConflict(itemId, 'adopt'); if (c) { setWs(c); setOverride(c.position_seconds) } setConflict(null) }}>Continue from {fmt(conflict.position_seconds)}</Key>
        <Key onClick={() => { resolveProgressConflict(itemId, 'keep'); setConflict(null) }}>Keep my position here</Key></div>}
      <div className="classic-host">{player}</div>
      {next && (
        <div role="status" className="banner" style={{ marginTop: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>{next === 'finished' ? 'You have reached the end of this series.' : `Next: ${next.label}${autoplay ? ' · starting in a moment' : ''}`}</span>
          {next !== 'finished' && <Key variant="primary" onClick={() => playNext(next.id)}>Play next</Key>}
          <Key onClick={() => { setNext(null); if (next === 'finished') nav(`/title/${titleId}`, { replace: true }) }}>{next === 'finished' ? 'Back to series' : 'Stay here'}</Key></div>)}
    </div>)
}

/**
 * Media-item links (`/media/:id`): the failover prompt's "Continue from <Home>" and links from the classic console name a
 * media item, not a Cinema title. An episode opens its show's Screening at that episode; anything else opens its own.
 * The navigation state (the confirmed resume position of a switch) is carried over.
 */
export function MediaLink() {
  const { id } = useParams(); const loc = useLocation(); const nav = useNavigate()
  useEffect(() => {
    if (!id) return
    let on = true
    void getEpisode(id).then((r) => {
      if (!on) return
      nav(r.ok ? `/watch/${r.data.showId}?ep=${r.data.seasonNumber}-${r.data.episodeNumber}` : `/watch/${id}`, { replace: true, state: loc.state })
    })
    return () => { on = false }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div role="status" className="muted" style={{ padding: 28 }}>Opening…</div>
}
