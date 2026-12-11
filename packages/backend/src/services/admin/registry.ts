import type { ProbeDef } from './probeKit'
import type { Rule } from './types'
import { enrichmentProbe, intelligenceProbe, jobsProbe, scansProbe } from './probesCore'
import { CORE_RULES } from './rulesCore'
import { storageProbe, volumesProbe } from './probesStorage'
import { STORAGE_RULES } from './rulesStorage'

/** The fixed probe and rule registries. Rules are code: versioned, unit-tested, and the same facts always give the same findings. */
export const PROBES: ProbeDef[] = [jobsProbe, scansProbe, enrichmentProbe, intelligenceProbe, storageProbe, volumesProbe]
export const RULES: Rule[] = [...CORE_RULES, ...STORAGE_RULES]

export function validateRegistry(probes: ProbeDef[] = PROBES, rules: Rule[] = RULES): string[] {
  const problems: string[] = []
  const pids = new Set<string>()
  for (const p of probes) { if (pids.has(p.id)) problems.push(`duplicate probe ${p.id}`); pids.add(p.id) }
  const rids = new Set<string>()
  for (const r of rules) {
    if (rids.has(r.id)) problems.push(`duplicate rule ${r.id}`)
    rids.add(r.id)
    if (!/^[a-z_]+\.[a-z0-9_]+$/.test(r.id)) problems.push(`bad rule id ${r.id}`)
    if (!Number.isInteger(r.version) || r.version < 1) problems.push(`bad version ${r.id}`)
    for (const p of r.probes) if (!pids.has(p)) problems.push(`rule ${r.id} needs unknown probe ${p}`)
  }
  return problems
}

// The closed action registry is populated once, here, from fixed code. Nothing registers actions at run time.
import { registerMaintenanceActions } from './actionsMaint'
registerMaintenanceActions()
