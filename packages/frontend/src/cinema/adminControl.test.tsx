import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({
  getHealthSummary: vi.fn(), listFindingsApi: vi.fn(), lifecycle: vi.fn(), runChecksNow: vi.fn(), getAdminSettings: vi.fn(), putAdminSettings: vi.fn(),
  getActionRegistry: vi.fn(), listActionRows: vi.fn(), getActionRowApi: vi.fn(), previewAction: vi.fn(), approvePreviewApi: vi.fn(), executePreviewApi: vi.fn(), runReadOnlyApi: vi.fn(), cancelActionApi: vi.fn(),
  getSchedules: vi.fn(), disableScheduleApi: vi.fn(), getDigests: vi.fn(), getDigestApi: vi.fn(), markDigestReadApi: vi.fn(), getGovernorStatus: vi.fn(), getBackupsApi: vi.fn(),
}))
vi.mock('../api/administration', () => api)

import { ActionFlow } from './screens/admin/ActionFlow'
import { FindingsPanel, Coverage } from './screens/admin/Findings'
import { AreaSection, MaintenanceSection, OverviewHealth, ProtectionSection } from './screens/admin/Sections'

const finding = (o: Record<string, unknown> = {}) => ({ id: 'f1', ruleId: 'libraries.files_missing', subjectKind: 'library', subjectId: 'l1', subjectLabel: 'Films', severity: 'action', status: 'open', title: 'Films: 3 files are missing', explanation: 'Three catalogued files are no longer on disk.', facts: { missing: 3 }, remedies: [{ label: 'Check the library again', guidance: 'A scan reads the folder.', actionId: 'library.scan', target: { libraryId: 'l1' } }, { label: 'Look at the drive', guidance: 'Is it attached?' }], uncertainty: ['Helix cannot tell whether the drive is just disconnected.'], observedAt: '2026-12-12T10:00:00Z', firstSeenAt: '2026-12-11T10:00:00Z', lastSeenAt: '2026-12-12T10:00:00Z', verification: 'current', snoozedUntil: null, ...o })
const summary = (o: Record<string, unknown> = {}) => ({ generatedAt: '', status: 'attention', summary: { open: 1, acknowledged: 0, snoozed: 0, resolved: 0, unresolved: 1, bySeverity: { action: 1, attention: 0, info: 0 }, unverified: 0 }, attention: [], lastCheck: { startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), outcome: 'ok', trigger: 'schedule', probes: { integrity: { status: 'ok' }, catalogue: { status: 'ok' } } }, ...o })
const preview = (o: Record<string, unknown> = {}) => ({ ok: true, data: { previewId: 'p1', actionId: 'x.y', class: 'maintenance', preview: { effects: ['Scan the folder'], sideEffects: ['Reads every file name'], resourceCost: 'A few minutes', recovery: ['Nothing to undo'], irreversible: false, affected: [{ library: 'Films' }], affectedCount: 1 }, expiresAt: '', confirmPhrase: null, ...o } })
const row = (status: string, extra: Record<string, unknown> = {}) => ({ id: 'a1', actionId: 'x.y', class: 'maintenance', status, origin: 'manual', scheduleId: null, createdAt: '2026-12-12T10:00:00Z', finishedAt: null, errorCode: null, verification: null, outcome: null, target: {}, ...extra })

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getActionRegistry.mockResolvedValue({ ok: true, data: { actions: [{ id: 'x.y', title: 'x', class: 'maintenance', schedulable: false, confirmPhrase: null, needsSecret: false, jobClass: 'j' }, { id: 'backup.create', title: 'b', class: 'maintenance', schedulable: false, confirmPhrase: null, needsSecret: true, jobClass: 'j' }, { id: 'cache.clear_idle', title: 'c', class: 'destructive', schedulable: false, confirmPhrase: 'CLEAR IDLE COPIES', needsSecret: false, jobClass: 'j' }] } })
})

