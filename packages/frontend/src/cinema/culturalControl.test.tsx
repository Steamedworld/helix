import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const api = vi.hoisted(() => ({ getCulturalStatus: vi.fn(), getCulturalInbox: vi.fn(), getCulturalMappings: vi.fn(), getCulturalReview: vi.fn() }))
const flow = vi.hoisted(() => ({ calls: [] as Array<{ actionId: string; target: unknown }> }))
vi.mock('../api/cultural', () => api)
vi.mock('./screens/admin/ActionFlow', () => ({ ActionFlow: (p: { actionId: string; target: unknown; title: string }) => { flow.calls.push({ actionId: p.actionId, target: p.target }); return <div role="dialog">{p.title}</div> } }))
import { CulturalSection } from './screens/admin/Cultural'

const base = {
  enabled: false, profile: { label: 'production', reason: 'Development packages are refused', productionPackagesAdmitted: false }, trustRoot: null, activeGeneration: null, highestSeenGeneration: null,
  retainedGenerations: [], verification: 'none', lastSuccessfulImport: null, expiration: null, revocations: { total: 0, reinstatements: 0, awaitingAcknowledgement: [] },
  availability: { status: 'DISABLED', reason: 'off', restore: '', asOf: null }, rotationProposal: null, recentFailures: [],
}
const ok = (data: unknown) => ({ ok: true, data })
beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); flow.calls = []; api.getCulturalInbox.mockResolvedValue(ok({ entries: [] })); api.getCulturalMappings.mockResolvedValue(ok({ available: false, confirmed: [], rejected: [] })); api.getCulturalReview.mockResolvedValue(ok({ available: false, proposals: [], scanned: 0 })) })

describe('Cultural Bridge in Helix Control', () => {
  it('off by default shows DISABLED and no fabricated figures', async () => {
    api.getCulturalStatus.mockResolvedValue(ok({ bridge: base }))
    render(<CulturalSection />)
    expect((await screen.findByTestId('cultural-availability')).textContent).toMatch(/^DISABLED/)
    expect(screen.getByText('never')).toBeTruthy()
    expect(screen.getByText(/No trust root is pinned/)).toBeTruthy()
    fireEvent.click(screen.getByText('Turn on…'))
    expect(flow.calls).toEqual([{ actionId: 'cultural.set_enabled', target: { enabled: true } }])
  })
  it('shows reconciliation, rotation proposals, pending acknowledgements and retained generations, each opening the approval dialog', async () => {
    api.getCulturalStatus.mockResolvedValue(ok({ bridge: { ...base, enabled: true, profile: { ...base.profile, label: 'development-qualification' },
      trustRoot: { publisherId: 'p', packageId: 's', environment: 'development', pinnedAt: '2026-12-10T00:00:00Z', keys: [{ keyId: 'ed25519:aaaa', fingerprint: 'sha256:' + 'a'.repeat(64), status: 'active', validFromGeneration: 1, validToGeneration: null }] },
      activeGeneration: 2, highestSeenGeneration: 3, verification: 'verified', lastSuccessfulImport: { at: '2026-12-10T00:00:00Z', generation: 3, manifestSha256: 'x' },
      retainedGenerations: [{ generation: 1, manifestSha256: 'a', publishedAt: '2026-12-01T00:00:00Z', expiresAt: null, importedAt: '2026-12-02T00:00:00Z', intact: false }, { generation: 2, manifestSha256: 'b', publishedAt: '2026-12-02T00:00:00Z', expiresAt: null, importedAt: '2026-12-03T00:00:00Z', intact: true }],
      revocations: { total: 4, reinstatements: 1, awaitingAcknowledgement: [{ reinstatementId: 'rei-1', reasonClass: 'SUPPRESSION', subjectKind: 'work' }] },
      availability: { status: 'RECONCILIATION_REQUIRED', reason: 'The ledger anchor is missing', restore: 'Import the newest package', asOf: '2026-12-02T00:00:00Z' },
      rotationProposal: { toKeyId: 'ed25519:bbbb', toFingerprint: 'sha256:' + 'b'.repeat(64), fromKeyId: 'ed25519:aaaa', generation: 4, proposedAt: '' },
      recentFailures: [{ at: '2026-12-10T00:00:00Z', entry: 'bad', code: 'CHECKSUM_MISMATCH', outcome: 'refused' }] } }))
    api.getCulturalInbox.mockResolvedValue(ok({ entries: [{ name: 'g4', kind: 'directory' }, { name: 'root.json', kind: 'json' }] }))
    render(<CulturalSection />)
    expect((await screen.findByTestId('cultural-availability')).textContent).toMatch(/RECONCILIATION_REQUIRED.*Ordinary Helix is unaffected/)
    expect(screen.getByText('The ledger anchor is missing')).toBeTruthy()
    expect(screen.getByText('MISSING')).toBeTruthy()
    expect(screen.getByText('CHECKSUM_MISMATCH')).toBeTruthy()
    expect(screen.getByText(/2 \(newest seen 3\)/)).toBeTruthy()
    expect((screen.getByText('Pin trust root…') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByText('Roll back…') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Review the new key…'))
    fireEvent.click(screen.getByText('Acknowledge…'))
    fireEvent.click(screen.getByText('Import…'))
    expect(flow.calls.map((c) => c.actionId)).toEqual(['cultural.approve_key_rotation', 'cultural.acknowledge_reinstatement', 'cultural.import_package'])
  })
  it('identity links and proposals: nothing is linked without the approval dialog, and uncertainty is spelled out', async () => {
    api.getCulturalStatus.mockResolvedValue(ok({ bridge: { ...base, enabled: true, availability: { status: 'AVAILABLE', reason: '', restore: '', asOf: null } } }))
    api.getCulturalMappings.mockResolvedValue(ok({ available: true, confirmed: [{ workId: 'w1', effectiveWorkId: null, mediaItemId: 'm9', title: 'Old Copy', workTitle: null, state: 'withheld', decidedAt: '' }], rejected: [] }))
    api.getCulturalReview.mockResolvedValue(ok({ available: true, scanned: 3, proposals: [{ itemId: 'm1', title: 'Salt', year: 1950, kind: 'movie', status: 'needs_review', reason: 'x', candidates: [
      { workId: 'w2', title: 'Salt', year: 1950, family: 'film', signals: ['title'], yearDelta: 0, concerns: ['several_candidates'] }, { workId: 'w3', title: 'Salt', year: 1951, family: 'film', signals: ['title'], yearDelta: 1, concerns: ['several_candidates', 'year_differs'] }] }] }))
    render(<CulturalSection />)
    expect(await screen.findByText('withheld')).toBeTruthy()
    expect(screen.getByText('several candidates, year differs')).toBeTruthy()
    fireEvent.click(screen.getAllByText('Link…')[1])
    fireEvent.click(screen.getAllByText('Not this…')[0])
    fireEvent.click(screen.getByText('Remove…'))
    expect(flow.calls).toEqual([
      { actionId: 'cultural.confirm_mapping', target: { workId: 'w3', mediaItemId: 'm1' } },
      { actionId: 'cultural.reject_mapping', target: { workId: 'w2', mediaItemId: 'm1' } },
      { actionId: 'cultural.remove_mapping', target: { workId: 'w1', mediaItemId: 'm9' } },
    ])
  })
})
