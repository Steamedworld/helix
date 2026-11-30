import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import type { ItemCard } from '../api/library'

const card = (over: Partial<ItemCard>): ItemCard => ({
  id: 'i1', kind: 'movie', title: 'Dune', year: 2021, overview: null, libraryId: 'l', parentId: null,
  seasonNumber: null, episodeNumber: null, episodeTitle: null, runtimeSeconds: null, contentRating: null,
  posterUrl: null, backdropUrl: null, genres: [], addedAt: '', available: true, remote: false, progress: null, ...over,
})

const searchLibrary = vi.fn()
vi.mock('../api/library', async (orig) => ({
  ...(await orig<typeof import('../api/library')>()),
  searchLibrary: (p: unknown) => searchLibrary(p),
  listGenres: vi.fn(async () => ({ ok: true, data: [{ genre: 'Drama', count: 3 }] })),
}))

import { Search } from './Search'

function renderAt(url: string) {
  const router = createMemoryRouter([{ path: '/search', element: <Search /> }, { path: '/shows/:id', element: <p>show page</p> }, { path: '/media/:id', element: <p>media page</p> }], { initialEntries: [url] })
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  searchLibrary.mockReset()
  searchLibrary.mockImplementation(async () => ({ ok: true, data: { items: [card({}), card({ id: 's1', kind: 'show', title: 'Fargo', year: null })], total: 2, providers: ['lexical'] } }))
})

describe('Search page', () => {
  it('reads the query from the URL and links series to their own page', async () => {
    const router = renderAt('/search?q=dune&genre=Drama')
    await waitFor(() => expect(screen.getByText('2 results')).toBeTruthy())
    expect(searchLibrary).toHaveBeenCalledWith(expect.objectContaining({ q: 'dune', genre: ['Drama'], offset: 0 }))
    fireEvent.click(screen.getByRole('link', { name: 'Fargo' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/shows/s1'))
  })

  it('debounces typing into one request and keeps it in the URL', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const router = renderAt('/search')
    await waitFor(() => expect(searchLibrary).toHaveBeenCalledTimes(1))
    const input = screen.getByLabelText('Search titles, people and genres')
    fireEvent.change(input, { target: { value: 'b' } })
    fireEvent.change(input, { target: { value: 'bla' } })
    await act(async () => { vi.advanceTimersByTime(300) })
    await waitFor(() => expect(router.state.location.search).toBe('?q=bla'))
    expect(searchLibrary).toHaveBeenCalledTimes(2)
    expect(searchLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'bla' }))
    vi.useRealTimers()
  })

  it('maps decade and unwatched filters and shows a calm empty state', async () => {
    searchLibrary.mockImplementation(async () => ({ ok: true, data: { items: [], total: 0, providers: [] } }))
    renderAt('/search?decade=1980&unwatched=true&q=zzz')
    await waitFor(() => expect(screen.getByText(/Nothing matched/)).toBeTruthy())
    expect(searchLibrary).toHaveBeenCalledWith(expect.objectContaining({ yearFrom: 1980, yearTo: 1989, unwatched: true }))
    fireEvent.click(screen.getByText('Clear filters'))
    await waitFor(() => expect(searchLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ yearFrom: undefined, unwatched: undefined, q: 'zzz' })))
  })

  it('drops stale responses', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    searchLibrary
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockImplementationOnce(async () => ({ ok: true, data: { items: [card({ title: 'Fresh' })], total: 1, providers: [] } }))
    renderAt('/search?q=a')
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'movie' } })
    await waitFor(() => expect(screen.getByText('Fresh')).toBeTruthy())
    await act(async () => { resolveFirst({ ok: true, data: { items: [card({ title: 'Stale' })], total: 1, providers: [] } }) })
    expect(screen.queryByText('Stale')).toBeNull()
  })
})
