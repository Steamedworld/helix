import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const m = vi.hoisted(() => ({
  getPlaybackSource: vi.fn(), getWatchState: vi.fn(), upsertWatchState: vi.fn(), getShowUpNext: vi.fn(), getNextEpisode: vi.fn(), getEpisode: vi.fn(),
  localProps: vi.fn(),
}))
vi.mock('../api/playback', () => ({ getPlaybackSource: m.getPlaybackSource }))
vi.mock('../api/watchstate', () => ({ getWatchState: m.getWatchState, upsertWatchState: m.upsertWatchState, onProgressConflict: () => () => {}, resolveProgressConflict: vi.fn() }))
vi.mock('../api/tv', () => ({ getShowUpNext: m.getShowUpNext, getNextEpisode: m.getNextEpisode, getEpisode: m.getEpisode }))
vi.mock('../api/playbackEngine', () => ({ getViewerPreferences: async () => ({ ok: true, data: { autoplayNext: false } }) }))
vi.mock('../hooks/usePlaybackRefresh', () => ({ usePlaybackRefresh: (s: unknown) => ({ source: s, refreshError: null, isRefreshing: false }) }))
vi.mock('../components/player/LocalEnginePlayer', () => ({ LocalEnginePlayer: (p: Record<string, unknown>) => { m.localProps(p); return <div data-testid="local-player" /> } }))
vi.mock('../pages/MediaDetail', () => ({ DirectPlayer: () => <div data-testid="direct-player" />, PlayerUnavailable: ({ reason }: { reason: string }) => <div role="alert">{reason}</div> }))

import { CinemaProvider } from './CinemaContext'
import { MediaLink, ProductionScreening } from './screens/ProductionScreening'
import type { CinemaSource, CinemaTitle } from './data/types'

const film: CinemaTitle = { id: 'f1', title: 'Arrival', kind: 'film', genre: '', year: 2016, runtimeMin: 116, director: '', country: '', hue: 10, quality: '', audio: '', sources: ['home'], cast: [], synopsis: '', art: { backdrop: '', thumb: '', poster: null, framing: 'provisional' } }
const src = { kind: 'helix', label: 'Helix', title: (id: string) => (id === 'f1' ? film : undefined), progress: () => undefined, subscribe: () => () => {}, version: () => 0, refreshProgress: vi.fn(async () => {}), ensureTitle: async () => {} } as unknown as CinemaSource

const renderIt = () => render(<CinemaProvider source={src}><MemoryRouter initialEntries={['/watch/f1']}><Routes><Route path="/watch/:id" element={<ProductionScreening />} /></Routes></MemoryRouter></CinemaProvider>)
beforeEach(() => { Object.values(m).forEach((f) => f.mockReset()) })

describe('production Screening', () => {
  it('resumes at the viewer’s saved place and writes no progress by merely opening', async () => {
    m.getWatchState.mockResolvedValue({ ok: true, data: { media_item_id: 'f1', position_seconds: 1800, duration_seconds: 6960, completed: false, revision: 3 } })
    m.getPlaybackSource.mockResolvedValue({ ok: true, data: { unavailable: false, source: { code: 'local_playable', streamUrl: '/s', nodeName: 'Home' } } })
    renderIt()
    await screen.findByTestId('local-player')
    expect(m.localProps.mock.calls.at(-1)![0]).toMatchObject({ mediaItemId: 'f1', resumePosition: 1800, askToResume: true })
    expect(m.upsertWatchState).not.toHaveBeenCalled()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('26') // confirmed place only
  })
  it('shows an honest reason when nothing can play and starts nothing', async () => {
    m.getWatchState.mockResolvedValue({ ok: true, data: null })
    m.getPlaybackSource.mockResolvedValue({ ok: true, data: { unavailable: true, reason: 'The file is missing.', code: 'unavailable' } })
    renderIt()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('missing'))
    expect(m.localProps).not.toHaveBeenCalled(); expect(m.upsertWatchState).not.toHaveBeenCalled()
  })
  it('a switch to another copy resumes at the confirmed position without asking', async () => {
    m.getWatchState.mockResolvedValue({ ok: true, data: null })
    m.getPlaybackSource.mockResolvedValue({ ok: true, data: { unavailable: false, source: { code: 'local_playable', streamUrl: '/s', nodeName: 'Home' } } })
    render(<CinemaProvider source={src}><MemoryRouter initialEntries={[{ pathname: '/watch/f1', state: { resumeAt: 42 } }]}><Routes><Route path="/watch/:id" element={<ProductionScreening />} /></Routes></MemoryRouter></CinemaProvider>)
    await screen.findByTestId('local-player')
    expect(m.localProps.mock.calls.at(-1)![0]).toMatchObject({ mediaItemId: 'f1', resumePosition: 42, askToResume: false })
  })
})

describe('media-item links', () => {
  const Where = () => { const l = useLocation(); return <div data-testid="at">{l.pathname + l.search}|{String((l.state as { resumeAt?: number } | null)?.resumeAt)}</div> }
  const open = (id: string) => render(<MemoryRouter initialEntries={[{ pathname: `/media/${id}`, state: { resumeAt: 30 } }]}><Routes><Route path="/media/:id" element={<MediaLink />} /><Route path="/watch/:id" element={<Where />} /></Routes></MemoryRouter>)
  it('an episode opens its show at that episode and keeps the switch position', async () => {
    m.getEpisode.mockResolvedValue({ ok: true, data: { showId: 's1', seasonNumber: 2, episodeNumber: 5 } })
    open('e9')
    expect((await screen.findByTestId('at')).textContent).toBe('/watch/s1?ep=2-5|30')
  })
  it('a film opens its own Screening', async () => {
    m.getEpisode.mockResolvedValue({ ok: false, status: 404, error: 'not found' })
    open('f1')
    expect((await screen.findByTestId('at')).textContent).toBe('/watch/f1|30')
  })
})
