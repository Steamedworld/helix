import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const api = vi.hoisted(() => ({
  getHomeFeed: vi.fn(), getHistory: vi.fn(), getWatchlist: vi.fn(), setWatchlist: vi.fn(),
  getCredits: vi.fn(), listCollections: vi.fn(), getCollection: vi.fn(), listGenres: vi.fn(), searchLibrary: vi.fn(), getDiscoveryCapabilities: vi.fn(), getSimilarTitles: vi.fn(),
  getShow: vi.fn(), getSeasonEpisodes: vi.fn(), getEpisode: vi.fn(), getMediaItem: vi.fn(),
}))
vi.mock('../api/personal', () => ({ getHomeFeed: api.getHomeFeed, getHistory: api.getHistory, getWatchlist: api.getWatchlist, setWatchlist: api.setWatchlist }))
vi.mock('../api/library', () => ({ getCredits: api.getCredits, listCollections: api.listCollections, getCollection: api.getCollection, listGenres: api.listGenres, searchLibrary: api.searchLibrary, getDiscoveryCapabilities: api.getDiscoveryCapabilities, getSimilarTitles: api.getSimilarTitles }))
vi.mock('../api/tv', () => ({ getShow: api.getShow, getSeasonEpisodes: api.getSeasonEpisodes, getEpisode: api.getEpisode }))
vi.mock('../api/media', () => ({ getMediaItem: api.getMediaItem }))

import { createHelixSource } from './data/helixSource'

const card = (o: Record<string, unknown>) => ({
  id: 'x', kind: 'movie', title: 'T', year: 2020, overview: 'o', libraryId: 'l', parentId: null, seasonNumber: null, episodeNumber: null, episodeTitle: null,
  runtimeSeconds: 6000, contentRating: null, posterUrl: '/p.jpg', backdropUrl: '/b.jpg', genres: ['Drama'], addedAt: '2026-01-01T00:00:00Z', available: true, remote: false, progress: null, alsoOn: [], ...o,
})
const user = { id: 'u1', username: 'ines', display_name: 'Ines', role: 'user' as const }
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getWatchlist.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.getHistory.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.listGenres.mockResolvedValue({ ok: true, data: [{ genre: 'Drama', count: 1 }] })
  api.searchLibrary.mockResolvedValue({ ok: true, data: { items: [], total: 0, providers: [] } })
  api.getDiscoveryCapabilities.mockResolvedValue({ ok: true, data: { mode: 'lexical', semantic: false, similar: true } })
  api.getCredits.mockResolvedValue({ ok: true, data: { genres: ['Drama'], people: [] } })
})

