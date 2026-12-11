import type { DrizzleDB } from '../../db/client'

/**
 * Wave IX administration core types. Everything here is deterministic data: a probe observes, a rule concludes, the
 * ledger remembers. Nothing in this module may call a model, the network or an external service.
 */
export type Severity = 'info' | 'attention' | 'action'
export type FindingStatus = 'open' | 'acknowledged' | 'snoozed' | 'resolved'
export const SEVERITY_RANK: Record<Severity, number> = { info: 0, attention: 1, action: 2 }

/** `ok` is the only status that can support a conclusion that something is healthy or resolved. */
export type ProbeStatus = 'ok' | 'partial' | 'unavailable' | 'failed'

export type FactValue = string | number | boolean | null
export type Facts = Record<string, FactValue | FactValue[] | Array<Record<string, FactValue>> | Record<string, FactValue>>

export interface ProbeResult {
  probe: string
  status: ProbeStatus
  observedAt: string
  facts: Facts
  /** Safe enum-like code, never raw error text. */
  errorCode?: string
  /** True when a row, time or size bound cut the observation short. */
  truncated?: boolean
}

export interface Remedy {
  label: string
  guidance: string
  /** A registered maintenance action that can be previewed for this finding. Absent = guidance only. */
  actionId?: string
  target?: Record<string, FactValue>
}

export interface FindingDraft {
  ruleId: string
  ruleVersion: number
  subjectKind: string
  subjectId: string
  subjectLabel: string
  severity: Severity
  title: string
  explanation: string
  facts: Facts
  observedAt: string
  remedies: Remedy[]
  uncertainty: string[]
}

export interface RuleInput {
  probes: Record<string, ProbeResult>
  settings: AdminSettings
  now: Date
}

export interface Rule {
  id: string
  version: number
  title: string
  area: AdminArea
  /** Probes this rule needs. A finding may be auto-resolved only when ALL of them answered `ok`. */
  probes: string[]
  evaluate(input: RuleInput): FindingDraft[]
  /**
   * Subjects this rule could not observe this time (for example a library whose storage is unavailable). A finding about
   * an unobserved subject is never auto-resolved by this evaluation: not looking proves nothing.
   */
  unobserved?(input: RuleInput): Array<{ subjectKind: string; subjectId: string }>
}

export type AdminArea = 'jobs' | 'libraries' | 'storage' | 'playback' | 'homes' | 'protection' | 'maintenance' | 'intelligence'

export interface MaintenanceWindow { startMin: number; endMin: number; utcOffsetMin: number }

export interface AdminSettings {
  thresholds: {
    jobOverdueFactor: number
    scanStalledMinutes: number
    enrichmentBacklogWarn: number
    enrichmentBacklogAction: number
    enrichmentOldestPendingHours: number
    intelStaleFractionWarn: number
    storageFreeWarnPct: number
    storageFreeActionPct: number
    walWarnMb: number
    cacheWarnPct: number
    projectionMinSamples: number
    projectionMinSpanDays: number
    projectionMinR2: number
    projectionWarnDays: number
    projectionActionDays: number
    backupWarnDays: number
    backupActionDays: number
    longUnmatchedDays: number
    holdForRemovalDays: number
    rehearsalWarnDays: number
    metadataGapWarnPct: number
    missingFilesWarn: number
    peerStaleHours: number
    outboxBacklogWarn: number
  }
  retention: { resolvedFindingsDays: number; actionLedgerDays: number; diagnosticSamplesDays: number; trendDays: number }
  probes: { enabled: boolean; intervalMinutes: number }
  /** Veto-only pressure layer in front of the existing indexing governor. OFF by default. */
  governorVeto: { enabled: boolean }
  maintenance: { window: MaintenanceWindow | null }
  digest: { enabled: boolean }
}

export interface AdminContext {
  db: DrizzleDB
  dataDir: string
  localNodeId: string
  /** Injected clock: rules and ledgers never read the system clock themselves. */
  now: () => Date
  /** Test seams. Production uses the real file system. */
  statfs?: (path: string) => { total: number; free: number; avail: number } | null
  /** Test seam for file metadata checks. Production uses `stat`. */
  statFile?: (path: string) => { isFile: boolean; size: number } | { errorCode: string }
  /** True while playback or conversion is active, so heavy probes yield. Default: derived from live sessions. */
  busy?: () => boolean
  /** Seconds since the Home started. Test seam; default process.uptime(). */
  uptimeSec?: () => number
}

export const iso = (d: Date): string => d.toISOString()
