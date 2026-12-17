import { isJobClassId } from './jobClasses'
import { probeJobClass, type ProbeDef } from './probeKit'
import type { Rule } from './types'
import { enrichmentProbe, intelligenceProbe, jobsProbe, scansProbe } from './probesCore'
import { CORE_RULES } from './rulesCore'
import { storageProbe, volumesProbe } from './probesStorage'
import { STORAGE_RULES } from './rulesStorage'
import { catalogueProbe, integrityProbe } from './probesLibrary'
import { LIBRARY_RULES } from './rulesLibrary'
import { backupsProbe } from './probesBackup'
import { peersProbe, playbackProbe } from './probesPeers'
import { PEER_RULES } from './rulesPeers'
import { schedulesProbe } from './probesSchedules'
import { SCHEDULE_RULES } from './rulesSchedules'
import { BACKUP_RULES } from './rulesBackup'
import { DATA_CLASSES, validateDataClasses } from './dataClasses'
import { RETENTION_POLICIES, retentionPolicyIds } from './retentionPolicies'
import { listActions, sealActionRegistry } from './actions'

/**
 * Probe and rule registries. Registration is extensible IN CODE: a feature module calls `registerProbe` / `registerRule`
 * while the process starts, and each registration is validated on the spot. Once the server has started the registries
 * are sealed: nothing registers at run time, and no rule or probe can arrive from data, a request or a peer.
 * Rules are code: versioned, unit-tested, and the same facts always give the same findings.
 */
export const PROBES: ProbeDef[] = []
export const RULES: Rule[] = []
let sealed = false

const PROBE_ID = /^[a-z][a-z0-9_]*$/
const RULE_ID = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/

export function registerProbe(def: ProbeDef): void {
  if (sealed) throw new Error(`registry is sealed: cannot register probe ${def.id}`)
  if (!PROBE_ID.test(def.id)) throw new Error(`bad probe id ${def.id}`)
  if (PROBES.some((p) => p.id === def.id)) throw new Error(`duplicate probe ${def.id}`)
  if (typeof def.run !== 'function' || typeof def.heavy !== 'boolean') throw new Error(`probe ${def.id} is malformed`)
  PROBES.push(def)
}

export function registerRule(rule: Rule): void {
  if (sealed) throw new Error(`registry is sealed: cannot register rule ${rule.id}`)
  if (!RULE_ID.test(rule.id)) throw new Error(`bad rule id ${rule.id}`)
  if (RULES.some((r) => r.id === rule.id)) throw new Error(`duplicate rule ${rule.id}`)
  if (!Number.isInteger(rule.version) || rule.version < 1) throw new Error(`bad version ${rule.id}`)
  if (typeof rule.evaluate !== 'function' || !Array.isArray(rule.probes)) throw new Error(`rule ${rule.id} is malformed`)
  RULES.push(rule)
}

/** Cross-checks that cannot be made one registration at a time (a rule may be registered before its probe). */
export function validateRegistry(probes: ProbeDef[] = PROBES, rules: Rule[] = RULES): string[] {
  const problems: string[] = []
  const pids = new Set<string>()
  for (const p of probes) { if (pids.has(p.id)) problems.push(`duplicate probe ${p.id}`); pids.add(p.id); if (!isJobClassId(probeJobClass(p))) problems.push(`probe ${p.id} has no job class`) }
  const rids = new Set<string>()
  for (const r of rules) {
    if (rids.has(r.id)) problems.push(`duplicate rule ${r.id}`)
    rids.add(r.id)
    if (!RULE_ID.test(r.id)) problems.push(`bad rule id ${r.id}`)
    if (!Number.isInteger(r.version) || r.version < 1) problems.push(`bad version ${r.id}`)
    for (const p of r.probes) if (!pids.has(p)) problems.push(`rule ${r.id} needs unknown probe ${p}`)
  }
  return problems
}

/** Everything a start-up check can say about the administration layer's registries: probes, rules, actions, data classes, retention. */
export function validateAdministration(): string[] {
  const problems = validateRegistry()
  problems.push(...validateDataClasses(DATA_CLASSES, retentionPolicyIds()))
  const classIds = new Set(DATA_CLASSES.map((c) => c.id))
  for (const p of RETENTION_POLICIES) if (!classIds.has(p.dataClass)) problems.push(`retention policy ${p.id} names unknown data class ${p.dataClass}`)
  for (const a of listActions()) {
    if (a.class === 'destructive' && a.schedulable) problems.push(`destructive action ${a.id} is schedulable`)
  }
  return problems
}

/** Closes probe, rule and action registration. Idempotent. Throws, and stays open, if the registries are inconsistent. */
export function sealAdministration(): void {
  if (sealed) { sealActionRegistry(); return }
  const problems = validateAdministration()
  if (problems.length > 0) throw new Error(`administration registry is inconsistent: ${problems.join('; ')}`)
  sealed = true
  sealActionRegistry()
}
export const administrationSealed = (): boolean => sealed
/** Test hook only. It refuses to work outside the test environment. */
export function unsealAdministrationForTest(): void { if (process.env.NODE_ENV !== 'test') throw new Error('test only'); sealed = false }

// Built-in registrations, in dependency order.
for (const p of [jobsProbe, scansProbe, enrichmentProbe, intelligenceProbe, storageProbe, volumesProbe, integrityProbe, catalogueProbe, backupsProbe, peersProbe, playbackProbe, schedulesProbe]) registerProbe(p)
for (const r of [...CORE_RULES, ...STORAGE_RULES, ...LIBRARY_RULES, ...BACKUP_RULES, ...PEER_RULES, ...SCHEDULE_RULES]) registerRule(r)

// The built-in action types are registered once, here, from fixed code.
import { registerMaintenanceActions } from './actionsMaint'
registerMaintenanceActions()
import { registerLibraryActions } from './actionsLibrary'
registerLibraryActions()
import { registerBackupActions } from './actionsBackup'
registerBackupActions()
import { registerScheduleActions } from './schedules'
registerScheduleActions()
import { registerCulturalActions } from './actionsCultural'
registerCulturalActions()
