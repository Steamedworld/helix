/**
 * Named job classes. Every probe and every action belongs to exactly one class. A class says how the work behaves around
 * playback and conversion, how many may run at once, and whether the optional pressure governor may veto it. The classes
 * are fixed code: the governor and the scheduler address work by class name, never by an ad-hoc flag.
 *
 * `vetoable` only ever means "the veto layer may DENY a start that the baseline already permits". It never grants.
 */
export type JobClassId =
  | 'probe.light' | 'probe.heavy'
  | 'maintenance.database' | 'maintenance.cache' | 'maintenance.audit'
  | 'library.scan' | 'enrichment.retry' | 'search.index' | 'intelligence.index'
  | 'backup.destination' | 'backup.create' | 'backup.verify' | 'restore.rehearsal'
  | 'admin.config' | 'admin.digest'

export interface JobClass {
  id: JobClassId
  title: string
  /** Defers (or refuses to start) while playback or conversion is active. */
  yieldsToPlayback: boolean
  /** May the pressure-aware governor veto a start of this class when it is enabled? */
  vetoable: boolean
  /** Maximum concurrent runs of this class. */
  concurrency: number
  /** Hard wall-clock ceiling for one run, seconds. */
  maxRuntimeSec: number
}

export const JOB_CLASSES: readonly JobClass[] = [
  { id: 'probe.light', title: 'Light health probe', yieldsToPlayback: false, vetoable: false, concurrency: 1, maxRuntimeSec: 5 },
  { id: 'probe.heavy', title: 'Heavy health probe', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 30 },
  { id: 'maintenance.database', title: 'Database maintenance', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 300 },
  { id: 'maintenance.cache', title: 'Cache maintenance', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 600 },
  { id: 'maintenance.audit', title: 'Audit maintenance', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 300 },
  { id: 'library.scan', title: 'Library scan', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 3600 },
  { id: 'enrichment.retry', title: 'Enrichment retry', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 600 },
  { id: 'search.index', title: 'Search index rebuild', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 1800 },
  // The one class the existing governor already governs. Its baseline policy is unchanged.
  { id: 'intelligence.index', title: 'Intelligence indexing', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 3600 },
  { id: 'backup.destination', title: 'Backup destination check or registration', yieldsToPlayback: false, vetoable: false, concurrency: 1, maxRuntimeSec: 60 },
  { id: 'admin.config', title: 'Administration settings change', yieldsToPlayback: false, vetoable: false, concurrency: 1, maxRuntimeSec: 30 },
  { id: 'admin.digest', title: 'Weekly digest and retention housekeeping', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 120 },
  { id: 'backup.create', title: 'Backup creation', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 7200 },
  { id: 'backup.verify', title: 'Backup verification', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 3600 },
  { id: 'restore.rehearsal', title: 'Isolated restore rehearsal', yieldsToPlayback: true, vetoable: true, concurrency: 1, maxRuntimeSec: 7200 },
] as const

const byId = new Map<string, JobClass>(JOB_CLASSES.map((c) => [c.id, c]))
export const getJobClass = (id: string): JobClass | undefined => byId.get(id)
export const isJobClassId = (id: unknown): id is JobClassId => typeof id === 'string' && byId.has(id)
