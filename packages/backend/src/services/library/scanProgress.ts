/**
 * In-process scan progress and cancellation, keyed by library id.
 * A library has at most one running scan; a second request is refused.
 */

export type ScanPhase = 'walking' | 'indexing' | 'analysing' | 'finalising'

export interface ScanProgress {
  libraryId: string
  phase: ScanPhase
  startedAt: string
  totalFiles: number
  processedFiles: number
  added: number
  updated: number
  skipped: number
  missing: number
  cancelRequested: boolean
}

export interface ScanSummary {
  libraryId: string
  outcome: 'completed' | 'cancelled' | 'failed'
  startedAt: string
  finishedAt: string
  added: number
  updated: number
  skipped: number
  missing: number
  error?: string
}

const running = new Map<string, ScanProgress>()
const lastResult = new Map<string, ScanSummary>()

export class ScanAlreadyRunningError extends Error {
  constructor() { super('A scan is already running for this library') }
}

export class ScanCancelledError extends Error {
  constructor() { super('Scan cancelled') }
}

export function beginScan(libraryId: string): ScanProgress {
  if (running.has(libraryId)) throw new ScanAlreadyRunningError()
  const p: ScanProgress = {
    libraryId, phase: 'walking', startedAt: new Date().toISOString(),
    totalFiles: 0, processedFiles: 0, added: 0, updated: 0, skipped: 0, missing: 0, cancelRequested: false,
  }
  running.set(libraryId, p)
  return p
}

export function endScan(p: ScanProgress, outcome: ScanSummary['outcome'], error?: string): ScanSummary {
  running.delete(p.libraryId)
  const s: ScanSummary = {
    libraryId: p.libraryId, outcome, startedAt: p.startedAt, finishedAt: new Date().toISOString(),
    added: p.added, updated: p.updated, skipped: p.skipped, missing: p.missing,
    ...(error ? { error } : {}),
  }
  lastResult.set(p.libraryId, s)
  return s
}

export function getScanProgress(libraryId: string): ScanProgress | null {
  return running.get(libraryId) ?? null
}

export function getLastScan(libraryId: string): ScanSummary | null {
  return lastResult.get(libraryId) ?? null
}

/** Ask a running scan to stop at the next file boundary. */
export function requestScanCancel(libraryId: string): boolean {
  const p = running.get(libraryId)
  if (!p) return false
  p.cancelRequested = true
  return true
}

export function throwIfCancelled(p: ScanProgress | null | undefined): void {
  if (p?.cancelRequested) throw new ScanCancelledError()
}

/** Test hook. */
export function resetScanState(): void {
  running.clear()
  lastResult.clear()
}
