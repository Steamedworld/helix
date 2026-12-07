import { getHomeFeed, getHistory, getWatchlist, setWatchlist } from '../../api/personal'
import { getWatchState } from '../../api/watchstate'
import { getCredits, listCollections, getCollection, listGenres, searchLibrary, getDiscoveryCapabilities, getSimilarTitles } from '../../api/library'
import type { ItemCard, SearchParams } from '../../api/library'
import { getShow, getSeasonEpisodes, getEpisode } from '../../api/tv'
import { getMediaItem } from '../../api/media'
import type { AuthUser } from '../../api/auth'
import type {
  ActivityEntry, Collection, CinemaSource, CinemaTitle, Device, Episode, Home, HomeState, Lane, Lease,
  LibraryQuery, Member, Progress, DiscoveryState, TitleWhy, SearchUnderstanding,
} from './types'

/**
 * Production adapter: maps the existing Helix API (/home, /search, /collections, /me/*, /shows, /episodes,
 * /media) onto the Cinema OS `CinemaSource` contract. Everything it returns comes from the signed-in
 * viewer's permission-filtered responses. It has no fixtures and never falls back to demonstration data:
 * when the Home cannot be reached, `homeState()` is 'unreachable' and `unavailableReason()` says why.
 */

const PAGE = 100
const INITIAL_LIBRARY = 200
const CONCURRENCY = 4

export const hueOf = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h % 360 }

function minutes(seconds: number | null | undefined) { return seconds ? Math.max(1, Math.round(seconds / 60)) : 0 }

export function cardToTitle(c: ItemCard): CinemaTitle {
  const kind = c.kind === 'show' ? 'series' : 'film'
  const backdrop = c.backdropUrl ?? c.posterUrl ?? ''
  return {
    id: c.id, title: c.title, kind, genre: c.genres[0] ?? '', year: c.year ?? 0, runtimeMin: minutes(c.runtimeSeconds),
    director: '', country: '', hue: hueOf(c.id), quality: '', audio: '',
    sources: c.remote ? ['remote'] : ['home'], cast: [], synopsis: c.overview ?? '',
    art: { backdrop, thumb: c.backdropUrl ?? c.posterUrl ?? '', poster: c.posterUrl, framing: c.backdropUrl ? 'clean' : 'provisional' },
  }
}

export function cardProgress(titleId: string, c: ItemCard, episode?: { season: number; number: number }): Progress | undefined {
  const p = c.progress
  if (!p) return undefined
  const dur = p.durationSeconds ?? (c.runtimeSeconds ?? 0)
  if (p.completed) return { titleId, fraction: 1, minutesLeft: 0, state: 'watched', episode }
  if (!dur || p.positionSeconds <= 0) return undefined
  const fraction = Math.min(1, p.positionSeconds / dur)
  return { titleId, fraction, minutesLeft: Math.max(1, Math.ceil((dur - p.positionSeconds) / 60)), state: 'saved', episode }
}

function relative(iso: string): string {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return ''
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const q = [...items]
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { for (let x = q.shift(); x !== undefined; x = q.shift()) await fn(x) }))
}

