import { apiFetch } from './client'

/**
 * Helix Control administration (Wave IX). Every call is admin-only and server-enforced. Nothing here invents a figure: where the
 * server says it has not observed something, the types carry that through (`status: 'unknown'`, `verification: 'unverified'`).
 */
export type Severity = 'info' | 'attention' | 'action'
export type FindingStatus = 'open' | 'acknowledged' | 'snoozed' | 'resolved'
export interface Remedy { label: string; guidance: string; actionId?: string; target?: Record<string, unknown> }
export interface Finding {
  id: string; ruleId: string; subjectKind: string; subjectId: string; subjectLabel: string; severity: Severity; status: FindingStatus
  title: string; explanation: string; facts: Record<string, unknown>; remedies: Remedy[]; uncertainty: string[]
  observedAt: string; firstSeenAt: string; lastSeenAt: string; verification: 'current' | 'unverified'; snoozedUntil: string | null
}
export interface HealthSummary {
  generatedAt: string
  status: 'unknown' | 'ok' | 'attention' | 'action' | 'unverified'
  summary: { open: number; acknowledged: number; snoozed: number; resolved: number; unresolved: number; bySeverity: Record<Severity, number>; unverified: number }
  attention: Finding[]
  lastCheck: null | { startedAt: string; finishedAt: string | null; outcome: string; trigger: string; probes: Record<string, { status: string; errorCode?: string; truncated?: boolean }> }
}
const H = '/api/v1/admin/health'
export const getHealthSummary = () => apiFetch<HealthSummary>(`${H}/summary`)
export const listFindingsApi = (q: { area?: string; status?: string; limit?: number } = {}) => {
  const p = new URLSearchParams(); if (q.area) p.set('area', q.area); if (q.status) p.set('status', q.status); p.set('limit', String(q.limit ?? 100))
  return apiFetch<{ findings: Finding[]; total: number }>(`${H}/findings?${p}`)
}
export const lifecycle = (id: string, kind: 'acknowledge' | 'unacknowledge' | 'snooze' | 'resolve', body: { note?: string; until?: string } = {}) =>
  apiFetch<{ finding: Finding }>(`${H}/findings/${encodeURIComponent(id)}/${kind}`, { method: 'POST', body: JSON.stringify(body) })
export const runChecksNow = () => apiFetch<{ started: true }>(`${H}/probes/run`, { method: 'POST', body: '{}' })
export interface AdminSettings { governorVeto: { enabled: boolean }; digest: { enabled: boolean }; probes: { enabled: boolean; intervalMinutes: number }; [k: string]: unknown }
export const getAdminSettings = () => apiFetch<AdminSettings>(`${H}/settings`)
export const putAdminSettings = (s: unknown) => apiFetch<AdminSettings>(`${H}/settings`, { method: 'PUT', body: JSON.stringify(s) })

// ---- the authorization contract ----------------------------------------------------------------------------------
export type ActionStatus = 'previewed' | 'executing' | 'succeeded' | 'failed' | 'uncertain' | 'expired' | 'rejected' | 'cancelled'
export interface PreviewBody { effects: string[]; sideEffects: string[]; resourceCost: string; recovery: string[]; irreversible: boolean; affected: Array<Record<string, unknown>>; affectedCount: number; info?: Record<string, unknown> }
export interface PreviewResult { previewId: string; actionId: string; class: 'read_only' | 'maintenance' | 'destructive'; preview: PreviewBody; expiresAt: string; confirmPhrase: string | null }
export interface ActionRow { id: string; actionId: string; class: string; status: ActionStatus; origin: string; scheduleId: string | null; createdAt: string; finishedAt: string | null; errorCode: string | null; verification: Record<string, unknown> | null; outcome: Record<string, unknown> | null; target: Record<string, unknown> }
export interface RegistryAction { id: string; title: string; class: 'read_only' | 'maintenance' | 'destructive'; schedulable: boolean; confirmPhrase: string | null; needsSecret?: boolean; jobClass: string }
const A = '/api/v1/admin/actions'
export const getActionRegistry = () => apiFetch<{ actions: RegistryAction[] }>(`${A}/registry`)
export const listActionRows = (limit = 40) => apiFetch<{ actions: ActionRow[] }>(`${A}?limit=${limit}`)
export const getActionRowApi = (id: string) => apiFetch<{ action: ActionRow }>(`${A}/${encodeURIComponent(id)}`)
export const previewAction = (actionId: string, target: unknown) => apiFetch<PreviewResult>(`${A}/${encodeURIComponent(actionId)}/preview`, { method: 'POST', body: JSON.stringify({ target }) })
export const approvePreviewApi = (previewId: string, confirm?: string) => apiFetch<{ approvalId: string; token: string; expiresAt: string }>(`${A}/previews/${encodeURIComponent(previewId)}/approve`, { method: 'POST', body: JSON.stringify(confirm ? { confirm } : {}) })
export const executePreviewApi = (previewId: string, a: { approvalId: string; token: string; secret?: string }) =>
  apiFetch<{ started: boolean; replayed: boolean; action: ActionRow }>(`${A}/previews/${encodeURIComponent(previewId)}/execute`, { method: 'POST', body: JSON.stringify(a) })
