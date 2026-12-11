import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { AdminSettings } from './types'

/** Administrator-visible thresholds with safe defaults. Rules read these; they never read the environment. */
export const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  thresholds: {
    jobOverdueFactor: 3,
    scanStalledMinutes: 120,
    enrichmentBacklogWarn: 500,
    enrichmentBacklogAction: 5000,
    enrichmentOldestPendingHours: 24,
    intelStaleFractionWarn: 0.25,
    storageFreeWarnPct: 15,
    storageFreeActionPct: 7,
    walWarnMb: 256,
    cacheWarnPct: 85,
    projectionMinSamples: 6,
    projectionMinSpanDays: 3,
    projectionMinR2: 0.8,
    projectionWarnDays: 30,
    projectionActionDays: 7,
    backupWarnDays: 7,
    backupActionDays: 30,
    longUnmatchedDays: 14,
    holdForRemovalDays: 30,
    rehearsalWarnDays: 90,
    metadataGapWarnPct: 10,
    missingFilesWarn: 1,
    peerStaleHours: 48,
    outboxBacklogWarn: 50,
  },
  retention: { resolvedFindingsDays: 180, actionLedgerDays: 365, diagnosticSamplesDays: 30, trendDays: 180 },
  probes: { enabled: true, intervalMinutes: 30 },
  governorVeto: { enabled: false },
  maintenance: { window: null },
  digest: { enabled: true },
}

export class AdminSettingsError extends Error {}

type Range = [min: number, max: number]
const THRESHOLD_RANGES: Record<keyof AdminSettings['thresholds'], Range> = {
  jobOverdueFactor: [1.5, 20], scanStalledMinutes: [5, 1440], enrichmentBacklogWarn: [1, 1_000_000], enrichmentBacklogAction: [1, 10_000_000],
  enrichmentOldestPendingHours: [1, 720], intelStaleFractionWarn: [0.01, 1], storageFreeWarnPct: [1, 90], storageFreeActionPct: [1, 80],
  walWarnMb: [1, 102_400], cacheWarnPct: [10, 100], projectionMinSamples: [4, 500], projectionMinSpanDays: [1, 90], projectionMinR2: [0.5, 1],
  projectionWarnDays: [1, 365], projectionActionDays: [1, 365], backupWarnDays: [1, 365], backupActionDays: [1, 3650], longUnmatchedDays: [1, 3650], holdForRemovalDays: [1, 3650], rehearsalWarnDays: [7, 3650],
  metadataGapWarnPct: [1, 100], missingFilesWarn: [1, 1_000_000], peerStaleHours: [1, 8760], outboxBacklogWarn: [1, 1_000_000],
}
const RETENTION_RANGES: Record<keyof AdminSettings['retention'], Range> = {
  resolvedFindingsDays: [7, 3650], actionLedgerDays: [30, 3650], diagnosticSamplesDays: [1, 365], trendDays: [7, 3650],
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function numbers<T extends Record<string, number>>(name: string, base: T, raw: unknown, ranges: Record<keyof T, Range>): T {
  if (raw === undefined) return { ...base }
  if (!isObj(raw)) throw new AdminSettingsError(`${name} must be an object`)
  const out = { ...base }
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in ranges)) throw new AdminSettingsError(`Unknown ${name} setting: ${k}`)
    const [lo, hi] = ranges[k as keyof T]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new AdminSettingsError(`${name}.${k} must be a number between ${lo} and ${hi}`)
    ;(out as Record<string, number>)[k] = v
  }
  return out
}

export function validateWindow(raw: unknown): AdminSettings['maintenance']['window'] {
  if (raw === null || raw === undefined) return null
  if (!isObj(raw)) throw new AdminSettingsError('maintenance window must be an object')
  const ok = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
  for (const k of Object.keys(raw)) if (!['startMin', 'endMin', 'utcOffsetMin'].includes(k)) throw new AdminSettingsError(`Unknown window field: ${k}`)
  if (!ok(raw.startMin, 0, 1439) || !ok(raw.endMin, 0, 1439) || !ok(raw.utcOffsetMin, -840, 840) || raw.startMin === raw.endMin) throw new AdminSettingsError('Invalid maintenance window')
  return { startMin: raw.startMin as number, endMin: raw.endMin as number, utcOffsetMin: raw.utcOffsetMin as number }
}

