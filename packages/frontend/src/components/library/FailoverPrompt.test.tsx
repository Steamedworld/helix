import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FailoverPrompt } from './FailoverPrompt'

const planFailover = vi.fn()
vi.mock('../../api/library', () => ({ planFailover: (...a: unknown[]) => planFailover(...a) }))
const view = () => render(<MemoryRouter><FailoverPrompt mediaItemId="m1" positionSeconds={3700} /></MemoryRouter>)
beforeEach(() => planFailover.mockReset())

describe('FailoverPrompt', () => {
  it('offers a verified copy as an explicit choice with the resume time', async () => {
    planFailover.mockResolvedValue({ ok: true, data: { action: 'offer', reason: 'Cabin stopped responding.', excludedDifferentCut: 0, autoSwitchesRemaining: 2,
      alternatives: [{ mediaItemId: 'm2', home: 'Lake', local: false, health: 'healthy', equivalence: 'verified', resolutionHeight: 720, resumeAt: 3700, resumeVerified: true }] } })
    view()
    expect(await screen.findByRole('button', { name: /Continue from Lake at 1:01:40/ })).toBeTruthy()
    expect(planFailover).toHaveBeenCalledWith('m1', expect.objectContaining({ positionSeconds: 3700, intent: 'recovery_check' }))
  })
  it('flags probable matches and never offers a different cut', async () => {
    planFailover.mockResolvedValue({ ok: true, data: { action: 'offer', reason: 'x', excludedDifferentCut: 1, autoSwitchesRemaining: 2,
      alternatives: [{ mediaItemId: 'm3', home: 'Studio', local: false, health: 'healthy', equivalence: 'probable', resolutionHeight: null, resumeAt: 10, resumeVerified: false }] } })
    view()
    expect(await screen.findByRole('button', { name: /may differ slightly/ })).toBeTruthy()
  })
  it('explains when nothing safe is available', async () => {
    planFailover.mockResolvedValue({ ok: true, data: { action: 'none', reason: 'No other copy is available right now.', excludedDifferentCut: 1, autoSwitchesRemaining: 2, alternatives: [] } })
    view()
    await waitFor(() => expect(screen.getByText(/No other copy/)).toBeTruthy())
    expect(screen.getByText(/different cut/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
