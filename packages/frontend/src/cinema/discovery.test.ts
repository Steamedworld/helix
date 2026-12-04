import { describe, it, expect, vi, beforeEach } from 'vitest'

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
  api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [] } })
  api.getWatchlist.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.getHistory.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.listGenres.mockResolvedValue({ ok: true, data: [] })
  api.searchLibrary.mockResolvedValue({ ok: true, data: { items: [], total: 0, providers: [] } })
  api.getCredits.mockResolvedValue({ ok: true, data: { genres: [], people: [] } })
})

describe('Cinema discovery (Helix Intelligence)', () => {
  it('keeps classic search untouched while intelligence is off', async () => {
    api.getDiscoveryCapabilities.mockResolvedValue({ ok: true, data: { mode: 'lexical', semantic: false, similar: true } })
    const s = createHelixSource(user); await settle()
    s.ensureLibrary?.({ q: 'grief' }); await settle()
    const call = api.searchLibrary.mock.calls.at(-1)![0]
    expect(call.mode).toBeUndefined(); expect(call.explain).toBeUndefined()
    expect(s.discovery?.().mode).toBe('lexical')
  })

  it('searches in the advertised mode, explains matches, and keeps meaning distinct from words', async () => {
    api.getDiscoveryCapabilities.mockResolvedValue({ ok: true, data: { mode: 'hybrid', semantic: true, similar: true } })
    api.searchLibrary.mockImplementation(async (p: { q?: string }) => ({ ok: true, data: p.q ? { items: [
      card({ id: 'a', title: 'Quiet House', why: { by: ['text', 'meaning'], terms: ['grief'], similarity: 0.8 } }),
      card({ id: 'b', title: 'Station', why: { by: ['meaning'] } }),
    ], total: 2, providers: ['lexical-strong', 'semantic'] } : { items: [], total: 0, providers: [] } }))
    const s = createHelixSource(user); await settle()
    s.ensureLibrary?.({ q: 'grief' }); await settle()
    const call = api.searchLibrary.mock.calls.at(-1)![0]
    expect(call.mode).toBe('hybrid'); expect(call.explain).toBe(true)
    expect(s.matchWhy?.({ q: 'grief' }, 'a')).toEqual({ by: ['text', 'meaning'], terms: ['grief'] })
    expect(s.matchWhy?.({ q: 'grief' }, 'b')?.by).toEqual(['meaning'])
    expect(s.matchWhy?.({ q: 'other' }, 'a')).toBeUndefined()
  })

  it('loads similar titles from the server and remembers them', async () => {
    api.getDiscoveryCapabilities.mockResolvedValue({ ok: true, data: { mode: 'strong', semantic: false, similar: true } })
    api.getSimilarTitles.mockResolvedValue({ ok: true, data: { method: 'metadata', items: [card({ id: 's1', title: 'Kin' })] } })
    const s = createHelixSource(user); await settle()
    expect(s.similar?.('seed')).toBeUndefined()
    s.ensureSimilar?.('seed'); s.ensureSimilar?.('seed'); await settle()
    expect(api.getSimilarTitles).toHaveBeenCalledTimes(1)
    expect(s.similar?.('seed')).toEqual({ ids: ['s1'], method: 'metadata' })
    expect(s.title('s1')?.title).toBe('Kin')
  })

  it('falls back to classic search when the capability call fails', async () => {
    api.getDiscoveryCapabilities.mockResolvedValue({ ok: false, error: 'x' })
    const s = createHelixSource(user); await settle()
    expect(s.discovery?.().mode).toBe('lexical')
  })
})
