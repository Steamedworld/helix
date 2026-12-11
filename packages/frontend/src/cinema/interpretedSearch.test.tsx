import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({
  getHomeFeed: vi.fn(), getHistory: vi.fn(), getWatchlist: vi.fn(), setWatchlist: vi.fn(),
  getCredits: vi.fn(), listCollections: vi.fn(), getCollection: vi.fn(), listGenres: vi.fn(), searchLibrary: vi.fn(), getDiscoveryCapabilities: vi.fn(), getSimilarTitles: vi.fn(),
  getShow: vi.fn(), getSeasonEpisodes: vi.fn(), getEpisode: vi.fn(), getMediaItem: vi.fn(),
}))
vi.mock('../api/personal', () => ({ getHomeFeed: api.getHomeFeed, getHistory: api.getHistory, getWatchlist: api.getWatchlist, setWatchlist: api.setWatchlist }))
vi.mock('../api/library', async () => ({ ...(await vi.importActual<object>('../api/library')), getCredits: api.getCredits, listCollections: api.listCollections, getCollection: api.getCollection, listGenres: api.listGenres, searchLibrary: api.searchLibrary, getDiscoveryCapabilities: api.getDiscoveryCapabilities, getSimilarTitles: api.getSimilarTitles }))
vi.mock('../api/tv', () => ({ getShow: api.getShow, getSeasonEpisodes: api.getSeasonEpisodes, getEpisode: api.getEpisode }))
vi.mock('../api/media', () => ({ getMediaItem: api.getMediaItem }))

import { createHelixSource } from './data/helixSource'
import { searchParamsToQuery } from '../api/library'
import { CinemaProvider } from './CinemaContext'
import { Search } from './screens/Browse'
import type { CinemaSource, LibraryQuery, SearchUnderstanding } from './data/types'

const card = (o: Record<string, unknown>) => ({
  id: 'x', kind: 'movie', title: 'T', year: 2020, overview: 'o', libraryId: 'l', parentId: null, seasonNumber: null, episodeNumber: null, episodeTitle: null,
  runtimeSeconds: 6000, contentRating: null, posterUrl: '/p.jpg', backdropUrl: '/b.jpg', genres: ['Drama'], addedAt: '2026-01-01T00:00:00Z', available: true, remote: false, progress: null, alsoOn: [], ...o,
})
const user = { id: 'u1', username: 'ines', display_name: 'Ines', role: 'user' as const }
const settle = () => new Promise((r) => setTimeout(r, 20))
const U: SearchUnderstanding = {
  intent: 'discovery', summary: '2 titles match', removed: [], notices: ['runtime_known_only'], relaxations: [],
  understood: [{ id: 'theme:grief', kind: 'theme', label: 'Grief and loss' }, { id: 'genre:Drama', kind: 'genre', label: 'Drama' }, { id: 'year', kind: 'year', label: '1990–1999' }, { id: 'exclude-genre:War', kind: 'exclude', label: 'Without War' }],
  unsupported: ['mood', 'country'],
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [] } })
  api.getWatchlist.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.getHistory.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  api.listGenres.mockResolvedValue({ ok: true, data: [] })
  api.searchLibrary.mockResolvedValue({ ok: true, data: { items: [], total: 0, providers: [] } })
  api.getCredits.mockResolvedValue({ ok: true, data: { genres: [], people: [] } })
})

describe('interpreted search: request encoding', () => {
  it('is opt-in, and carries removed chips and adjustments only when asked', () => {
    expect(searchParamsToQuery({ q: 'grief dramas' })).toBe('q=grief+dramas')
    const qs = new URLSearchParams(searchParamsToQuery({ q: 'grief dramas', interpret: true, drop: ['year', 'genre:Science Fiction'], adjust: { yearFrom: 1990, maxMinutes: 120 } }))
    expect(qs.get('interpret')).toBe('1')
    expect(qs.get('drop')).toBe('year|genre:Science Fiction')
    expect(qs.get('nl_year_from')).toBe('1990'); expect(qs.get('nl_max_minutes')).toBe('120')
    expect(qs.get('nl_year_to')).toBeNull()
  })
})

describe('interpreted search: Helix source', () => {
  it('only the Search screen interprets; understanding and fact/inferred reasons are kept per request', async () => {
    api.getDiscoveryCapabilities.mockResolvedValue({ ok: true, data: { mode: 'strong', semantic: false, similar: true, ask: true } })
    api.searchLibrary.mockImplementation(async (p: { interpret?: boolean }) => ({ ok: true, data: p.interpret
      ? { items: [card({ id: 'a', title: 'Long Mourning', reasons: [{ kind: 'year', text: 'Released 1995.', truth: 'fact' }, { kind: 'theme', text: 'Tagged “Grief and loss”.', truth: 'inferred' }] })], total: 1, providers: ['planner'], intent: 'discovery', interpretation: { ...U, removed: ['year'] } }
      : { items: [], total: 0, providers: ['lexical'] } }))
    const s = createHelixSource(user); await settle()
    const lq: LibraryQuery = { q: 'grief dramas from the 1990s', interpret: true, drop: ['year'], adjust: {} }
    s.ensureLibrary?.(lq); await settle()
    const call = api.searchLibrary.mock.calls.at(-1)![0]
    expect(call.interpret).toBe(true); expect(call.drop).toEqual(['year'])
    expect(s.understanding?.(lq)?.intent).toBe('discovery')
    expect(s.understanding?.(lq)?.removed).toEqual(['year'])
    expect(s.matchWhy?.(lq, 'a')?.reasons?.map((r) => r.truth)).toEqual(['fact', 'inferred'])
    // the Library filter box sends the words as typed
    s.ensureLibrary?.({ q: 'grief dramas from the 1990s', sort: 'title' }); await settle()
    expect(api.searchLibrary.mock.calls.at(-1)![0].interpret).toBeUndefined()
    expect(s.understanding?.({ q: 'grief dramas from the 1990s', sort: 'title' })).toBeUndefined()
  })
})

