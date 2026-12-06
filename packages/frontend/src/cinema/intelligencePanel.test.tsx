import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({
  getIntelStatus: vi.fn(), getIntelSettings: vi.fn(), putIntelSettings: vi.fn(), getHardwareProfiles: vi.fn(), reindexNow: vi.fn(), testProvider: vi.fn(),
  activateCandidate: vi.fn(), rollbackModel: vi.fn(), pruneModels: vi.fn(), getThemeReview: vi.fn(), reviewThemeDecision: vi.fn(), listThemesForReview: vi.fn(),
}))
vi.mock('../api/intelligenceAdmin', () => api)
import { IntelligencePanel } from './screens/IntelligencePanel'

const status = (o: Record<string, unknown> = {}) => ({ ok: true, data: {
  enabled: true, configured: true, configError: null, provider: { profile: 'multilingual-e5-small', modelKey: 'k', dims: 384, locality: 'loopback' }, breaker: { open: false, failures: 0, retryInMs: 0 },
  coverage: { items: 100, docs: 100, embedded: 40, stale: 60 }, indexing: { running: false, pausedForPlayback: true, held: 'playback', dirty: 0, lastError: null, lastRunAt: null },
  governor: { profile: 'low', indexingWindow: false, decision: 'playback' }, candidate: { profile: 'bge-small-en-v1.5', modelKey: 'c', embedded: 50, total: 100, ready: false }, previous: null, curator: { profiles: 2 }, profiles: [], ...o } })
const settings = { ok: true, data: { enabled: true, embedding: null, semanticWeight: 1, governor: { profile: 'low', indexingWindow: null, pauseWhenBusy: true }, candidate: null, previous: null } }

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getIntelStatus.mockResolvedValue(status()); api.getIntelSettings.mockResolvedValue(settings)
  api.getHardwareProfiles.mockResolvedValue({ ok: true, data: { recommended: 'low', profiles: [{ id: 'low', label: 'Low power', batch: 8, pauseMs: 750, maxLoadPerCore: 0.5, basis: 'Measured: Intel i5-7500T' }, { id: 'high', label: 'High', batch: 32, pauseMs: 100, maxLoadPerCore: 0.85, basis: 'Estimate' }] } })
  api.listThemesForReview.mockResolvedValue({ ok: true, data: { themes: [{ id: 'grief', label: 'Grief and loss' }] } })
  api.putIntelSettings.mockResolvedValue({ ok: true, data: settings.data })
})

describe('Control → Intelligence', () => {
  it('shows honest status, why indexing is held, and has no model download control', async () => {
    render(<IntelligencePanel />)
    await screen.findByText(/40 of 100 titles/)
    expect(screen.getByText(/Paused: someone is playing/)).toBeTruthy()
    expect(screen.getByText(/NOT_RUN on this Home/)).toBeTruthy()
    expect(screen.queryByText(/download/i, { selector: 'button' })).toBeNull()
    expect(screen.getByText(/does not download or install models/)).toBeTruthy()
  })
  it('a candidate cannot be activated until it is complete', async () => {
    render(<IntelligencePanel />)
    const btn = (await screen.findByText('Activate')) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(screen.getByText(/Available when complete/)).toBeTruthy()
  })
  it('changing the hardware profile saves governor settings', async () => {
    render(<IntelligencePanel />)
    await screen.findByText('High')
    fireEvent.click(screen.getByLabelText(/High/))
    await waitFor(() => expect(api.putIntelSettings).toHaveBeenCalled())
    expect(api.putIntelSettings.mock.calls[0][0].governor.profile).toBe('high')
  })
  it('theme review shows the verbatim wording and saves a durable decision', async () => {
    api.getThemeReview.mockResolvedValue({ ok: true, data: { rows: [{ mediaItemId: 'a', title: 'Mourning Tale', themeId: 'grief', strength: 0.41, decision: 'pending', evidence: [{ field: 'overview', snippet: 'a widow in grief' }] }] } })
    api.reviewThemeDecision.mockResolvedValue({ ok: true, data: { saved: true } })
    render(<IntelligencePanel />)
    await screen.findByLabelText('Theme to review')
    fireEvent.change(screen.getByLabelText('Theme to review'), { target: { value: 'grief' } })
    await screen.findByText('a widow in grief')
    fireEvent.click(screen.getByText('Wrong'))
    await waitFor(() => expect(api.reviewThemeDecision).toHaveBeenCalledWith('a', 'grief', 'rejected'))
  })
})
