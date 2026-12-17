import { apiFetch } from './client'

/** Wave XI-A Cultural Bridge: administrator-only status. Every change goes through the maintenance actions (`cultural.*`). */
export type CulturalAvailability = 'DISABLED' | 'UNINITIALISED' | 'AVAILABLE' | 'EXPIRED' | 'RECONCILIATION_REQUIRED' | 'PROFILE_REFUSED'
export interface CulturalBridgeStatus {
  enabled: boolean
  profile: { label: string; reason: string; productionPackagesAdmitted: false }
  trustRoot: null | { publisherId: string; packageId: string; environment: string; pinnedAt: string | null; keys: Array<{ keyId: string; fingerprint: string; status: string; validFromGeneration: number; validToGeneration: number | null }> }
  activeGeneration: number | null
  highestSeenGeneration: number | null
  retainedGenerations: Array<{ generation: number; manifestSha256: string; publishedAt: string; expiresAt: string | null; importedAt: string; intact: boolean }>
  verification: 'verified' | 'unverifiable' | 'none'
  lastSuccessfulImport: { at: string; generation: number | null; manifestSha256: string | null } | null
  expiration: { expiresAt: string | null; expired: boolean } | null
  revocations: { total: number; reinstatements: number; awaitingAcknowledgement: Array<{ reinstatementId: string; reasonClass: string; subjectKind: string }> }
  availability: { status: CulturalAvailability | string; reason: string; restore: string; asOf: string | null }
  rotationProposal: null | { toKeyId: string; toFingerprint: string; fromKeyId: string; generation: number; proposedAt: string }
  recentFailures: Array<{ at: string; entry: string; code: string | null; outcome: string }>
}
export interface CulturalInboxEntry { name: string; kind: 'directory' | 'archive' | 'json' | 'other' }
export const getCulturalStatus = () => apiFetch<{ bridge: CulturalBridgeStatus }>('/api/v1/admin/cultural/status')
export const getCulturalInbox = () => apiFetch<{ entries: CulturalInboxEntry[] }>('/api/v1/admin/cultural/inbox')

/** Wave XI-B identity decisions and proposals (administrator only). Proposals are never confirmed automatically. */
export interface CulturalMappingView { workId: string; effectiveWorkId: string | null; mediaItemId: string; title: string | null; workTitle: string | null; state: 'active' | 'redirected' | 'withheld' | 'item_missing' | 'conflict' | string; decidedAt: string }
export interface CulturalCandidate { workId: string; title: string; year: number | null; family: string; signals: string[]; yearDelta: number | null; concerns: string[] }
export interface CulturalProposal { itemId: string; title: string; year: number | null; kind: string; status: 'candidate' | 'needs_review' | string; reason: string; candidates: CulturalCandidate[] }
export const getCulturalMappings = () => apiFetch<{ available: boolean; confirmed: CulturalMappingView[]; rejected: Array<{ workId: string; mediaItemId: string; title: string | null; decidedAt: string }> }>('/api/v1/admin/cultural/mappings')
export const getCulturalReview = (limit = 50) => apiFetch<{ available: boolean; proposals: CulturalProposal[]; scanned: number }>(`/api/v1/admin/cultural/review?limit=${limit}`)
