import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom'

const getSources = vi.fn()
vi.mock('../../api/library', () => ({ getSources: (id: string) => getSources(id) }))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u', role: 'user', display_name: 'Alice' }, loading: false, setupRequired: false, login: vi.fn(), logout: vi.fn() }),
}))

import { SourcesNotice } from './SourcesNotice'
import { AppShell } from '../AppShell'
import { ItemTile } from './ItemTile'

const copy = (mediaItemId: string, home: string, local: boolean, state = 'ready') => ({ mediaItemId, home, local, state, quality: null, resolutionHeight: 1080 })

beforeEach(() => getSources.mockReset())

describe('Sources notice', () => {
  it('links to the Trusted Home copy when this Home’s copy is unavailable', async () => {
    getSources.mockResolvedValue({ ok: true, data: {
      mediaItemId: 'local', copies: [copy('local', 'This Home', true, 'missing'), copy('remote', 'Cabin', false)],
      chosen: { mediaItemId: 'remote', local: false, home: 'Cabin' }, reason: 'This Home’s copy is unavailable, so Cabin will be used.', resume: null,
    } })
    render(<MemoryRouter><SourcesNotice mediaItemId="local" hasOwnProgress={false} onResume={vi.fn()} /></MemoryRouter>)
    const link = await screen.findByRole('link', { name: 'Play from Cabin' })
    expect(link.getAttribute('href')).toBe('/media/remote')
  })

  it('offers resume from another copy only as a choice, and not over own progress', async () => {
    const data = {
      mediaItemId: 'remote', copies: [copy('remote', 'Cabin', false), copy('local', 'This Home', true)],
      chosen: { mediaItemId: 'remote', local: false, home: 'Cabin' }, reason: 'Streams from Cabin through this Home.',
      resume: { mediaItemId: 'local', positionSeconds: 1200, durationSeconds: 9000, updatedAt: '' },
    }
    getSources.mockResolvedValue({ ok: true, data })
    const onResume = vi.fn()
    const { unmount } = render(<MemoryRouter><SourcesNotice mediaItemId="remote" hasOwnProgress={false} onResume={onResume} /></MemoryRouter>)
    const btn = await screen.findByRole('button', { name: 'Resume from 20:00' })
    expect(onResume).not.toHaveBeenCalled()
    fireEvent.click(btn)
    expect(onResume).toHaveBeenCalledWith(1200)
    unmount()

    render(<MemoryRouter><SourcesNotice mediaItemId="remote" hasOwnProgress={true} onResume={onResume} /></MemoryRouter>)
    await screen.findByText(/Also on This Home/)
    expect(screen.queryByRole('button', { name: /Resume/ })).toBeNull()
  })

  it('explains when nothing can play', async () => {
    getSources.mockResolvedValue({ ok: true, data: {
      mediaItemId: 'r', copies: [copy('r', 'Cabin', false, 'offline')], chosen: null,
      reason: 'The Home that has this title is offline right now.', resume: null,
    } })
    render(<MemoryRouter><SourcesNotice mediaItemId="r" hasOwnProgress={false} onResume={vi.fn()} /></MemoryRouter>)
    expect(await screen.findByText(/offline right now/)).toBeTruthy()
  })
})

describe('Unified tiles and responsive shell', () => {
  it('shows which other Homes hold a title', () => {
    render(<MemoryRouter><ItemTile item={{
      id: 'd', kind: 'movie', title: 'Dune', year: 2021, overview: null, libraryId: 'l', parentId: null, seasonNumber: null, episodeNumber: null,
      episodeTitle: null, runtimeSeconds: null, contentRating: null, posterUrl: null, backdropUrl: null, genres: [], addedAt: '',
      available: true, remote: false, progress: null, alsoOn: ['Cabin'],
    }} /></MemoryRouter>)
    expect(screen.getByText('Also on Cabin')).toBeTruthy()
  })

  it('opens the navigation drawer and closes it on Escape and on navigation', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Link to="/next">go</Link>} />
            <Route path="/next" element={<p>next page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('false'))
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('go'))
    await screen.findByText('next page')
    expect(screen.getByRole('button', { name: 'Open navigation' }).getAttribute('aria-expanded')).toBe('false')
  })
})