describe('interpreted search: Search screen', () => {
  const fake = (u: SearchUnderstanding | undefined, ask = true) => {
    const ensure = vi.fn()
    const s = {
      kind: 'helix', label: 'x', title: () => undefined, titles: () => [], homes: () => [{ id: 'home', name: 'Home', reachable: true, permission: 'own', libraries: [] }], collections: () => [],
      library: () => [], subscribe: () => () => {}, version: () => 0, homeState: () => 'normal',
      discovery: () => ({ mode: 'strong', semantic: false, ask }), ensureLibrary: ensure, understanding: () => u, matchWhy: () => undefined,
    } as unknown as CinemaSource
    return { s, ensure }
  }
  const renderIt = (s: CinemaSource) => render(<CinemaProvider source={s}><MemoryRouter initialEntries={['/search']}><Routes><Route path="/search" element={<Search />} /><Route path="/ask" element={<div data-testid="ask" />} /></Routes></MemoryRouter></CinemaProvider>)
  const type = async (v: string) => { fireEvent.change(screen.getByLabelText('Search'), { target: { value: v } }); await act(async () => { await new Promise((r) => setTimeout(r, 300)) }) }

  it('shows every understood condition, removes one, adjusts years, and names what it cannot use', async () => {
    const { s, ensure } = fake(U)
    renderIt(s)
    await type('cozy grief dramas from the 1990s from japan without war')
    expect(ensure.mock.calls.at(-1)![0]).toMatchObject({ interpret: true, drop: [] })
    const box = screen.getByTestId('understanding')
    for (const l of ['Grief and loss', 'Drama', '1990–1999', 'Without War']) expect(box.textContent).toContain(l)
    expect(screen.getByRole('note').textContent).toMatch(/mood or feeling, country of origin/)
    expect(box.textContent).toMatch(/only include titles whose length is known/)
    fireEvent.click(screen.getByLabelText('Remove Drama'))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(ensure.mock.calls.at(-1)![0].drop).toEqual(['genre:Drama'])
    fireEvent.click(screen.getByLabelText('Change 1990–1999'))
    fireEvent.change(screen.getByLabelText('From year'), { target: { value: '1985' } })
    fireEvent.change(screen.getByLabelText('To year'), { target: { value: 'abc' } })
    fireEvent.click(screen.getByText('Apply'))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(ensure.mock.calls.at(-1)![0].adjust).toEqual({ yearFrom: 1985, yearTo: undefined })
  })

  it('says when an exclusion could not be read and when titles could not be checked, in their own sentences', async () => {
    const { s } = fake({ ...U, unsupported: ['exclusion', 'genre_gaps'] })
    renderIt(s)
    await type('grief films without clowns')
    const notes = screen.getAllByRole('note').map((n) => n.textContent ?? '')
    expect(notes.some((t) => /could not match part of what you asked to leave out/.test(t) && /no meaning-based results/.test(t))).toBe(true)
    expect(notes.some((t) => /list no genre, so I left them out/.test(t))).toBe(true)
    expect(notes.some((t) => /Not used:/.test(t))).toBe(false) // these are not "metadata the library lacks"
  })

  it('can search the words instead, and hands the request to Ask Helix for a conversation', async () => {
    const { s, ensure } = fake(U)
    renderIt(s)
    await type('grief dramas from the 1990s')
    fireEvent.click(screen.getByText('Search these words instead'))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(ensure.mock.calls.at(-1)![0]).toEqual({ q: 'grief dramas from the 1990s' })
    fireEvent.click(screen.getByText('Read it as a request again'))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    fireEvent.click(screen.getByText('Continue in Ask Helix'))
    expect(screen.getByTestId('ask')).toBeTruthy()
  })

  it('a title or name search looks exactly as before; with Ask off nothing is interpreted', async () => {
    const known = fake({ intent: 'known_item', understood: [], removed: [], unsupported: [], notices: [], relaxations: [] })
    renderIt(known.s)
    await type('vault night')
    expect(screen.queryByTestId('understanding')).toBeNull()
    expect(screen.getByText(/Matching by your words/)).toBeTruthy()
  })

  it('with Ask Helix off, search never asks the Home to interpret', async () => {
    const off = fake(U, false)
    renderIt(off.s)
    await type('grief dramas from the 1990s')
    expect(off.ensure.mock.calls.at(-1)![0]).toEqual({ q: 'grief dramas from the 1990s' })
    expect(screen.queryByTestId('understanding')).toBeNull()
  })
})
