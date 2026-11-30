/**
 * Integrations page — rules-of-hooks regression.
 *
 * The admin gate previously returned before a useEffect, so the hook order changed
 * with the viewer's role. The gate now wraps an inner admin component. These tests
 * pin the intended behaviour: non-admins see access denied and trigger no admin
 * fetch; switching role between renders does not throw a hook-order error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const authState: { user: { id: string; role: 'admin' | 'user'; display_name: string } | null } = { user: null }

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: authState.user, loading: false, setupRequired: false, login: vi.fn(), logout: vi.fn() }),
}))

vi.mock('../api/integrations', () => ({
  listIntegrations: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  createIntegration: vi.fn(),
  updateIntegration: vi.fn(),
  deleteIntegration: vi.fn(),
  testIntegration: vi.fn(),
  syncIntegration: vi.fn(),
  generateWebhookSecret: vi.fn(),
}))

vi.mock('../api/enrichmentQueue', () => ({
  getQueueStats: vi.fn().mockResolvedValue({ ok: false, error: 'n/a' }),
  clearQueue: vi.fn(),
  enqueueAll: vi.fn(),
  retryFailed: vi.fn(),
}))

import { Integrations } from './Integrations'
import { listIntegrations } from '../api/integrations'

describe('Integrations page admin gate', () => {
  beforeEach(() => {
    vi.mocked(listIntegrations).mockClear()
  })

  it('shows access denied to non-admins without calling the admin API', () => {
    authState.user = { id: 'u1', role: 'user', display_name: 'Viewer' }
    render(<Integrations />)
    expect(screen.getByText(/Access denied/)).toBeTruthy()
    expect(listIntegrations).not.toHaveBeenCalled()
  })

  it('loads integrations for admins', async () => {
    authState.user = { id: 'a1', role: 'admin', display_name: 'Admin' }
    render(<Integrations />)
    await waitFor(() => expect(listIntegrations).toHaveBeenCalledTimes(1))
  })

  it('survives a role change between renders without a hook-order error', async () => {
    authState.user = { id: 'u1', role: 'user', display_name: 'Viewer' }
    const { rerender } = render(<Integrations />)
    authState.user = { id: 'a1', role: 'admin', display_name: 'Admin' }
    expect(() => rerender(<Integrations />)).not.toThrow()
    authState.user = { id: 'u1', role: 'user', display_name: 'Viewer' }
    expect(() => rerender(<Integrations />)).not.toThrow()
    expect(screen.getByText(/Access denied/)).toBeTruthy()
  })
})
