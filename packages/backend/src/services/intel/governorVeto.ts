import type { DrizzleDB } from '../../db/client'
import { readAdminSettings } from '../admin/settings'
import type { Decision, Signals } from './governor'
import { PressureSampler, SHADOW_POLICY, type PressureSignals } from './governorShadow'

/**
 * Pressure veto layer (Wave IX-F). It can only say NO.
 *
 *   - The baseline governor (governor.ts) is unchanged and still decides first. If the baseline denies, this layer is never
 *     consulted for permission: it cannot permit what the baseline prohibits, and every hard protection (playback, conversion,
 *     memory floor, indexing window, the profile's own load ceiling) stays exactly where it was.
 *   - When the baseline permits, a pressure signal may deny. A denial applies immediately.
 *   - After a denial the layer keeps denying until it has seen RELEASE_STREAK consecutive observations with no pressure signal.
 *   - Without the CPU measurements that tell "busy" from "waiting" (utilisation and CPU pressure), the layer does nothing and the
 *     baseline decides. Missing optional measurements (memory/I-O pressure, swap rates) are disclosed, not guessed.
 *   - CPU pressure "full" reads 0 on most kernels. It is never treated as evidence of spare capacity; it is not used at all.
 *   - It is OFF by default (admin setting governorVeto.enabled) and, when off, returns the baseline decision untouched.
 *
 * It never activates pressure-aware indexing: it adds no new way to start work.
 */
export const RELEASE_STREAK = 4

export type VetoReason = 'memory_pressure' | 'swap' | 'io_pressure' | 'cpu_pressure' | 'cpu_busy' | 'load_hard'

/** Pure: which pressure signals say "not now". The thresholds are the pre-registered ones from the shadow evaluation. */
export function pressureVetoes(s: PressureSignals): VetoReason[] {
  const P = SHADOW_POLICY
  const v: VetoReason[] = []
  if (s.memPsi && (s.memPsi.someAvg10 > P.maxMemPsiSome10 || s.memPsi.fullAvg10 > P.maxMemPsiFull10)) v.push('memory_pressure')
  if ((s.swapInPerSec ?? 0) > P.maxSwapInPerSec || (s.swapOutPerSec ?? 0) > P.maxSwapOutPerSec) v.push('swap')
  if (s.ioPsi && s.ioPsi.fullAvg10 > P.maxIoPsiFull10) v.push('io_pressure')
  if (s.cpuPsi && (s.cpuPsi.someAvg10 > P.maxCpuPsiSome10 || s.cpuPsi.someAvg60 > P.maxCpuPsiSome60)) v.push('cpu_pressure')
  if (s.cpuUtil !== undefined && s.cpuUtil > P.maxCpuUtil) v.push('cpu_busy')
  if (s.load1 > P.maxLoadPerCoreHard * s.cores) v.push('load_hard')
  return v
}

export const hasRequiredMetrics = (s: PressureSignals): boolean => s.cpuUtil !== undefined && s.cpuPsi !== undefined
export const missingOptional = (s: PressureSignals): string[] => {
  const m: string[] = []
  if (!s.memPsi) m.push('memory pressure')
  if (!s.ioPsi) m.push('disk pressure')
  if (s.swapInPerSec === undefined || s.swapOutPerSec === undefined) m.push('swap activity')
  return m
}

const PLAIN: Record<VetoReason, (s: PressureSignals) => string> = {
  cpu_busy: (s) => `The processor is busy (${Math.round((s.cpuUtil ?? 0) * 100)}% in use, limit ${Math.round(SHADOW_POLICY.maxCpuUtil * 100)}%).`,
  cpu_pressure: () => 'Tasks are waiting for processor time.',
  memory_pressure: () => 'The machine is short of memory and tasks are stalling for it.',
  swap: () => 'The machine is moving memory to and from disk heavily.',
  io_pressure: () => 'Disk activity is making other work wait.',
  load_hard: (s) => `The overall load (${s.load1.toFixed(1)}) is more than ${SHADOW_POLICY.maxLoadPerCoreHard} per processor core.`,
}

export interface VetoVerdict {
  /** Is the layer denying right now? */
  engaged: boolean
  vetoes: VetoReason[]
  /** `baseline_only`: the required CPU measurements are missing, so the layer did nothing. */
  metrics: 'complete' | 'baseline_only'
  missingOptional: string[]
  /** Consecutive calm observations since the last pressure signal (0 when not holding). */
  streak: number
  holding: boolean
  plain: string
  at: string
}
export interface VetoRecord { at: string; baseline: { allowed: boolean; reason: string }; applied: { allowed: boolean; reason: string }; verdict: VetoVerdict }

/** One observation = one reading of the machine. Readings closer than the minimum interval reuse the previous verdict. */
export class VetoLayer {
  private holding = false
  private streak = 0
  private last: { at: number; verdict: VetoVerdict } | null = null
  private readonly records: VetoRecord[] = []
  readonly counters = { observations: 0, vetoed: 0, released: 0, baselineOnly: 0 }
  constructor(private readonly sampler: PressureSampler = new PressureSampler(), private readonly capacity = 200) {}

  reset(): void { this.holding = false; this.streak = 0; this.last = null }
  get isHolding(): boolean { return this.holding }

