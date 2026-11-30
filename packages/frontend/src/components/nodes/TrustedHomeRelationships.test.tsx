import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const revokeRelationship = vi.fn()
vi.mock('../../api/nodes', () => ({ revokeRelationship: (id: string) => revokeRelationship(id) }))

import { ConnectedHomeRow, inviteStatusView, relationshipView } from './TrustedHomeRelationships'
import type { NodeRecord } from '../../api/nodes'

const node = (over: Partial<NodeRecord> = {}): NodeRecord => ({
  id: 'peer', name: 'Cabin', kind: 'remote', base_url: null, status: 'unknown', last_seen_at: null, last_sync_at: null, last_error: null,
  has_federation_token: false, capabilities: null, lastPlaybackIssue: null, progressSyncEnabled: false, allowProgressPush: false,
  allowProgressReceive: false, allowProgressUserIdentity: false, relationshipDirection: 'inbound', relationshipState: 'established',
  created_at: '', updated_at: '', ...over,
})

beforeEach(() => { revokeRelationship.mockReset(); vi.spyOn(window, 'confirm').mockReturnValue(true) })
afterEach(() => { vi.restoreAllMocks() })

describe('invitation and connection states', () => {
  it('describes every invitation state in plain language', () => {
    expect(inviteStatusView({ status: 'pending', used_by_home_name: null }).label).toBe('Pending')
    expect(inviteStatusView({ status: 'expired', used_by_home_name: null }).label).toBe('Expired')
    expect(inviteStatusView({ status: 'revoked', used_by_home_name: null }).label).toBe('Revoked')
    const accepted = inviteStatusView({ status: 'accepted', used_by_home_name: 'Cabin' })
    expect(accepted.label).toBe('Accepted')
    expect(accepted.hint).toMatch(/does not disconnect/i) // revoking/expiry never ends a relationship
  })

  it('distinguishes connection established, unavailable and revoked', () => {
    expect(relationshipView('established', 'online').label).toBe('Connection established')
    expect(relationshipView('established', 'offline').label).toBe('Connection unavailable')
    expect(relationshipView('awaiting_first_use', 'unknown').label).toMatch(/not used yet/)
    expect(relationshipView('revoked', 'offline').label).toBe('Connection revoked')
  })

  it('states the consequences before revoking, then shows the revoked state', async () => {
    revokeRelationship.mockResolvedValue({ ok: true, data: { revoked: true } })
    const changed = vi.fn()
    render(<ConnectedHomeRow node={node()} onChanged={changed} />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }))
    const prompt = String((window.confirm as unknown as { mock: { calls: string[][] } }).mock.calls[0][0])
    expect(prompt).toMatch(/immediately/)
    expect(prompt).toMatch(/Nothing is deleted/)
    expect(prompt).toMatch(/new invitation/)
    await waitFor(() => expect(revokeRelationship).toHaveBeenCalledWith('peer'))
    await waitFor(() => expect(changed).toHaveBeenCalledWith(expect.objectContaining({ relationshipState: 'revoked' })))
  })

  it('does not revoke when cancelled, and reports failures calmly', async () => {
    ;(window.confirm as unknown as { mockReturnValue: (v: boolean) => void }).mockReturnValue(false)
    const { unmount } = render(<ConnectedHomeRow node={node()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }))
    expect(revokeRelationship).not.toHaveBeenCalled()
    unmount()

    ;(window.confirm as unknown as { mockReturnValue: (v: boolean) => void }).mockReturnValue(true)
    revokeRelationship.mockResolvedValue({ ok: false, error: 'SQLITE_ERROR stack trace at /srv/x' })
    render(<ConnectedHomeRow node={node()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not revoke the connection. Try again.') // no raw upstream/internal text
  })

  it('offers no action once revoked', () => {
    render(<ConnectedHomeRow node={node({ relationshipState: 'revoked' })} onChanged={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Revoke connection' })).toBeNull()
    expect(screen.getByText('Connection revoked')).toBeTruthy()
  })
})