/** Validates a full or partial settings object against `base` (partial updates merge section by section). */
export function validateAdminSettings(raw: unknown, base: AdminSettings = DEFAULT_ADMIN_SETTINGS): AdminSettings {
  if (!isObj(raw)) throw new AdminSettingsError('Settings must be an object')
  for (const k of Object.keys(raw)) if (!['thresholds', 'retention', 'probes', 'governorVeto', 'maintenance', 'digest'].includes(k)) throw new AdminSettingsError(`Unknown setting: ${k}`)
  const thresholds = numbers('thresholds', base.thresholds, raw.thresholds, THRESHOLD_RANGES)
  const retention = numbers('retention', base.retention, raw.retention, RETENTION_RANGES)
  if (thresholds.storageFreeActionPct >= thresholds.storageFreeWarnPct) throw new AdminSettingsError('storageFreeActionPct must be lower than storageFreeWarnPct')
  if (thresholds.projectionActionDays >= thresholds.projectionWarnDays) throw new AdminSettingsError('projectionActionDays must be lower than projectionWarnDays')
  if (thresholds.enrichmentBacklogAction <= thresholds.enrichmentBacklogWarn) throw new AdminSettingsError('enrichmentBacklogAction must be higher than enrichmentBacklogWarn')
  if (thresholds.backupActionDays <= thresholds.backupWarnDays) throw new AdminSettingsError('backupActionDays must be higher than backupWarnDays')
  let probes = base.probes
  if (raw.probes !== undefined) {
    if (!isObj(raw.probes)) throw new AdminSettingsError('probes must be an object')
    for (const k of Object.keys(raw.probes)) if (!['enabled', 'intervalMinutes'].includes(k)) throw new AdminSettingsError(`Unknown probes setting: ${k}`)
    const p = raw.probes
    const enabled = p.enabled === undefined ? base.probes.enabled : p.enabled
    const intervalMinutes = p.intervalMinutes === undefined ? base.probes.intervalMinutes : p.intervalMinutes
    if (typeof enabled !== 'boolean') throw new AdminSettingsError('probes.enabled must be true or false')
    if (typeof intervalMinutes !== 'number' || !Number.isInteger(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 1440) throw new AdminSettingsError('probes.intervalMinutes must be a whole number between 5 and 1440')
    probes = { enabled, intervalMinutes }
  }
  let governorVeto = base.governorVeto
  if (raw.governorVeto !== undefined) {
    if (!isObj(raw.governorVeto)) throw new AdminSettingsError('governorVeto must be an object')
    for (const k of Object.keys(raw.governorVeto)) if (k !== 'enabled') throw new AdminSettingsError(`Unknown governorVeto setting: ${k}`)
    if (raw.governorVeto.enabled !== undefined && typeof raw.governorVeto.enabled !== 'boolean') throw new AdminSettingsError('governorVeto.enabled must be true or false')
    governorVeto = { enabled: (raw.governorVeto.enabled as boolean | undefined) ?? base.governorVeto.enabled }
  }
  let maintenance = base.maintenance
  if (raw.maintenance !== undefined) {
    if (!isObj(raw.maintenance)) throw new AdminSettingsError('maintenance must be an object')
    for (const k of Object.keys(raw.maintenance)) if (k !== 'window') throw new AdminSettingsError(`Unknown maintenance setting: ${k}`)
    maintenance = { window: 'window' in raw.maintenance ? validateWindow(raw.maintenance.window) : base.maintenance.window }
  }
  let digest = base.digest
  if (raw.digest !== undefined) {
    if (!isObj(raw.digest)) throw new AdminSettingsError('digest must be an object')
    for (const k of Object.keys(raw.digest)) if (k !== 'enabled') throw new AdminSettingsError(`Unknown digest setting: ${k}`)
    if (raw.digest.enabled !== undefined && typeof raw.digest.enabled !== 'boolean') throw new AdminSettingsError('digest.enabled must be true or false')
    digest = { enabled: (raw.digest.enabled as boolean | undefined) ?? base.digest.enabled }
  }
  return { thresholds, retention, probes, governorVeto, maintenance, digest }
}

export function readAdminSettings(db: DrizzleDB): AdminSettings {
  try {
    const row = db.get<{ value_json: string }>(sql`SELECT value_json FROM admin_settings WHERE key = 'settings'`)
    if (!row) return structuredClone(DEFAULT_ADMIN_SETTINGS)
    return validateAdminSettings(JSON.parse(row.value_json))
  } catch {
    // An unreadable or invalid stored value falls back to the safe defaults (governorVeto stays OFF).
    return structuredClone(DEFAULT_ADMIN_SETTINGS)
  }
}

export function writeAdminSettings(db: DrizzleDB, update: unknown, now: Date = new Date()): AdminSettings {
  const next = validateAdminSettings(update, readAdminSettings(db))
  db.run(sql`INSERT INTO admin_settings (key, value_json, updated_at) VALUES ('settings', ${JSON.stringify(next)}, ${now.toISOString()})
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
  return next
}