  observe(sig: Signals): VetoVerdict {
    const s = this.sampler.sample(sig.activeConversions, sig.availMemMb)
    const at = s.now.getTime()
    if (this.last) {
      const gap = (at - this.last.at) / 1000
      if (gap < SHADOW_POLICY.minIntervalSec) return this.last.verdict
      // A long silence means the readings were not consecutive: calm readings before it do not count towards release.
      if (gap > SHADOW_POLICY.maxIntervalSec) this.streak = 0
    }
    this.counters.observations++
    let verdict: VetoVerdict
    if (!hasRequiredMetrics(s)) {
      this.streak = 0
      this.counters.baselineOnly++
      verdict = { engaged: false, vetoes: [], metrics: 'baseline_only', missingOptional: ['processor use', 'processor pressure', ...missingOptional(s)].filter((x) => (x === 'processor use' ? s.cpuUtil === undefined : x === 'processor pressure' ? !s.cpuPsi : true)), streak: 0, holding: this.holding, plain: 'Pressure measurements are not available yet, so the standard rules alone apply.', at: s.now.toISOString() }
    } else {
      const vetoes = pressureVetoes(s)
      let engaged: boolean
      if (vetoes.length) { this.holding = true; this.streak = 0; engaged = true }
      else if (this.holding) {
        this.streak++
        if (this.streak >= RELEASE_STREAK) { this.holding = false; this.streak = 0; engaged = false; this.counters.released++ } else engaged = true
      } else engaged = false
      const plain = vetoes.length ? vetoes.map((v) => PLAIN[v](s)).join(' ') + ' Background work waits.'
        : engaged ? `Pressure has eased. Waiting for ${RELEASE_STREAK} calm readings in a row (${this.streak} of ${RELEASE_STREAK}).` : 'No pressure signal.'
      verdict = { engaged, vetoes, metrics: 'complete', missingOptional: missingOptional(s), streak: this.streak, holding: this.holding, plain, at: s.now.toISOString() }
    }
    this.last = { at, verdict }
    return verdict
  }

  /** Apply a verdict to a baseline decision: it can only turn an allow into a deny. */
  apply(baseline: Decision, verdict: VetoVerdict): Decision {
    const out: Decision = baseline.allowed && verdict.engaged ? { ...baseline, allowed: false, reason: 'pressure', retryInMs: 30_000 } : baseline
    if (verdict.at !== this.records[this.records.length - 1]?.verdict.at) {
      if (baseline.allowed && verdict.engaged) this.counters.vetoed++
      this.records.push({ at: verdict.at, baseline: { allowed: baseline.allowed, reason: baseline.reason }, applied: { allowed: out.allowed, reason: out.reason }, verdict })
      if (this.records.length > this.capacity) this.records.shift()
    }
    return out
  }

  recent(n = 20): VetoRecord[] { return this.records.slice(-Math.max(0, Math.min(n, this.capacity))) }
}

const layers = new WeakMap<DrizzleDB, VetoLayer>()
export function getVetoLayer(db: DrizzleDB): VetoLayer { let l = layers.get(db); if (!l) { l = new VetoLayer(); layers.set(db, l) } return l }
/** Tests only: a layer with a controlled sampler. */
export function setVetoLayerForTests(db: DrizzleDB, l: VetoLayer | null): void { if (process.env.NODE_ENV !== 'test') throw new Error('test only'); if (l) layers.set(db, l); else layers.delete(db) }

export function vetoEnabled(db: DrizzleDB): boolean {
  try { return readAdminSettings(db).governorVeto.enabled === true } catch { return false }
}

/**
 * The single entry point used by background work. Disabled (the default) = the baseline decision, unchanged and untouched.
 * It never throws and never permits: any failure inside returns the baseline.
 */
export function applyGovernorVeto(db: DrizzleDB, baseline: Decision, sig: Signals): Decision {
  if (!vetoEnabled(db)) { const l = layers.get(db); if (l?.isHolding) l.reset(); return baseline }
  try {
    const layer = getVetoLayer(db)
    return layer.apply(baseline, layer.observe(sig))
  } catch { return baseline }
}

export interface VetoStatus {
  enabled: boolean
  holding: boolean
  releaseNeeded: number
  releaseStreak: number
  metrics: 'complete' | 'baseline_only' | 'not_observed'
  missingOptional: string[]
  last: VetoRecord | null
  recent: VetoRecord[]
  counters: { observations: number; vetoed: number; released: number; baselineOnly: number }
  notes: string[]
}
export function vetoStatus(db: DrizzleDB, n = 20): VetoStatus {
  const enabled = vetoEnabled(db)
  const l = layers.get(db)
  const recent = l?.recent(n) ?? []
  const last = recent[recent.length - 1] ?? null
  return {
    enabled, holding: !!l && enabled && l.isHolding, releaseNeeded: RELEASE_STREAK, releaseStreak: last?.verdict.streak ?? 0,
    metrics: last ? last.verdict.metrics : 'not_observed', missingOptional: last?.verdict.missingOptional ?? [], last, recent,
    counters: l ? { ...l.counters } : { observations: 0, vetoed: 0, released: 0, baselineOnly: 0 },
    notes: [
      'This guard can only delay background work. It never starts work and never overrides playback, conversion, memory, window or load protections.',
      enabled ? 'It is switched on.' : 'It is switched off. Nothing here is affecting background work.',
      'A processor "full pressure" reading of zero is not treated as spare capacity.',
    ],
  }
}