describe('the maintenance dialog shows every step and reports only what was verified', () => {
  it('shows exactly what will change, then needs an explicit approval, then a separate run', async () => {
    api.previewAction.mockResolvedValue(preview())
    api.approvePreviewApi.mockResolvedValue({ ok: true, data: { approvalId: 'ap', token: 'tk', expiresAt: '' } })
    api.executePreviewApi.mockResolvedValue({ ok: true, data: { started: true, replayed: false, action: row('executing') } })
    api.getActionRowApi.mockResolvedValue({ ok: true, data: { action: row('succeeded', { verification: { checked: true } }) } })
    const onClose = vi.fn()
    render(<ActionFlow actionId="x.y" target={{}} title="Scan Films" onClose={onClose} />)
    await screen.findByText('Scan the folder')
    expect(screen.getByText('STEP 1 OF 3 · PREVIEW')).toBeTruthy()
    expect(screen.getByText(/library: Films/)).toBeTruthy()
    expect(screen.getByText('Nothing to undo')).toBeTruthy()
    expect(api.approvePreviewApi).not.toHaveBeenCalled(); expect(api.executePreviewApi).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Approve this preview'))
    await screen.findByText(/Approved\. It can be used once/)
    expect(api.executePreviewApi).not.toHaveBeenCalled()      // approving does not run it
    fireEvent.click(screen.getByText('Run now'))
    await screen.findByText('Running…', { exact: false })
    await screen.findByText('Done and verified', {}, { timeout: 5000 })
    expect(api.executePreviewApi).toHaveBeenCalledWith('p1', { approvalId: 'ap', token: 'tk' })
    fireEvent.click(screen.getByText('Close')); expect(onClose).toHaveBeenCalledWith(true)
  }, 10000)

  it('a destructive action cannot be approved until the exact phrase is typed', async () => {
    api.previewAction.mockResolvedValue(preview({ class: 'destructive', confirmPhrase: 'CLEAR IDLE COPIES', preview: { effects: ['Delete 3 copies'], sideEffects: [], resourceCost: 'File deletions', recovery: [], irreversible: true, affected: [], affectedCount: 3 } }))
    render(<ActionFlow actionId="cache.clear_idle" target={{}} title="Clear" onClose={() => {}} />)
    await screen.findByText('Delete 3 copies')
    expect(screen.getByText('This cannot be undone.')).toBeTruthy()
    const approve = screen.getByText('Approve this preview') as HTMLButtonElement
    expect(approve.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Confirmation phrase'), { target: { value: 'clear idle copies' } }); expect(approve.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Confirmation phrase'), { target: { value: 'CLEAR IDLE COPIES' } }); expect(approve.disabled).toBe(false)
  })

  it('a backup passphrase must be long enough and typed twice, is sent once, and is cleared from the screen', async () => {
    api.previewAction.mockResolvedValue(preview({ actionId: 'backup.create' }))
    api.approvePreviewApi.mockResolvedValue({ ok: true, data: { approvalId: 'ap', token: 'tk', expiresAt: '' } })
    api.executePreviewApi.mockResolvedValue({ ok: true, data: { started: true, replayed: false, action: row('executing') } })
    api.getActionRowApi.mockResolvedValue({ ok: true, data: { action: row('succeeded') } })
    render(<ActionFlow actionId="backup.create" target={{ destinationId: 'd' }} title="Create a backup" onClose={() => {}} />)
    await screen.findByText('Scan the folder'); fireEvent.click(screen.getByText('Approve this preview'))
    const run = (await screen.findByText('Run now')) as HTMLButtonElement
    expect(run.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'short' } }); fireEvent.change(screen.getByLabelText('Passphrase again'), { target: { value: 'short' } }); expect(run.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'a long enough pass phrase' } }); fireEvent.change(screen.getByLabelText('Passphrase again'), { target: { value: 'different one entirely' } })
    expect(run.disabled).toBe(true); expect(screen.getByText('The two do not match.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Passphrase again'), { target: { value: 'a long enough pass phrase' } }); expect(run.disabled).toBe(false)
    expect((screen.getByLabelText('Passphrase') as HTMLInputElement).type).toBe('password')
    fireEvent.click(run)
    await waitFor(() => expect(api.executePreviewApi).toHaveBeenCalledWith('p1', { approvalId: 'ap', token: 'tk', secret: 'a long enough pass phrase' }))
    await waitFor(() => expect(screen.queryByLabelText('Passphrase')).toBeNull())
    expect(document.body.innerHTML).not.toContain('a long enough pass phrase')
  }, 10000)

  it('an unverified result is shown as not verified, never as done', async () => {
    api.previewAction.mockResolvedValue(preview())
    api.approvePreviewApi.mockResolvedValue({ ok: true, data: { approvalId: 'ap', token: 'tk', expiresAt: '' } })
    api.executePreviewApi.mockResolvedValue({ ok: true, data: { started: true, replayed: false, action: row('executing') } })
    api.getActionRowApi.mockResolvedValue({ ok: true, data: { action: row('uncertain', { errorCode: 'verification_failed' }) } })
    render(<ActionFlow actionId="x.y" target={{}} title="t" onClose={() => {}} />)
    await screen.findByText('Scan the folder'); fireEvent.click(screen.getByText('Approve this preview')); fireEvent.click(await screen.findByText('Run now'))
    await screen.findByText('Not verified', {}, { timeout: 5000 })
    expect(screen.queryByText('Done and verified')).toBeNull(); expect(screen.getByText(/verification failed/)).toBeTruthy()
  }, 10000)

  it('a refused preview says why and that nothing changed', async () => {
    api.previewAction.mockResolvedValue({ ok: false, error: 'That folder is not on a different drive', details: { reason: 'same_device' } })
    render(<ActionFlow actionId="x.y" target={{}} title="t" onClose={() => {}} />)
    await screen.findByText(/same device/); expect(screen.getByText('Nothing was changed.')).toBeTruthy()
    expect(api.approvePreviewApi).not.toHaveBeenCalled()
  })

  it('a stale approval is reported as such and offers nothing to retry blindly', async () => {
    api.previewAction.mockResolvedValue(preview())
    api.approvePreviewApi.mockResolvedValue({ ok: true, data: { approvalId: 'ap', token: 'tk', expiresAt: '' } })
    api.executePreviewApi.mockResolvedValue({ ok: false, error: 'The target changed after you previewed it; preview again' })
    render(<ActionFlow actionId="x.y" target={{}} title="t" onClose={() => {}} />)
    await screen.findByText('Scan the folder'); fireEvent.click(screen.getByText('Approve this preview')); fireEvent.click(await screen.findByText('Run now'))
    await screen.findByText(/preview again/); expect(screen.queryByText('Done and verified')).toBeNull()
  })
})

