import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const lookup = vi.fn(); const decide = vi.fn()
vi.mock('../../api/devices', () => ({ lookupPairing: (c: string) => lookup(c), decidePairing: (c: string, d: string) => decide(c, d) }))
import { PairTvPanel } from './PairTvPanel'

describe('PairTvPanel', () => {
  it('nothing is approved until the member confirms the named device', async () => {
    lookup.mockResolvedValue({ ok: true, data: { deviceName: 'Living Room TV', platform: 'android_tv', expiresAt: 1 } })
    decide.mockResolvedValue({ ok: true, data: { decision: 'approve' } })
    render(<PairTvPanel />)
    fireEvent.change(screen.getByLabelText('Code shown on your TV'), { target: { value: 'abcd-efgh' } })
    fireEvent.click(screen.getByText('Continue'))
    await screen.findByText('Living Room TV')
    expect(decide).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Approve'))
    await waitFor(() => expect(decide).toHaveBeenCalledWith('ABCD-EFGH', 'approve'))
    expect(screen.getByRole('status').textContent).toContain('TV approved')
  })
  it('declines and reports unknown codes without detail', async () => {
    lookup.mockResolvedValueOnce({ ok: false, error: 'x' })
    render(<PairTvPanel />)
    fireEvent.change(screen.getByLabelText('Code shown on your TV'), { target: { value: 'AAAA-AAAA' } })
    fireEvent.click(screen.getByText('Continue'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('wasn’t found'))
  })
})
