import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u', role: 'user', display_name: 'Alice' }, loading: false, setupRequired: false, login: vi.fn(), logout: vi.fn() }),
}))
const listLibraries = vi.fn()
const getHomeFeed = vi.fn()
vi.mock('../api/libraries', () => ({ listLibraries: () => listLibraries() }))
vi.mock('../api/personal', () => ({ getHomeFeed: () => getHomeFeed() }))

import { Dashboard } from './Dashboard'

const card = (id: string, title: string, kind = 'movie') => ({
  id, kind, title, year: 2020, overview: null, libraryId: 'l', parentId: null, seasonNumber: null, episodeNumber: null,
  episodeTitle: null, runtimeSeconds: null, contentRating: null, posterUrl: null, backdropUrl: null, genres: [], addedAt: '',
  available: true, remote: false, progress: null,
})

beforeEach(() => {
  listLibraries.mockResolvedValue({ ok: true, data: [{ id: 'l' }] })
})

describe('personal Home', () => {
  it('renders the server’s rows in order with explanations', async () => {
    getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [
      { id: 'continue', kind: 'continue', title: 'Continue watching', items: [card('a', 'Arrival')] },
      { id: 'recommended', kind: 'recommended', title: 'Picked for you', items: [card('b', 'Blade Runner 2049')], reasons: { b: 'Because you watched Dune' } },
    ] } })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Continue watching' })).toBeTruthy())
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual(['Continue watching', 'Picked for you'])
    expect(screen.getByText('Because you watched Dune')).toBeTruthy()
    expect(screen.getByText(/Alice/)).toBeTruthy()
  })

  it('invites browsing when there is nothing yet, and stays calm on errors', async () => {
    getHomeFeed.mockResolvedValue({ ok: true, data: { rows: [] } })
    const { unmount } = render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText(/Nothing here yet/)).toBeTruthy())
    unmount()
    getHomeFeed.mockResolvedValue({ ok: false, error: 'down' })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('still available from Search'))
  })
})