describe('findings tell the truth about what is known', () => {
  it('shows severity, explanation, uncertainty and remedies; only remedies with an action get a preview button', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [finding()], total: 1 } })
    render(<FindingsPanel area="libraries" />)
    const a = await screen.findByRole('article', { name: 'Films: 3 files are missing' })
    expect(within(a).getByText('NEEDS YOU')).toBeTruthy()
    expect(within(a).getByText(/no longer on disk/)).toBeTruthy()
    expect(within(a).getByText(/cannot tell whether the drive is just disconnected/)).toBeTruthy()
    expect(within(a).getAllByText('Preview…')).toHaveLength(1)
    expect(api.listFindingsApi).toHaveBeenCalledWith({ area: 'libraries', status: 'unresolved' })
  })
  it('marks a finding whose latest check could not finish as last known, not current', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [finding({ verification: 'unverified' })], total: 1 } })
    render(<FindingsPanel />)
    await screen.findByText(/last known; the latest check could not confirm it/)
  })
  it('an empty list does not claim everything was checked', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [], total: 0 } })
    render(<FindingsPanel />)
    await screen.findByText(/not that every check ran/)
  })
  it('acknowledge goes through the server and refreshes; snooze sends a date a week out', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [finding()], total: 1 } })
    api.lifecycle.mockResolvedValue({ ok: true, data: { finding: finding() } })
    render(<FindingsPanel />)
    fireEvent.click(await screen.findByText('Acknowledge')); await waitFor(() => expect(api.lifecycle).toHaveBeenCalledWith('f1', 'acknowledge', {}))
    fireEvent.click(screen.getByText('Snooze 7 days'))
    await waitFor(() => expect(api.lifecycle).toHaveBeenCalledWith('f1', 'snooze', { until: expect.stringMatching(/^20\d\d-/) }))
  })
  it('a failed save is shown, not swallowed', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [finding()], total: 1 } })
    api.lifecycle.mockResolvedValue({ ok: false, error: 'That finding is already resolved' })
    render(<FindingsPanel />)
    fireEvent.click(await screen.findByText('Acknowledge')); await screen.findByText('That finding is already resolved')
  })
})

