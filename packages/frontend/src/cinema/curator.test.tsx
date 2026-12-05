import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ getCurator: vi.fn(), setCuratorConsent: vi.fn(), getCuratorProfile: vi.fn(), resetCuratorProfile: vi.fn(), buildProgramme: vi.fn(), saveProgramme: vi.fn(), getDiscoveryThemesLite: vi.fn() }))
vi.mock('../api/curator', () => api)

import { CinemaProvider } from './CinemaContext'
import { Curator, reasonText } from './screens/Curator'
import type { CinemaSource } from './data/types'

const src = (curator: boolean) => ({ kind: 'helix', label: 'x', title: () => undefined, subscribe: () => () => {}, version: () => 0, discovery: () => ({ mode: 'strong', semantic: false, curator }) }) as unknown as CinemaSource
const card = (id: string, title: string) => ({ id, title, year: 2012, kind: 'movie' })
const data = (o: Record<string, unknown> = {}) => ({ ok: true, data: {
  consent: true, basis: 'history', notices: [],
  picks: [
    { mediaItemId: 'a', score: 1, truth: 'inferred', reason: { kind: 'theme', themeId: 'grief', themeLabel: 'Grief and loss', becauseTitles: [{ id: 'w', title: 'Seen Grief' }] }, evidence: [{ field: 'overview', snippet: 'a widow in grief' }] },
    { mediaItemId: 'b', score: 0.8, truth: 'fact', reason: { kind: 'creator', name: 'Mara Linde', becauseTitles: [] }, evidence: [] },
  ],
  overlooked: [{ mediaItemId: 'c', score: 0.5, truth: 'inferred', reason: { kind: 'overlooked', addedDaysAgo: 200, matched: 'Grief and loss' }, evidence: [] }],
  items: [card('a', 'Mourning Tale'), card('b', 'Quiet Hands'), card('c', 'Dusty Reel')], ...o } })
const renderIt = (s: CinemaSource) => render(<CinemaProvider source={s}><MemoryRouter initialEntries={['/curator']}><Routes><Route path="/curator" element={<Curator />} /><Route path="*" element={<div data-testid="elsewhere" />} /></Routes></MemoryRouter></CinemaProvider>)

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getCuratorProfile.mockResolvedValue({ ok: true, data: { consent: true, profile: { themes: [{ id: 'grief', label: 'Grief and loss', weight: 1 }], genres: [{ name: 'drama', weight: 1 }], creators: [], basedOnTitles: 3 } } })
  api.getDiscoveryThemesLite.mockResolvedValue({ ok: true, data: { themes: [{ id: 'grief', label: 'Grief and loss' }] } })
})

describe('Cinema Personal Curator', () => {
  it('is plainly off when intelligence is off and calls nothing', () => {
    renderIt(src(false))
    expect(screen.getByText('Personal Curator is off')).toBeTruthy()
    expect(api.getCurator).not.toHaveBeenCalled()
  })

  it('explains each pick, labels fact vs inferred, and shows evidence on request', async () => {
    api.getCurator.mockResolvedValue(data())
    renderIt(src(true))
    await screen.findByText('Mourning Tale')
    const picks = screen.getByRole('region', { name: 'Picks' })
    expect(within(picks).getByText('INFERRED')).toBeTruthy()
    expect(within(picks).getByText('FACT')).toBeTruthy()
    expect(within(picks).getByText(/You watched Seen Grief/)).toBeTruthy()
    expect(within(picks).getByText('a widow in grief')).toBeTruthy()
    expect(within(picks).getByText(/It can be wrong/)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Overlooked' })).getByText(/never started/)).toBeTruthy()
  })

  it('states what is used and stored, and says history is off until the member opts in', async () => {
    api.getCurator.mockResolvedValue(data({ consent: false, basis: 'catalog', notices: ['consent_off'], overlooked: [] }))
    renderIt(src(true))
    await screen.findByText('PERSONAL SUGGESTIONS ARE OFF')
    expect(screen.getByText(/not using your viewing history/)).toBeTruthy()
    expect(screen.getByText('FROM YOUR LIBRARY')).toBeTruthy()
    api.setCuratorConsent.mockResolvedValue({ ok: true, data: { consent: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Turn on personal suggestions' }))
    await waitFor(() => expect(api.setCuratorConsent).toHaveBeenCalledWith(true))
  })

  it('turning off and resetting call the server, and the privacy copy says what is deleted', async () => {
    api.getCurator.mockResolvedValue(data())
    renderIt(src(true))
    await screen.findByText('PERSONAL SUGGESTIONS ARE ON')
    expect(screen.getByText(/never the titles/)).toBeTruthy()
    api.resetCuratorProfile.mockResolvedValue({ ok: true, data: { reset: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset what Helix learned' }))
    await waitFor(() => expect(api.resetCuratorProfile).toHaveBeenCalled())
    api.setCuratorConsent.mockResolvedValue({ ok: true, data: { consent: false } })
    fireEvent.click(screen.getByRole('button', { name: 'Turn off and delete' }))
    await waitFor(() => expect(api.setCuratorConsent).toHaveBeenCalledWith(false))
  })

  it('builds a programme and is honest when nothing fits', async () => {
    api.getCurator.mockResolvedValue(data())
    renderIt(src(true))
    await screen.findByText('Mourning Tale')
    api.buildProgramme.mockResolvedValue({ ok: true, data: { themeId: 'grief', themeLabel: 'Grief and loss', basis: 'history', totalMinutes: 180, items: [{ mediaItemId: 'a', minutes: 80, evidence: [] }, { mediaItemId: 'b', minutes: 100, evidence: [] }], notices: [], cards: [card('a', 'Mourning Tale'), card('b', 'Quiet Hands')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Build programme' }))
    await screen.findByText(/Grief and loss · 180 min/)
    api.saveProgramme.mockResolvedValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save as a collection' }))
    await waitFor(() => expect(api.saveProgramme).toHaveBeenCalledWith('Grief and loss evening', ['a', 'b']))
    api.buildProgramme.mockResolvedValue({ ok: true, data: { themeId: 'heist', themeLabel: 'Heists and capers', basis: 'history', totalMinutes: 0, items: [], notices: ['not_enough_titles'], cards: [] } })
    fireEvent.click(screen.getByRole('button', { name: 'Build programme' }))
    await screen.findByText(/Not enough matching films fit that time/)
  })

  it('reasonText never claims more than the reason holds', () => {
    expect(reasonText({ mediaItemId: 'x', score: 1, truth: 'fact', evidence: [], reason: { kind: 'genre', genre: 'Drama' } })).toBe('Fits the Drama you often watch.')
    expect(reasonText({ mediaItemId: 'x', score: 1, truth: 'fact', evidence: [], reason: { kind: 'creator', name: 'Mara Linde', becauseTitles: [] } })).not.toMatch(/You watched/)
  })
})
