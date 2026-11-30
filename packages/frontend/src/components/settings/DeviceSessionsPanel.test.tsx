import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const base = { userId: 'u1', platform: 'android_tv', createdAt: 1_700_000_000_000, lastSeenAt: 1_700_000_100_000, expiresAt: 1_800_000_000_000 }
const list = vi.fn()
const revoke = vi.fn()
vi.mock('../../api/devices', () => ({ listDeviceSessions: (...a: unknown[]) => list(...a), revokeDeviceSession: (id: string) => revoke(id) }))
let role: 'admin' | 'user' = 'user'
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role } }) }))

import { DeviceSessionsPanel } from './DeviceSessionsPanel'

describe('DeviceSessionsPanel', () => {
  it('lists devices, marks the current one, and signs a device out only after confirmation', async () => {
    role = 'user'
    list.mockResolvedValueOnce({ ok: true, data: { sessions: [{ ...base, id: 'a', deviceName: 'Living room', current: false }, { ...base, id: 'b', deviceName: 'Pixel', platform: 'android_phone', current: true }] } })
      .mockResolvedValue({ ok: true, data: { sessions: [{ ...base, id: 'b', deviceName: 'Pixel', current: true }] } })
    revoke.mockResolvedValue({ ok: true, data: { revoked: true } })
    render(<DeviceSessionsPanel />)
    await screen.findByText('Living room')
    expect(screen.getByText('This device')).toBeTruthy()
    expect(list).toHaveBeenCalledWith(false)
    fireEvent.click(screen.getByLabelText('Sign out Living room'))
    expect(revoke).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Sign out Living room'))
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('a'))
    await waitFor(() => expect(screen.queryByText('Living room')).toBeNull())
    expect(screen.getByRole('status').textContent).toContain('signed out')
  })
  it('admins load the whole Home and see whose device it is', async () => {
    role = 'admin'; list.mockReset()
    list.mockResolvedValue({ ok: true, data: { sessions: [{ ...base, id: 'c', userId: 'u2', deviceName: 'Den TV', current: false, userDisplayName: 'Sam' }] } })
    render(<DeviceSessionsPanel />)
    await screen.findByText('Den TV')
    expect(list).toHaveBeenCalledWith(true)
    expect(screen.getByText(/Sam/)).toBeTruthy()
  })
})