describe('coverage and the overview never present unknown as healthy', () => {
  it('says nothing is known before the first check', () => {
    render(<Coverage summary={summary({ lastCheck: null }) as never} area="storage" />)
    expect(screen.getByText(/nothing here is known\. Unknown is not the same as healthy/)).toBeTruthy()
  })
  it('names the checks that did not finish and says the findings are the last known state', () => {
    render(<Coverage summary={summary({ lastCheck: { startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), outcome: 'ok', trigger: 'schedule', probes: { integrity: { status: 'unavailable', errorCode: 'deferred_busy' }, catalogue: { status: 'ok' } } } }) as never} area="libraries" />)
    expect(screen.getByText(/integrity \(unavailable, waiting for playback to end\)/)).toBeTruthy()
    expect(screen.getByText(/last known state/)).toBeTruthy()
  })
  it('the overview headline for an unchecked Home is "unknown", not "fine"', () => {
    render(<OverviewHealth summary={summary({ status: 'unknown', lastCheck: null, summary: { open: 0, acknowledged: 0, snoozed: 0, resolved: 0, unresolved: 0, bySeverity: { action: 0, attention: 0, info: 0 }, unverified: 0 } }) as never} onOpen={() => {}} onRefresh={() => {}} />)
    expect(screen.getByText(/unknown rather than healthy/)).toBeTruthy()
    expect(screen.queryByText(/looks fine/)).toBeNull()
  })
  it('the overview counts what needs you and lets you start a check', async () => {
    api.runChecksNow.mockResolvedValue({ ok: true, data: { started: true } })
    const onOpen = vi.fn()
    render(<OverviewHealth summary={summary({ status: 'action' }) as never} onOpen={onOpen} onRefresh={() => {}} />)
    expect(screen.getByText(/Something needs you\./)).toBeTruthy(); expect(screen.getByText(/1 need you/)).toBeTruthy()
    fireEvent.click(screen.getByText('Check now')); await screen.findByText(/Checking now/)
    fireEvent.click(screen.getByText('See what needs attention')); expect(onOpen).toHaveBeenCalledWith('attention')
  })
})

