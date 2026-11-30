import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const rotateCredential = vi.fn()
const listPendingRevocations = vi.fn()
const retryPendingRevocation = vi.fn()
vi.mock('../../api/nodes', () => ({
  rotateCredential: (id: string) => rotateCredential(id),
  listPendingRevocations: () => listPendingRevocations(),
  retryPendingRevocation: (id: string) => retryPendingRevocation(id),
  revokeRelationship: vi.fn(),
  getSharing: vi.fn(),
  shareLibrary: vi.fn(),
  unshareLibrary: vi.fn(),
}))
import { CredentialControls, PendingRevocations, credentialStateView } from './TrustedHomeRelationships'
import type { NodeRecord } from '../../api/nodes'

const node = (over: Partial<NodeRecord> = {}): NodeRecord => ({
  id: 'src', name: 'Cabin', kind: 'remote', base_url: null, status: 'online', last_seen_at: null, last_sync_at: null, last_error: null,
  has_federation_token: true, capabilities: null, lastPlaybackIssue: null, progressSyncEnabled: false, allowProgressPush: false,
  allowProgressReceive: false, allowProgressUserIdentity: false, relationshipDirection: 'outbound', relationshipState: null,
  credentialState: 'active', created_at: '', updated_at: '', ...over,
})

beforeEach(() => { rotateCredential.mockReset(); listPendingRevocations.mockReset(); retryPendingRevocation.mockReset() })

describe('credential state labels', () => {
  it('describes each state without secrets', () => {
    for (const s of ['active', 'rotation_in_progress', 'rotation_failed', 'revoked', 'credential_rejected', 'legacy'] as const) {
      const v = credentialStateView(s)!
      expect(v.label.length).toBeGreaterThan(5)
      expect(v.hint).not.toMatch(/[0-9a-f]{32}/)
    }
    expect(credentialStateView(null)).toBeNull()
    expect(credentialStateView('legacy')!.hint).toMatch(/cannot be rotated/)
  })
})

describe('CredentialControls', () => {
  it('rotates and tells the operator the old credential no longer works', async () => {
    rotateCredential.mockResolvedValue({ ok: true, data: { state: 'rotated' } })
    render(<CredentialControls node={node()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate credential' }))
    await waitFor(() => expect(rotateCredential).toHaveBeenCalledWith('src'))
    expect(await screen.findByText(/old one no longer works/)).toBeTruthy()
  })

  it('reports an unreachable source as "nothing was changed"', async () => {
    rotateCredential.mockResolvedValue({ ok: true, data: { state: 'failed', reason: 'source_unreachable' } })
    render(<CredentialControls node={node()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate credential' }))
    expect(await screen.findByText(/could not be reached. Nothing was changed/)).toBeTruthy()
  })

  it('offers no rotation for a revoked, legacy or inbound relationship', () => {
    const { rerender } = render(<CredentialControls node={node({ credentialState: 'revoked' })} />)
    expect(screen.queryByRole('button', { name: 'Rotate credential' })).toBeNull()
    rerender(<CredentialControls node={node({ credentialState: 'legacy', relationshipDirection: null })} />)
    expect(screen.queryByRole('button', { name: 'Rotate credential' })).toBeNull()
    rerender(<CredentialControls node={node({ relationshipDirection: 'inbound' })} />)
    expect(screen.queryByRole('button', { name: 'Rotate credential' })).toBeNull()
  })
})

describe('PendingRevocations', () => {
  it('never claims an unconfirmed revocation succeeded, and can retry', async () => {
    listPendingRevocations.mockResolvedValueOnce({ ok: true, data: [{ id: 'r1', homeName: 'Cabin', state: 'pending', attempts: 1, nextAttemptAt: 0, lastErrorCode: 'source_unreachable', createdAt: 0 }] })
    listPendingRevocations.mockResolvedValueOnce({ ok: true, data: [{ id: 'r1', homeName: 'Cabin', state: 'confirmed', attempts: 2, nextAttemptAt: 0, lastErrorCode: null, createdAt: 0 }] })
    retryPendingRevocation.mockResolvedValue({ ok: true, data: { state: 'confirmed' } })
    render(<PendingRevocations />)
    expect(await screen.findByText(/not revoked there until Helix confirms/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
    await waitFor(() => expect(retryPendingRevocation).toHaveBeenCalledWith('r1'))
    await waitFor(() => expect(screen.queryByTestId('pending-revocations')).toBeNull())
  })

  it('says plainly when retries were exhausted', async () => {
    listPendingRevocations.mockResolvedValue({ ok: true, data: [{ id: 'r2', homeName: 'Gone', state: 'abandoned', attempts: 8, nextAttemptAt: 0, lastErrorCode: 'source_unreachable', createdAt: 0 }] })
    render(<PendingRevocations />)
    expect(await screen.findByText(/may still be valid there/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry now' })).toBeNull()
  })
})