export const runReadOnlyApi = (actionId: string, target: unknown = {}) => apiFetch<{ action: ActionRow }>(`${A}/${encodeURIComponent(actionId)}/run`, { method: 'POST', body: JSON.stringify({ target }) })
export const cancelActionApi = (id: string) => apiFetch<{ cancelling: true }>(`${A}/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' })

// ---- automation ---------------------------------------------------------------------------------------------------
export interface QuietWindow { startMin: number; endMin: number; utcOffsetMin: number }
export interface ScheduleView {
  id: string; actionId: string; actionTitle: string; target: Record<string, unknown>; intervalHours: number; window: QuietWindow; budget: { maxRuntimeSec: number; maxRunsPerWeek: number }
  enabled: boolean; state: 'off' | 'waiting' | 'running' | 'suspended'; nextRunAt: string | null; lastRunAt: string | null; lastOutcome: string | null; upcoming: string[]
  recent: Array<{ id: string; status: string; at: string; errorCode: string | null }>; plain: string
}
export interface DigestSummary { id: string; weekStart: string; createdAt: string; readAt: string | null }
export interface DigestBody {
  weekStart: string; weekEnd: string; generatedAt: string; observed: { healthChecks: number }
  findings: { opened: number; resolved: number; unresolvedNow: number; unverifiedNow: number; needsAttention: Array<{ id: string; title: string; severity: string; since: string }> }
  actions: { total: number; succeeded: number; failed: number; uncertain: number; scheduled: number }
  protection: { destinations: number; newestBackupAt: string | null; newestBackupAgeDays: number | null; lastVerifiedAt: string | null; lastRehearsalOkAt: string | null; backupsMadeThisWeek: number }
  schedules: { configured: number; on: number; suspended: number; runsThisWeek: number }
  notes: string[]
}
export interface VetoRecord { at: string; baseline: { allowed: boolean; reason: string }; applied: { allowed: boolean; reason: string }; verdict: { engaged: boolean; plain: string; metrics: string; missingOptional: string[]; streak: number } }
export interface GovernorStatus { enabled: boolean; holding: boolean; releaseNeeded: number; releaseStreak: number; metrics: 'complete' | 'baseline_only' | 'not_observed'; missingOptional: string[]; last: VetoRecord | null; recent: VetoRecord[]; counters: { observations: number; vetoed: number; released: number; baselineOnly: number }; notes: string[] }
export const getSchedules = () => apiFetch<{ schedules: ScheduleView[]; limits: { max: number; failuresBeforeSuspend: number }; note: string }>('/api/v1/admin/schedules')
export const disableScheduleApi = (id: string) => apiFetch<{ disabled: true; stoppedRuns: number }>(`/api/v1/admin/schedules/${encodeURIComponent(id)}/disable`, { method: 'POST', body: '{}' })
export const getDigests = () => apiFetch<{ digests: DigestSummary[]; unread: number }>('/api/v1/admin/digests')
export const getDigestApi = (id: string) => apiFetch<{ digest: DigestSummary & { body: DigestBody | null } }>(`/api/v1/admin/digests/${encodeURIComponent(id)}`)
export const markDigestReadApi = (id: string) => apiFetch<{ read: true }>(`/api/v1/admin/digests/${encodeURIComponent(id)}/read`, { method: 'POST', body: '{}' })
export const getGovernorStatus = () => apiFetch<{ governor: GovernorStatus }>('/api/v1/admin/governor')

// ---- protection ---------------------------------------------------------------------------------------------------
export interface BackupDestination { id: string; label: string; kind: 'local_dir' | 'external_drive'; path: string; state: string; reason: string }
export interface BackupRecordView { id: string; destinationId: string; name: string; createdAt: string; sizeBytes: number; verifyStatus: string | null; verifiedAt: string | null; rehearsalStatus: string | null; rehearsedAt: string | null }
export const getBackupsApi = () => apiFetch<{ destinations: BackupDestination[]; backups: BackupRecordView[]; note: string }>('/api/v1/admin/backups')
