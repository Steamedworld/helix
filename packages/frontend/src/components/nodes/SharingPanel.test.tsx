import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const getSharing = vi.fn()
const shareLibrary = vi.fn()
const unshareLibrary = vi.fn()
vi.mock('../../api/nodes', () => ({
  getSharing: (id: string) => getSharing(id),
  shareLibrary: (...a: unknown[]) => shareLibrary(...a),
  unshareLibrary: (...a: unknown[]) => unshareLibrary(...a),
}))
import { SharingPanel } from './SharingPanel'

const info = (over = {}) => ({
  nodeId: 'peer', mode: 'scoped', relationshipRevoked: false,
  libraries: [
    { id: 'l1', name: 'Films', kind: 'movies', itemCount: 12, shared: false, canView: false, canPlay: false },
    { id: 'l2', name: 'Private', kind: 'movies', itemCount: 3, shared: false, canView: false, canPlay: false },
  ],
  effective: { discover: 'x', metadata: 'x', play: 'x', progress: 'x' },
  recentActivity: [{ at: '2026-11-30T10:00:00Z', action: 'sharing_grant_removed', result: 'success', libraryName: 'Old' }],
  ...over,
})

beforeEach(() => { getSharing.mockReset(); shareLibrary.mockReset(); unshareLibrary.mockReset() })

describe('SharingPanel', () => {
  it('makes it clear that trust shares nothing by default', async () => {
    getSharing.mockResolvedValue({ ok: true, data: info() })
    render(<SharingPanel nodeId="peer" nodeName="Cabin" />)
    expect(await screen.findByText(/does not share anything/i)).toBeTruthy()
    expect(screen.getByText(/currently sees none of your libraries/i)).toBeTruthy()
    expect((screen.getByLabelText(/Films/) as HTMLSelectElement).value).toBe('none')
  })

  it('grants browse-and-play to one library and refreshes', async () => {
    getSharing.mockResolvedValue({ ok: true, data: info() })
    shareLibrary.mockResolvedValue({ ok: true, data: {} })
    render(<SharingPanel nodeId="peer" nodeName="Cabin" />)
    fireEvent.change(await screen.findByLabelText(/Films/), { target: { value: 'play' } })
    await waitFor(() => expect(shareLibrary).toHaveBeenCalledWith('peer', 'l1', true))
    expect(unshareLibrary).not.toHaveBeenCalled()
    expect(await screen.findByText(/"Films" is shared with Cabin/)).toBeTruthy()
  })

  it('removes access and states what removal does and does not do', async () => {
    getSharing.mockResolvedValue({ ok: true, data: info({ libraries: [{ id: 'l1', name: 'Films', kind: 'movies', itemCount: 12, shared: true, canView: true, canPlay: true }] }) })
    unshareLibrary.mockResolvedValue({ ok: true, data: { removed: true } })
    render(<SharingPanel nodeId="peer" nodeName="Cabin" />)
    fireEvent.change(await screen.findByLabelText(/Films/), { target: { value: 'none' } })
    await waitFor(() => expect(unshareLibrary).toHaveBeenCalledWith('peer', 'l1'))
    expect(await screen.findByText(/denied immediately/i)).toBeTruthy()
  })

  it('shows recent sharing activity and a safe error without technical detail', async () => {
    getSharing.mockResolvedValue({ ok: true, data: info() })
    shareLibrary.mockResolvedValue({ ok: false, error: 'SQLITE_ERROR at /srv/x' })
    render(<SharingPanel nodeId="peer" nodeName="Cabin" />)
    expect(await screen.findByText(/Library no longer shared \(Old\)/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Films/), { target: { value: 'view' } })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not change sharing. Try again.')
  })

  it('explains that a legacy Home-wide-token connection cannot be scoped', async () => {
    getSharing.mockResolvedValue({ ok: true, data: info({ mode: 'legacy', libraries: [] }) })
    render(<SharingPanel nodeId="peer" nodeName="Old" />)
    expect(await screen.findByText(/Home-wide token, which cannot be limited per library/)).toBeTruthy()
  })
})
