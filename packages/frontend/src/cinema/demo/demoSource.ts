import type {
  ActivityEntry, Collection, CinemaSource, CinemaTitle, Device, Episode, Home, HomeState, Lane,
  Lease, LibraryQuery, Member, Progress, ThreadState,
} from '../data/types'
import fixtures from './fixtures.json'
import artIndex from './artIndex.json'

// DEMONSTRATION ADAPTER. Deterministic, in-memory, fictional. Never part of a
// production bundle: it is only imported behind VITE_CINEMA_DEMO=1.

// Artwork is imported (not served from /public) so a build without VITE_CINEMA_DEMO=1 never contains it.
const ART_FILES = import.meta.glob('./art/**/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const artUrl = (rel: string) => ART_FILES['./' + rel]

interface RawTitle {
  id: string; t: string; kind: 'film' | 'series'; g: string; y: number; run: number; d: string; c: string
  hue: number; q: string; au: string; src: string[]; cast: string[][]; syn: string
  eds?: string[][]; seasons?: string[][]; noPoster?: boolean
}
type ArtEntry = { backdrop: string; thumb: string; poster?: string; hue: number; status: string }
const art = artIndex as unknown as Record<string, ArtEntry>

function toTitle(r: RawTitle): CinemaTitle {
  const a = art[r.id]
  const seasons: Episode[][] | undefined = r.seasons?.map((names, si) =>
    names.map((title, ei) => ({ season: si + 1, number: ei + 1, title, runtimeMin: r.run })))
  return {
    id: r.id, title: r.t, kind: r.kind, genre: r.g, year: r.y, runtimeMin: r.run, director: r.d, country: r.c,
    hue: a?.hue ?? r.hue, quality: r.q, audio: r.au, sources: r.src,
    cast: r.cast.map(([name, role]) => ({ name, role })), synopsis: r.syn,
    editions: r.eds?.map(([name, spec]) => ({ name, spec })), seasons,
    art: {
      backdrop: artUrl(a.backdrop), thumb: artUrl(a.thumb),
      poster: a.poster && !r.noPoster ? artUrl(a.poster) : null,
      framing: /^provisional/.test(a.status) ? 'provisional' : 'clean',
    },
  }
}

const F = fixtures as unknown as {
  T: RawTitle[]
  HOMES: Record<string, { n: string; full?: string; perm: Home['permission']; status?: Home['status']; since?: string; libs?: string[][]; sync?: string; ident?: string }>
  COLL: Array<{ id: string; t: string; type: 'Manual' | 'Smart'; scope: 'Household' | 'Private'; rule: string; ids: string[] }>
  DEVICES: Array<{ id: string; n: string; kind: string; ic: string; here?: boolean; seen: string; receiver?: Device['receiver'] }>
  LEASES: Array<{ dev: string; id: string; ep?: string; state: Lease['state']; size: string; exp: string; thread: Lease['thread']; pct: number; pct2?: number; dl?: number; note: string; expiring?: boolean }>
  MEMBERS: Array<{ id: string; n: string; role: string; me?: boolean }>
  ACTIVITY: string[][]
  FORYOU: string[]
  RECENT: string[]
}

export function createDemoSource(): CinemaSource {
  const titles = F.T.map(toTitle)
  const byId = new Map(titles.map((t) => [t.id, t]))
  const watchlist = new Set(['saltroad', 'glasshouse', 'tessellate'])
  const prog: Record<string, number> = { perihelion: 0.62, harbour: 0.34, nine: 0.12, meridian: 0.48, ledger: 0.36 }
  const done = new Set(['taurus', 'kite', 'understudy'])
  const threadOf: Record<string, ThreadState> = { harbour: 'waiting', meridian: 'two-places' }
  const listeners = new Set<() => void>()
  let ver = 0
  let hs: HomeState = 'normal'
  const bump = () => { ver++; listeners.forEach((l) => l()) }

  const progressFor = (id: string): Progress | undefined => {
    const t = byId.get(id)
    if (!t) return undefined
    if (done.has(id)) return { titleId: id, fraction: 1, minutesLeft: 0, state: 'watched' }
    const f = prog[id]
    if (!f) return undefined
    const state = threadOf[id] ?? 'saved'
    return {
      titleId: id, fraction: f, minutesLeft: Math.round(t.runtimeMin * (1 - f)), state,
      secondFraction: state === 'two-places' ? 0.65 : undefined,
      episode: t.seasons ? { season: 1, number: id === 'harbour' ? 3 : 2 } : undefined,
    }
  }

  const homes: Home[] = Object.entries(F.HOMES).map(([id, h]) => ({
    id, name: h.n, reachable: id !== 'okafor' || hs !== 'degraded', permission: h.perm, status: h.status, since: h.since,
    libraries: (h.libs ?? []).map(([name, access]) => ({ name, access })), sync: h.sync, identity: h.ident,
  }))

  return {
    kind: 'demo',
    label: 'Demonstration data · fictional library',
    titles: () => titles,
    title: (id) => byId.get(id),
    library(q: LibraryQuery) {
      let out = titles.filter((t) => t.id !== 'tapes' || !q.source || q.source === 'home')
      if (q.kind && q.kind !== 'all') out = out.filter((t) => t.kind === q.kind)
      if (q.genre) out = out.filter((t) => t.genre === q.genre)
      if (q.source && q.source !== 'all') out = out.filter((t) => t.sources.includes(q.source!))
      if (q.q) { const n = q.q.toLowerCase(); out = out.filter((t) => [t.title, t.genre, t.director, String(t.year), ...t.cast.map((c) => c.name)].join(' ').toLowerCase().includes(n)) }
      const order = F.RECENT
      return [...out].sort((a, b) => q.sort === 'year' ? b.year - a.year
        : q.sort === 'recent' ? (order.indexOf(a.id) + 99) % 100 - (order.indexOf(b.id) + 99) % 100
        : a.title.replace(/^(The|A|An) /, '').localeCompare(b.title.replace(/^(The|A|An) /, '')))
    },
    lanes(): Lane[] {
      return [
        { id: 'continue', label: 'Continue watching', titleIds: ['perihelion', 'harbour', 'meridian', 'ledger', 'nine'].filter((i) => prog[i] > 0 && !done.has(i)) },
        { id: 'foryou', label: 'For you', titleIds: F.FORYOU },
        { id: 'programme', label: `Programme · ${F.COLL[0].t}`, titleIds: F.COLL[0].ids },
        { id: 'recent', label: 'Recently added', titleIds: F.RECENT },
        { id: 'collections', label: 'Collections', titleIds: F.COLL.map((c) => c.ids[0]) },
      ]
    },
    progress: progressFor,
    continueWatching: () => ['perihelion', 'harbour', 'meridian', 'ledger', 'nine'].map(progressFor).filter((p): p is Progress => !!p && p.state !== 'watched'),
    history: () => [
      ...[...done].map((id, i) => ({ titleId: id, when: ['Yesterday', 'Sun', '12 Nov'][i % 3] })),
      { titleId: 'harbour', when: 'Today', episodeLabel: 'S1 E2 · The 06:40' },
    ],
    watchlist: () => [...watchlist],
    toggleWatchlist(id) { watchlist.has(id) ? watchlist.delete(id) : watchlist.add(id); bump() },
    collections: (): Collection[] => F.COLL.map((c) => ({ id: c.id, title: c.t, type: c.type, scope: c.scope, rule: c.rule, titleIds: c.ids })),
    homes: () => homes.map((h) => (h.id === 'okafor' ? { ...h, reachable: hs !== 'degraded' } : h)),
    members: (): Member[] => F.MEMBERS.map((m) => ({ id: m.id, name: m.n, role: m.role, me: m.me })),
    devices: (): Device[] => F.DEVICES.map((d) => ({ id: d.id, name: d.n, kind: d.kind, icon: d.ic, here: d.here, lastSeen: d.seen, receiver: d.receiver })),
    leases: (): Lease[] => F.LEASES.map((l) => ({
      deviceId: l.dev, titleId: l.id, episodeLabel: l.ep, state: l.state, size: l.size, expires: l.exp, thread: l.thread,
      pct: l.pct, pct2: l.pct2, downloadPct: l.dl, note: l.note, expiring: l.expiring,
    })),
    activity: (): ActivityEntry[] => F.ACTIVITY.map(([when, home, text]) => ({ when, home, text })),
    genres: () => [...new Set(titles.map((t) => t.genre))].sort(),
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    version: () => ver,
    homeState: () => hs,
    unavailableReason: () => 'Alder Row last answered at 19:52. Anything you’ve downloaded still plays.',
    recentSearches: () => ['Perihelion', 'documentary', 'Okafor', '2024'],
    setHomeState(s) { hs = s; bump() },
  }
}