describe('protection and maintenance sections', () => {
  beforeEach(() => { api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [], total: 0 } }) })
  it('protection says plainly when no destination is approved and offers only approved-folder actions', async () => {
    api.getBackupsApi.mockResolvedValue({ ok: true, data: { destinations: [], backups: [], note: 'n' } })
    render(<MemoryRouter><ProtectionSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    await screen.findByText('No folder or drive is approved for backups.'); await screen.findByText('No backup has been made.')
    expect(screen.getByText(/never uploads anywhere, and never deletes a backup/)).toBeTruthy()
    expect(screen.queryByText(/Delete backup|Prune/i)).toBeNull()
  })
  it('protection shows an unreachable destination as unavailable and does not offer to back up to it', async () => {
    api.getBackupsApi.mockResolvedValue({ ok: true, data: { destinations: [{ id: 'd1', label: 'USB drive', kind: 'external_drive', path: '/mnt/usb', state: 'missing', reason: 'The folder is not there.' }], backups: [], note: 'n' } })
    render(<MemoryRouter><ProtectionSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    await screen.findByText(/missing · The folder is not there\./)
    expect((screen.getByText('Create backup…') as HTMLButtonElement).disabled).toBe(true)
  })
  it('backups show checked-files and restore-tested state honestly (never "verified" for a file check)', async () => {
    api.getBackupsApi.mockResolvedValue({ ok: true, data: { destinations: [], backups: [{ id: 'b1', destinationId: 'd1', name: 'n', createdAt: '2026-12-10T10:00:00Z', sizeBytes: 5 * 1048576, verifyStatus: 'checksums_ok', verifiedAt: new Date().toISOString(), rehearsalStatus: null, rehearsedAt: null }], note: 'n' } })
    render(<MemoryRouter><ProtectionSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    await screen.findByText(/^OK just now/); expect(screen.getByText('never')).toBeTruthy()
  })
  it('maintenance: no schedules means nothing runs; the guard is off; guard and schedules are explained in plain words', async () => {
    api.getSchedules.mockResolvedValue({ ok: true, data: { schedules: [], limits: { max: 20, failuresBeforeSuspend: 3 }, note: '' } })
    api.listActionRows.mockResolvedValue({ ok: true, data: { actions: [] } })
    api.getDigests.mockResolvedValue({ ok: true, data: { digests: [], unread: 0 } })
    api.getGovernorStatus.mockResolvedValue({ ok: true, data: { governor: { enabled: false, holding: false, releaseNeeded: 4, releaseStreak: 0, metrics: 'not_observed', missingOptional: [], last: null, recent: [], counters: { observations: 0, vetoed: 0, released: 0, baselineOnly: 0 }, notes: ['This guard can only delay background work.'] } } })
    render(<MemoryRouter><MaintenanceSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    await screen.findByText('No schedules. Nothing runs by itself.')
    expect(await screen.findByText(/It is switched off\./)).toBeTruthy()
    expect(screen.getByText('Nothing has been run.')).toBeTruthy()
    expect(screen.getByText(/No digest yet/)).toBeTruthy()
    expect(screen.getByText('Switch the guard on')).toBeTruthy()
  })
  it('maintenance: a suspended schedule says so and its plain reason, and a schedule can be switched off', async () => {
    const s = { id: 'sch_1', actionId: 'db.wal_checkpoint', actionTitle: 'Fold the database journal', target: {}, intervalHours: 168, window: { startMin: 120, endMin: 300, utcOffsetMin: 0 }, budget: { maxRuntimeSec: 120, maxRunsPerWeek: 2 }, enabled: true, state: 'waiting', nextRunAt: '2026-12-13T02:00:00Z', lastRunAt: null, lastOutcome: 'deferred:playback', upcoming: [], recent: [], plain: 'Waiting: someone is playing or converting.' }
    api.getSchedules.mockResolvedValue({ ok: true, data: { schedules: [s, { ...s, id: 'sch_2', enabled: false, state: 'suspended', nextRunAt: null, lastOutcome: 'suspended:failures', plain: 'Stopped after three runs in a row did not succeed. Nothing will run until you review it and switch it on again.' }], limits: { max: 20, failuresBeforeSuspend: 3 }, note: '' } })
    api.disableScheduleApi.mockResolvedValue({ ok: true, data: { disabled: true, stoppedRuns: 0 } })
    api.listActionRows.mockResolvedValue({ ok: true, data: { actions: [{ ...row('uncertain', { origin: 'schedule', errorCode: 'verification_failed' }) }] } })
    api.getDigests.mockResolvedValue({ ok: true, data: { digests: [], unread: 0 } })
    api.getGovernorStatus.mockResolvedValue({ ok: true, data: { governor: { enabled: true, holding: true, releaseNeeded: 4, releaseStreak: 1, metrics: 'complete', missingOptional: ['swap activity'], last: { at: new Date().toISOString(), baseline: { allowed: true, reason: 'ok' }, applied: { allowed: false, reason: 'pressure' }, verdict: { engaged: true, plain: 'The processor is busy (90% in use, limit 60%). Background work waits.', metrics: 'complete', missingOptional: ['swap activity'], streak: 1 } }, recent: [], counters: { observations: 3, vetoed: 1, released: 0, baselineOnly: 0 }, notes: ['n'] } } })
    render(<MemoryRouter><MaintenanceSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    await screen.findByText(/Stopped after three runs in a row did not succeed/)
    expect(screen.getByText(/The processor is busy \(90% in use, limit 60%\)/)).toBeTruthy()
    expect(screen.getByText(/Not measured: swap activity/)).toBeTruthy()
    expect(screen.getByText(/not verified · verification failed/)).toBeTruthy()
    expect(screen.getByText('scheduled')).toBeTruthy()
    fireEvent.click(screen.getByText('Switch off')); await screen.findByText('Switched off.')
    expect(api.disableScheduleApi).toHaveBeenCalledWith('sch_1')
  })
  it('creating a schedule goes through the preview dialog with the exact spec, never saves directly', async () => {
    api.getSchedules.mockResolvedValue({ ok: true, data: { schedules: [], limits: { max: 20, failuresBeforeSuspend: 3 }, note: '' } })
    api.listActionRows.mockResolvedValue({ ok: true, data: { actions: [] } }); api.getDigests.mockResolvedValue({ ok: true, data: { digests: [], unread: 0 } })
    api.getGovernorStatus.mockResolvedValue({ ok: true, data: { governor: { enabled: false, holding: false, releaseNeeded: 4, releaseStreak: 0, metrics: 'not_observed', missingOptional: [], last: null, recent: [], counters: { observations: 0, vetoed: 0, released: 0, baselineOnly: 0 }, notes: ['n'] } } })
    api.previewAction.mockResolvedValue(preview({ actionId: 'schedule.configure' }))
    render(<MemoryRouter><MaintenanceSection summary={summary() as never} onChanged={() => {}} /></MemoryRouter>)
    fireEvent.click(await screen.findByText('New schedule…'))
    fireEvent.change(screen.getByLabelText('Every hours'), { target: { value: '72' } })
    const previews = screen.getAllByText('Preview…'); fireEvent.click(previews[previews.length - 1])
    await waitFor(() => expect(api.previewAction).toHaveBeenCalledTimes(1))
    const [id, target] = api.previewAction.mock.calls[0]
    expect(id).toBe('schedule.configure')
    expect(target).toMatchObject({ op: 'save', spec: { actionId: 'db.wal_checkpoint', intervalHours: 72, budget: { maxRuntimeSec: 120, maxRunsPerWeek: 2 }, enabled: true } })
    expect(api.approvePreviewApi).not.toHaveBeenCalled(); expect(api.executePreviewApi).not.toHaveBeenCalled()
  })
  it('an area section with no data yet reads as unknown, and Trusted Homes explains Helix only reports', async () => {
    api.listFindingsApi.mockResolvedValue({ ok: true, data: { findings: [], total: 0 } })
    render(<MemoryRouter><AreaSection title="Trusted Homes" area="homes" summary={summary({ lastCheck: null }) as never} onChanged={() => {}} blurb="b" /></MemoryRouter>)
    await screen.findByText(/has not run its health checks yet/)
  })
})