export function createHelixSource(user: AuthUser): CinemaSource {
  const titles = new Map<string, CinemaTitle>()
  const progress = new Map<string, Progress>()
  const detailed = new Set<string>()
  const epToShow = new Map<string, string>()
  let lanes: Lane[] = []
  let watchlist: string[] = []
  let history: Array<{ titleId: string; when: string; episodeLabel?: string }> = []
  let collections: Collection[] = []
  let genres: string[] = []
  let libraryIds: string[] = []
  const queryResults = new Map<string, string[]>()
  const queryWhy = new Map<string, Map<string, TitleWhy>>()
  const queryUnderstanding = new Map<string, SearchUnderstanding>()
  const queryInFlight = new Set<string>()
  const similarResults = new Map<string, { ids: string[]; method: 'meaning' | 'metadata' | null }>()
  const similarInFlight = new Set<string>()
  let discoveryState: DiscoveryState = { mode: 'lexical', semantic: false }
  let collectionsLoaded = false
  let state: HomeState = 'loading'
  let reason: string | undefined
  let ver = 0
  let generation = 0
  const listeners = new Set<() => void>()
  const bump = () => { ver++; listeners.forEach((l) => l()) }
  const fail = (why: string) => { state = 'unreachable'; reason = why; bump() }

  const remember = (c: ItemCard) => { const t = titles.get(c.id); const n = cardToTitle(c); titles.set(c.id, t ? { ...n, ...detailFields(t) } : n); return c.id }
  const detailFields = (t: CinemaTitle) => ({ director: t.director, country: t.country, cast: t.cast, quality: t.quality, audio: t.audio, seasons: t.seasons, genre: t.genre || '' })

  /** Resolve a card to the title id it belongs to: shows and films are themselves; an episode belongs to its show. */
  async function titleIdFor(c: ItemCard): Promise<string | undefined> {
    if (c.kind !== 'episode') { remember(c); const p = cardProgress(c.id, c); if (p) progress.set(c.id, p); return c.id }
    let showId = epToShow.get(c.id)
    if (!showId) { const e = await getEpisode(c.id); if (!e.ok) return undefined; showId = e.data.showId; epToShow.set(c.id, showId) }
    if (!titles.has(showId)) {
      const s = await getShow(showId); if (!s.ok) return undefined
      titles.set(showId, {
        id: showId, title: s.data.title, kind: 'series', genre: '', year: s.data.year ?? 0, runtimeMin: minutes(c.runtimeSeconds),
        director: '', country: '', hue: hueOf(showId), quality: '', audio: '', sources: [c.remote ? 'remote' : 'home'], cast: [],
        synopsis: s.data.overview ?? '',
        art: { backdrop: s.data.backdropUrl ?? s.data.posterUrl ?? '', thumb: s.data.backdropUrl ?? s.data.posterUrl ?? '', poster: s.data.posterUrl, framing: s.data.backdropUrl ? 'clean' : 'provisional' },
      })
    }
    const p = cardProgress(showId, c, c.seasonNumber != null && c.episodeNumber != null ? { season: c.seasonNumber, number: c.episodeNumber } : undefined)
    if (p && (!progress.get(showId) || progress.get(showId)!.state === 'watched')) progress.set(showId, p)
    return showId
  }

  async function ensureDetail(id: string) {
    if (detailed.has(id)) return
    detailed.add(id)
    const t = titles.get(id)
    const [credits, media] = await Promise.all([getCredits(id), t?.kind === 'series' ? Promise.resolve(undefined) : getMediaItem(id)])
    const cur = titles.get(id); if (!cur) return
    const next: CinemaTitle = { ...cur }
    if (credits.ok) {
      next.genre = credits.data.genres[0] ?? next.genre
      next.director = credits.data.people.filter((p) => p.role === 'director').map((p) => p.name).join(', ')
      next.cast = credits.data.people.filter((p) => p.role === 'cast').slice(0, 8).map((p) => ({ name: p.name, role: p.character ?? 'Cast' }))
    }
    if (media && media.ok) {
      const v = media.data.versions[0]
      next.quality = v?.quality_label ?? (v?.resolution_height ? `${v.resolution_height}p` : '')
      next.audio = v?.audio_codec ?? ''
      next.runtimeMin = minutes(media.data.runtime_seconds) || next.runtimeMin
    }
    if (cur.kind === 'series') {
      const show = await getShow(id)
      if (show.ok) {
        const seasons = [...show.data.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber)
        const lists: Episode[][] = []
        await pool(seasons, CONCURRENCY, async (s) => {
          const eps = await getSeasonEpisodes(s.id)
          if (!eps.ok) return
          lists[seasons.indexOf(s)] = [...eps.data].sort((a, b) => a.episodeNumber - b.episodeNumber).map((e) => {
            epToShow.set(e.id, id)
            const ws = e.watchState
            return {
              id: e.id, season: e.seasonNumber, number: e.episodeNumber, title: e.episodeTitle ?? e.title, runtimeMin: minutes(e.runtime),
              watched: !!ws?.completed,
              fraction: ws && !ws.completed && ws.duration_seconds ? Math.min(1, ws.position_seconds / ws.duration_seconds) : undefined,
              playable: e.hasPlayableFile,
            }
          })
        })
        next.seasons = lists.filter(Boolean)
        const all = next.seasons.flat()
        if (all.length) next.runtimeMin = Math.round(all.reduce((a, e) => a + e.runtimeMin, 0) / all.length)
        const resume = all.find((e) => e.fraction && e.fraction > 0)
        if (resume) { const dur = resume.runtimeMin; progress.set(id, { titleId: id, episode: { season: resume.season, number: resume.number }, fraction: resume.fraction!, minutesLeft: Math.max(1, Math.round(dur * (1 - resume.fraction!))), state: 'saved' }) }
      }
    }
    titles.set(id, next)
    bump()
  }

  async function load() {
    const gen = ++generation
    state = 'loading'; reason = undefined; bump()
    const caps = await getDiscoveryCapabilities()
    if (caps.ok && (caps.data.mode !== discoveryState.mode || caps.data.semantic !== discoveryState.semantic || (caps.data.constellations === true) !== (discoveryState.constellations === true) || (caps.data.curator === true) !== (discoveryState.curator === true) || (caps.data.ask === true) !== (discoveryState.ask === true))) {
      discoveryState = { mode: caps.data.mode, semantic: caps.data.semantic, constellations: caps.data.constellations === true, curator: caps.data.curator === true, ask: caps.data.ask === true }
      queryResults.clear(); queryWhy.clear(); queryUnderstanding.clear()
    }
    const home = await getHomeFeed()
    if (gen !== generation) return
    if (!home.ok) return fail(`Helix could not load your library. ${home.error ?? 'The Home did not answer.'}`)
    const out: Lane[] = []
    for (const row of home.data.rows) {
      const ids: string[] = []
      const resolved: Array<string | undefined> = new Array(row.items.length)
      await pool(row.items.map((c, i) => [c, i] as const), CONCURRENCY, async ([c, i]) => { resolved[i] = await titleIdFor(c) })
      for (const id of resolved) if (id && !ids.includes(id)) ids.push(id)
      if (!ids.length) continue
      const id: Lane['id'] = row.kind === 'continue' ? 'continue' : row.kind === 'next_up' ? 'nextup' : row.kind === 'watchlist' ? 'watchlist'
        : row.kind === 'recommended' ? 'foryou' : row.kind === 'recently_added' ? 'recent' : row.id.startsWith('because:') ? (row.id as Lane['id']) : (row.id as Lane['id'])
      out.push({ id, label: row.title, titleIds: ids })
    }
    lanes = out
    const [wl, hist, gen2, lib] = await Promise.all([getWatchlist(100), getHistory(50), listGenres(), searchLibrary({ sort: 'title', kind: ['movie', 'show'], limit: PAGE })])
    if (gen !== generation) return
    if (wl.ok) { watchlist = []; for (const c of wl.data.items) { const id = await titleIdFor(c); if (id) watchlist.push(id) } }
    if (hist.ok) {
      history = []
      for (const c of hist.data.items) {
        const id = await titleIdFor(c); if (!id) continue
        history.push({ titleId: id, when: relative(c.progress?.updatedAt ?? c.addedAt), episodeLabel: c.kind === 'episode' && c.seasonNumber != null ? `S${c.seasonNumber} E${c.episodeNumber} · ${c.episodeTitle ?? c.title}` : undefined })
      }
    }
    if (gen2.ok) genres = gen2.data.map((g) => g.genre).sort()
    if (lib.ok) {
      libraryIds = lib.data.items.map(remember)
      for (const c of lib.data.items) { const p = cardProgress(c.id, c); if (p && !progress.has(c.id)) progress.set(c.id, p) }
      let offset = PAGE
      while (offset < Math.min(lib.data.total, INITIAL_LIBRARY)) {
        const more = await searchLibrary({ sort: 'title', kind: ['movie', 'show'], limit: PAGE, offset })
        if (!more.ok) break
        libraryIds.push(...more.data.items.map(remember)); offset += PAGE
      }
    }
    state = libraryIds.length === 0 && lanes.length === 0 ? 'empty' : 'normal'
    bump()
  }

  const queryKey = (q: LibraryQuery) => JSON.stringify([q.kind ?? 'all', q.genre ?? '', q.q ?? '', q.sort ?? 'title', q.interpret ? 1 : 0, q.drop ?? [], q.adjust ?? {}])
  const toParams = (q: LibraryQuery): SearchParams => ({
    q: q.q || undefined, kind: q.kind && q.kind !== 'all' ? [q.kind === 'film' ? 'movie' : 'show'] : ['movie', 'show'],
    genre: q.genre ? [q.genre] : undefined, sort: q.q ? 'relevance' : q.sort === 'year' ? 'year' : q.sort === 'recent' ? 'added' : 'title', limit: PAGE,
    // Classic search is unchanged unless an administrator enabled intelligence; then text queries are explained.
    ...(q.q && discoveryState.mode !== 'lexical' ? { mode: discoveryState.mode, explain: true } : {}),
    // Only the Search screen asks the Home to interpret; Library filters search the words as typed.
    ...(q.q && q.interpret ? { interpret: true, drop: q.drop, adjust: q.adjust } : {}),
  })

  const source: CinemaSource = {
    kind: 'helix',
    label: 'Helix',
    titles: () => [...titles.values()],
    title: (id) => titles.get(id),
    library(q) {
      const ids = queryResults.get(queryKey(q))
      let out: CinemaTitle[]
      if (ids) out = ids.map((i) => titles.get(i)).filter((t): t is CinemaTitle => !!t)
      else {
        // Until the server answers, filter what is already loaded. Nothing is invented.
        out = libraryIds.map((i) => titles.get(i)).filter((t): t is CinemaTitle => !!t)
        if (q.kind && q.kind !== 'all') out = out.filter((t) => t.kind === q.kind)
        if (q.genre) out = out.filter((t) => t.genre === q.genre)
        if (q.q) { const n = q.q.toLowerCase(); out = out.filter((t) => [t.title, t.genre, String(t.year)].join(' ').toLowerCase().includes(n)) }
        if (q.sort === 'year') out = [...out].sort((a, b) => b.year - a.year)
      }
      if (q.source && q.source !== 'all') out = out.filter((t) => t.sources.includes(q.source!))
      return out
    },
    lanes: () => lanes,
    progress: (id) => progress.get(id),
    continueWatching: () => (lanes.find((l) => l.id === 'continue')?.titleIds ?? []).map((id) => progress.get(id)).filter((p): p is Progress => !!p && p.state !== 'watched'),
    history: () => history,
    watchlist: () => watchlist,
    toggleWatchlist(id) {
      const on = !watchlist.includes(id)
      watchlist = on ? [id, ...watchlist] : watchlist.filter((x) => x !== id); bump()
      void setWatchlist(id, on).then((r) => { if (!r.ok) { watchlist = on ? watchlist.filter((x) => x !== id) : [id, ...watchlist]; bump() } })
    },
    collections: () => collections,
    homes: (): Home[] => [{ id: 'home', name: 'This Home', reachable: state !== 'unreachable', permission: user.role === 'admin' ? 'own' : 'play', libraries: [] }],
    members: (): Member[] => [{ id: user.id, name: user.display_name, role: user.role === 'admin' ? 'Owner' : 'Member', me: true }],
    devices: (): Device[] => [],
    leases: (): Lease[] => [],
    activity: (): ActivityEntry[] => [],
    genres: () => genres,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    version: () => ver,
    homeState: () => state,
    setHomeState(s) { if (s === 'normal') void load() },
    unavailableReason: () => reason,
    ensureTitle(id) { if (titles.has(id)) return ensureDetail(id); return (async () => { const m = await getMediaItem(id); if (m.ok && (m.data.kind === 'movie' || m.data.kind === 'show')) { titles.set(id, cardToTitle({ id, kind: m.data.kind, title: m.data.title, year: m.data.year, overview: m.data.overview, libraryId: m.data.library_id, parentId: m.data.parent_id, seasonNumber: null, episodeNumber: null, episodeTitle: null, runtimeSeconds: m.data.runtime_seconds, contentRating: m.data.content_rating, posterUrl: m.data.posterUrl ?? null, backdropUrl: m.data.backdropUrl ?? null, genres: [], addedAt: m.data.created_at, available: true, remote: false, progress: null })); await ensureDetail(id) } })() },
    ensureLibrary(q) {
      const key = queryKey(q)
      if (queryResults.has(key) || queryInFlight.has(key)) return
      queryInFlight.add(key)
      void searchLibrary(toParams(q)).then((r) => {
        queryInFlight.delete(key)
        if (!r.ok) return
        queryResults.set(key, r.data.items.map(remember))
        const why = new Map<string, TitleWhy>()
        for (const c of r.data.items) {
          if (c.reasons?.length) why.set(c.id, { by: [], terms: [], reasons: c.reasons })
          else if (c.why?.by) why.set(c.id, { by: c.why.by, terms: c.why.terms ?? [] })
        }
        queryWhy.set(key, why)
        if (r.data.intent) {
          const i = r.data.interpretation
          queryUnderstanding.set(key, { intent: r.data.intent, summary: i?.summary, understood: i?.understood ?? [], removed: i?.removed ?? [], unsupported: i?.unsupported ?? [], notices: i?.notices ?? [], relaxations: i?.relaxations ?? [], ...(r.data.interpretDegraded ? { busy: true } : {}) })
        } else queryUnderstanding.delete(key)
        bump()
      })
    },
    discovery: () => discoveryState,
    matchWhy: (q, id) => queryWhy.get(queryKey(q))?.get(id),
    understanding: (q) => queryUnderstanding.get(queryKey(q)),
    similar: (id) => similarResults.get(id),
    ensureSimilar(id) {
      if (similarResults.has(id) || similarInFlight.has(id)) return
      similarInFlight.add(id)
      void getSimilarTitles(id).then((r) => {
        similarInFlight.delete(id)
        if (!r.ok) return
        similarResults.set(id, { ids: r.data.items.map(remember), method: r.data.method }); bump()
      })
    },
    ensureCollections() {
      if (collectionsLoaded) return
      collectionsLoaded = true
      void (async () => {
        const list = await listCollections(); if (!list.ok) { collectionsLoaded = false; return }
        const out: Collection[] = []
        await pool(list.data.slice(0, 40), CONCURRENCY, async (c) => {
          const d = await getCollection(c.id); if (!d.ok) return
          const ids: string[] = []
          for (const it of d.data.items) { const id = await titleIdFor(it); if (id && !ids.includes(id)) ids.push(id) }
          out.push({ id: c.id, title: c.name, type: c.kind === 'intelligent' ? 'Intelligent' : c.kind === 'smart' ? 'Smart' : 'Manual', scope: c.visibility === 'household' ? 'Household' : 'Private', rule: c.description ?? (c.kind === 'intelligent' ? 'Follows themes in your library' : c.kind === 'smart' ? 'Updates automatically' : 'Chosen by hand'), titleIds: ids })
        })
        collections = out.sort((a, b) => a.title.localeCompare(b.title)); bump()
      })()
    },
    async refreshProgress(id) {
      const t = titles.get(id); if (!t) return
      if (t.kind === 'series') { detailed.delete(id); progress.delete(id); await ensureDetail(id) }
      else {
        const r = await getWatchState(id)
        if (r.ok) {
          const ws = r.data
          if (!ws) progress.delete(id)
          else if (ws.completed) progress.set(id, { titleId: id, fraction: 1, minutesLeft: 0, state: 'watched' })
          else if (ws.duration_seconds && ws.position_seconds > 0) progress.set(id, { titleId: id, fraction: Math.min(1, ws.position_seconds / ws.duration_seconds), minutesLeft: Math.max(1, Math.ceil((ws.duration_seconds - ws.position_seconds) / 60)), state: 'saved' })
        }
      }
      // Continue Watching membership follows the confirmed state.
      const p = progress.get(id); const inProgress = !!p && p.state !== 'watched'
      const has = lanes.some((l) => l.id === 'continue' && l.titleIds.includes(id))
      if (inProgress && !has) { const rest = lanes.filter((l) => l.id !== 'continue'); lanes = [{ id: 'continue', label: 'Continue watching', titleIds: [id, ...(lanes.find((l) => l.id === 'continue')?.titleIds ?? [])] }, ...rest] }
      else if (!inProgress && has) lanes = lanes.map((l) => l.id === 'continue' ? { ...l, titleIds: l.titleIds.filter((x) => x !== id) } : l).filter((l) => l.titleIds.length)
      bump()
    },
    reload() { void load() },
    viewer: () => ({ id: user.id, name: user.display_name, role: user.role }),
  }
  void load()
  return source
}
