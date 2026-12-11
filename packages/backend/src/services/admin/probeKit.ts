import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { AdminContext, Facts, ProbeResult, ProbeStatus } from './types'

/** Hard bounds every probe works inside. A probe that reaches one reports `partial` and says so; it never runs on. */
export const PROBE_BOUNDS = { maxRows: 5000, maxSamples: 5, maxWalkEntries: 4000, maxWalkDepth: 6, maxFileChecks: 400, deadlineMs: 400, statDeadlineMs: 1500, maxDuplicateGroups: 30, maxExamples: 5, maxFactsChars: 8192 } as const

export interface ProbeDef {
  id: string
  /** Heavy probes touch the file system or scan large tables. They yield (answer `unavailable: deferred_busy`) while playback or conversion is active. */
  heavy: boolean
  run(ctx: AdminContext): ProbeResult | Promise<ProbeResult>
}

export const result = (ctx: AdminContext, probe: string, status: ProbeStatus, facts: Facts = {}, extra: Partial<ProbeResult> = {}): ProbeResult =>
  ({ probe, status, observedAt: ctx.now().toISOString(), facts, ...extra })

export const deferred = (ctx: AdminContext, probe: string): ProbeResult => result(ctx, probe, 'unavailable', {}, { errorCode: 'deferred_busy' })

export function failed(ctx: AdminContext, probe: string, e: unknown): ProbeResult {
  // Never carry raw error text (it can contain paths): only a fixed code.
  const code = e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string' && /^[A-Z0-9_]{2,20}$/.test((e as { code: string }).code) ? (e as { code: string }).code : 'probe_error'
  return result(ctx, probe, 'failed', {}, { errorCode: code })
}

export function getState<T>(db: DrizzleDB, key: string): T | null {
  const r = db.get<{ value_json: string }>(sql`SELECT value_json FROM admin_state WHERE key = ${key}`)
  if (!r) return null
  try { return JSON.parse(r.value_json) as T } catch { return null }
}

export function setState(db: DrizzleDB, key: string, value: unknown, now: Date): void {
  db.run(sql`INSERT INTO admin_state (key, value_json, updated_at) VALUES (${key}, ${JSON.stringify(value)}, ${now.toISOString()})
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
}

export const ageMs = (iso: string | null | undefined, now: Date): number | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : Math.max(0, now.getTime() - t)
}

import type { JobClassId } from './jobClasses'
/** A probe's named job class follows from whether it is heavy. */
export const probeJobClass = (p: Pick<ProbeDef, 'heavy'>): JobClassId => (p.heavy ? 'probe.heavy' : 'probe.light')