describe('Helix production source', () => {
  it('maps the server’s rows to lanes using real titles and artwork only', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [
      { id: 'continue', kind: 'continue', title: 'Continue watching', items: [card({ id: 'f1', title: 'Arrival', progress: { positionSeconds: 3000, durationSeconds: 6000, completed: false, updatedAt: '' } })] },
      { id: 'recently_added', kind: 'recently_added', title: 'Recently added', items: [card({ id: 'f2', title: 'Dune', backdropUrl: null })] },
    ] } })
    const s = createHelixSource(user)
    expect(s.kind).toBe('helix')
    await settle()
    expect(s.lanes().map((l) => l.id)).toEqual(['continue', 'recent'])
    expect(s.progress('f1')).toMatchObject({ fraction: 0.5, minutesLeft: 50, state: 'saved' })
    expect(s.title('f2')!.art.framing).toBe('provisional') // no backdrop => blurred fill, never stretched
    expect(s.title('f1')!.art.backdrop).toBe('/b.jpg')
    expect(s.homeState()).toBe('normal')
  })

  it('never falls back to demonstration data when the Home is unavailable', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: false, error: 'Network error' })
    const s = createHelixSource(user)
    await settle()
    expect(s.homeState()).toBe('unreachable')
    expect(s.unavailableReason?.()).toBe('Helix could not load your library. Network error')
    expect(s.titles()).toEqual([])
    expect(s.lanes()).toEqual([])
    expect(s.devices()).toEqual([]); expect(s.leases()).toEqual([]); expect(s.activity()).toEqual([])
  })

  it('is empty, not fabricated, when the viewer can see nothing', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [] } })
    const s = createHelixSource(user)
    await settle()
    expect(s.homeState()).toBe('empty')
    expect(s.titles()).toHaveLength(0)
  })

  it('files an in-progress episode under its series and keeps episode identity', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [{ id: 'continue', kind: 'continue', title: 'Continue watching',
      items: [card({ id: 'e2', kind: 'episode', title: 'Pilot', seasonNumber: 1, episodeNumber: 2, progress: { positionSeconds: 600, durationSeconds: 1800, completed: false, updatedAt: '' } })] }] } })
    api.getEpisode.mockResolvedValue({ ok: true, data: { showId: 's1' } })
    api.getShow.mockResolvedValue({ ok: true, data: { id: 's1', title: 'Harbour', year: 2024, overview: '', posterUrl: '/sp.jpg', backdropUrl: '/sb.jpg', seasons: [{ id: 'se1', seasonNumber: 1 }, { id: 'se2', seasonNumber: 2 }] } })
    api.getSeasonEpisodes.mockImplementation(async (id: string) => ({ ok: true, data: id === 'se1'
      ? [{ id: 'e1', seasonNumber: 1, episodeNumber: 1, title: 'a', episodeTitle: 'A', runtime: 1800, hasPlayableFile: true, watchState: { position_seconds: 1800, duration_seconds: 1800, completed: true } }, { id: 'e2', seasonNumber: 1, episodeNumber: 2, title: 'b', episodeTitle: 'B', runtime: 1800, hasPlayableFile: true, watchState: { position_seconds: 600, duration_seconds: 1800, completed: false } }]
      : [{ id: 'e3', seasonNumber: 2, episodeNumber: 1, title: 'c', episodeTitle: 'C', runtime: 1800, hasPlayableFile: false, watchState: null }] }))
    const s = createHelixSource(user)
    await settle()
    expect(s.lanes()[0].titleIds).toEqual(['s1'])
    expect(s.progress('s1')).toMatchObject({ episode: { season: 1, number: 2 }, minutesLeft: 20 })
    await s.ensureTitle!('s1')
    const t = s.title('s1')!
    expect(t.seasons).toHaveLength(2)
    expect(t.seasons![0][0]).toMatchObject({ id: 'e1', watched: true })
    expect(t.seasons![0][1]).toMatchObject({ id: 'e2', watched: false, fraction: 1 / 3 })
    expect(t.seasons![1][0].playable).toBe(false)
  })

  it('rolls back a Watchlist change the server refused', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [{ id: 'recently_added', kind: 'recently_added', title: 'Recently added', items: [card({ id: 'f2' })] }] } })
    api.setWatchlist.mockResolvedValue({ ok: false, error: 'no' })
    const s = createHelixSource(user)
    await settle()
    s.toggleWatchlist('f2')
    expect(s.watchlist()).toEqual(['f2'])
    await settle()
    expect(s.watchlist()).toEqual([])
  })

  it('reports the signed-in viewer, one member per browser session', async () => {
    api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [] } })
    const s = createHelixSource(user)
    expect(s.members()).toEqual([{ id: 'u1', name: 'Ines', role: 'Member', me: true }])
    expect(s.viewer!()).toEqual({ id: 'u1', name: 'Ines', role: 'user' })
  })
})

describe('production bundle isolation', () => {
  // The production entry graph must never reach the demonstration adapter, fixtures, review controls or simulated screens.
  const root = resolve(__dirname)
  const read = (f: string) => readFileSync(f, 'utf8')
  const importsOf = (file: string) => [...read(file).matchAll(/from '(\.[^']+)'|import '(\.[^']+)'/g)].map((m) => m[1] ?? m[2])
  const resolveImport = (from: string, spec: string) => {
    const base = resolve(join(from, '..'), spec)
    for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts', '.css']) { try { if (statSync(base + ext).isFile()) return base + ext } catch { /* next */ } }
    return null
  }
  const graph = (entry: string) => {
    const seen = new Set<string>(); const stack = [entry]
    while (stack.length) {
      const f = stack.pop()!; if (seen.has(f)) continue; seen.add(f)
      if (!/\.(tsx?)$/.test(f)) continue
      for (const spec of importsOf(f)) { const r = resolveImport(f, spec); if (r && r.startsWith(root)) stack.push(r) }
    }
    return [...seen]
  }
  it('production.tsx reaches no demo module, fixture, Screening simulation or Control mock', () => {
    const files = graph(join(root, 'production.tsx')).map((f) => f.slice(root.length + 1))
    expect(files.length).toBeGreaterThan(8)
    for (const f of files) expect(f, f).not.toMatch(/^demo\/|^screens\/Entry\.tsx$|^entry|screens\/Screening|screens\/Control|screens\/Ecosystem|CinemaApp\.tsx/)
  })
})
