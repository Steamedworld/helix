import os from 'os'
import { readFileSync } from 'fs'
import { decide, HARDWARE_PROFILES, inWindow, type Decision, type GovernorSettings, type Signals } from './governor'

/**
 * Pressure-aware governor — SHADOW MODE ONLY (Wave VIII final refinement).
 *
 * The conservative governor in governor.ts stays the protected baseline and the only policy that controls indexing.
 * This module computes what a multi-signal policy WOULD decide, next to what the baseline DID decide, and records the
 * difference. It never starts work, never changes a decision, never writes outside its own bounded in-memory record, and
 * reads only world-readable files under /proc. Nothing here is used to gate indexing.
 *
 * Why multi-signal: on the owner's workstation load average stays at 7–12 on 4 cores because of unrelated work, so the
 * baseline (load1 ≤ 0.5 × cores) almost never indexes. Load average counts runnable AND uninterruptible tasks, so it can
 * be high while the CPU is idle (I/O waits) — or genuinely saturated. Telling those apart needs CPU utilisation and CPU
 * pressure (PSI), and memory/swap/I-O pressure must still veto. CPU PSI `full` is 0 on most kernels for the CPU resource
 * (it is only meaningful for cgroups), so `full = 0` is NEVER read as spare capacity: the policy uses `some` and
 * utilisation, and requires all of them.
 */

export interface Psi { someAvg10: number; someAvg60: number; fullAvg10: number; fullAvg60: number }
export interface PressureSignals {
  now: Date
  cores: number
  load1: number
  load5: number
  load15: number
  /** Busy fraction of all CPUs since the previous sample (0..1). undefined = unknown. */
  cpuUtil?: number
  cpuPsi?: Psi
  memPsi?: Psi
  ioPsi?: Psi
  availMemMb?: number
  /** Pages swapped in / out per second since the previous sample. */
  swapInPerSec?: number
  swapOutPerSec?: number
  activeConversions: number
  /** Seconds since the previous sample (bounded observation interval). */
  intervalSec?: number
}

/** Pre-registered thresholds (docs/wave-viii/GOVERNOR_SHADOW.md). Changing them is a policy change and needs review. */
export const SHADOW_POLICY = {
  maxCpuUtil: 0.6,
  maxCpuPsiSome10: 10,
  maxCpuPsiSome60: 15,
  maxMemPsiSome10: 5,
  maxMemPsiFull10: 1,
  maxIoPsiFull10: 10,
  maxSwapInPerSec: 256,
  maxSwapOutPerSec: 256,
  /** Absolute load ceiling even when the CPU looks idle: 2 × cores. */
  maxLoadPerCoreHard: 2.0,
  /** Consecutive permissive observations needed before the proposal flips to allowed (deny is immediate). */
  allowStreak: 3,
  /** Observation interval bounds: samples closer than min are ignored, gaps longer than max reset the streak. */
  minIntervalSec: 5,
  maxIntervalSec: 120,
} as const

export type ShadowReason = 'ok' | 'playback' | 'memory' | 'outside_window' | 'memory_pressure' | 'swap' | 'io_pressure' | 'cpu_pressure' | 'cpu_busy' | 'load_hard' | 'metrics_unavailable' | 'hysteresis'
export interface ShadowDecision { allowed: boolean; reason: ShadowReason; vetoes: ShadowReason[] }

/** The proposed policy. Pure: same signals and streak give the same answer. */
export function propose(g: GovernorSettings, s: PressureSignals, streak: number): { decision: ShadowDecision; streak: number } {
  const p = HARDWARE_PROFILES[g.profile]
  const P = SHADOW_POLICY
  // 1. Hard safety: identical to the baseline and never relaxed — playback/conversions, memory floor, indexing window.
  if (g.pauseWhenBusy && s.activeConversions > 0) return { decision: { allowed: false, reason: 'playback', vetoes: ['playback'] }, streak: 0 }
  if (s.availMemMb !== undefined && s.availMemMb < p.minAvailMemMb) return { decision: { allowed: false, reason: 'memory', vetoes: ['memory'] }, streak: 0 }
  if (g.indexingWindow && !inWindow(g.indexingWindow, s.now)) return { decision: { allowed: false, reason: 'outside_window', vetoes: ['outside_window'] }, streak: 0 }
  if (!g.pauseWhenBusy) return { decision: { allowed: true, reason: 'ok', vetoes: [] }, streak: streak + 1 }
  // 2. Without the signals that tell "busy" from "waiting", fall back to the conservative baseline.
  if (s.cpuUtil === undefined || s.cpuPsi === undefined) {
    const base = decide(g, { now: s.now, load1: s.load1, cores: s.cores, activeConversions: s.activeConversions, availMemMb: s.availMemMb })
    return { decision: { allowed: base.allowed, reason: base.allowed ? 'ok' : 'metrics_unavailable', vetoes: base.allowed ? [] : ['metrics_unavailable'] }, streak: base.allowed ? streak + 1 : 0 }
  }
  // 3. Every pressure signal can veto; none can grant on its own.
  const v: ShadowReason[] = []
  if (s.memPsi && (s.memPsi.someAvg10 > P.maxMemPsiSome10 || s.memPsi.fullAvg10 > P.maxMemPsiFull10)) v.push('memory_pressure')
  if ((s.swapInPerSec ?? 0) > P.maxSwapInPerSec || (s.swapOutPerSec ?? 0) > P.maxSwapOutPerSec) v.push('swap')
  if (s.ioPsi && s.ioPsi.fullAvg10 > P.maxIoPsiFull10) v.push('io_pressure')
  if (s.cpuPsi.someAvg10 > P.maxCpuPsiSome10 || s.cpuPsi.someAvg60 > P.maxCpuPsiSome60) v.push('cpu_pressure')
  if (s.cpuUtil > P.maxCpuUtil) v.push('cpu_busy')
  if (s.load1 > P.maxLoadPerCoreHard * s.cores) v.push('load_hard')
  if (v.length) return { decision: { allowed: false, reason: v[0], vetoes: v }, streak: 0 }
  // 4. Hysteresis: allow only after several calm observations in a row.
  const next = streak + 1
  if (next < P.allowStreak) return { decision: { allowed: false, reason: 'hysteresis', vetoes: ['hysteresis'] }, streak: next }
  return { decision: { allowed: true, reason: 'ok', vetoes: [] }, streak: next }
}

// ---- reading /proc (read-only) ---------------------------------------------------------------------------------

export function parsePsi(text: string): Psi | undefined {
  const line = (k: string) => new RegExp(`^${k} avg10=([\\d.]+) avg60=([\\d.]+)`, 'm').exec(text)
  const some = line('some')
  if (!some) return undefined
  const full = line('full')
  return { someAvg10: Number(some[1]), someAvg60: Number(some[2]), fullAvg10: full ? Number(full[1]) : 0, fullAvg60: full ? Number(full[2]) : 0 }
}

const read = (path: string): string | undefined => { try { return readFileSync(path, 'utf8') } catch { return undefined } }

interface Raw { at: number; cpuBusy: number; cpuTotal: number; pswpin: number; pswpout: number }

/** Takes successive samples; rates and utilisation come from the difference between two samples. */
export class PressureSampler {
  private prev: Raw | null = null
  constructor(private readonly reader: (path: string) => string | undefined = read, private readonly clock: () => Date = () => new Date()) {}

  private raw(now: Date): Raw | null {
    const stat = this.reader('/proc/stat'); const vm = this.reader('/proc/vmstat')
    if (!stat || !vm) return null
    const cpu = /^cpu\s+(.+)$/m.exec(stat)
    if (!cpu) return null
    const f = cpu[1].trim().split(/\s+/).map(Number)
    // user nice system idle iowait irq softirq steal: idle + iowait are not busy
    const idle = (f[3] ?? 0) + (f[4] ?? 0)
    const total = f.slice(0, 8).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0)
    const num = (k: string) => Number(new RegExp(`^${k} (\\d+)`, 'm').exec(vm)?.[1] ?? NaN)
    return { at: now.getTime(), cpuBusy: total - idle, cpuTotal: total, pswpin: num('pswpin'), pswpout: num('pswpout') }
  }

  sample(activeConversions: number, availMemMb?: number): PressureSignals {
    const now = this.clock()
    const la = this.reader('/proc/loadavg')?.trim().split(/\s+/).map(Number)
    const [l1, l5, l15] = la && la.length >= 3 && la.slice(0, 3).every(Number.isFinite) ? la : os.loadavg()
    const r = this.raw(now)
    const out: PressureSignals = {
      now, cores: Math.max(1, os.cpus().length), load1: l1, load5: l5, load15: l15, activeConversions, availMemMb,
      cpuPsi: parsePsi(this.reader('/proc/pressure/cpu') ?? ''), memPsi: parsePsi(this.reader('/proc/pressure/memory') ?? ''), ioPsi: parsePsi(this.reader('/proc/pressure/io') ?? ''),
    }
    if (r && this.prev) {
      const dt = (r.at - this.prev.at) / 1000
      out.intervalSec = dt
      if (dt > 0) {
        const dTotal = r.cpuTotal - this.prev.cpuTotal
        if (dTotal > 0) out.cpuUtil = Math.min(1, Math.max(0, (r.cpuBusy - this.prev.cpuBusy) / dTotal))
        if (Number.isFinite(r.pswpin) && Number.isFinite(this.prev.pswpin)) out.swapInPerSec = Math.max(0, (r.pswpin - this.prev.pswpin) / dt)
        if (Number.isFinite(r.pswpout) && Number.isFinite(this.prev.pswpout)) out.swapOutPerSec = Math.max(0, (r.pswpout - this.prev.pswpout) / dt)
      }
    }
    if (r) this.prev = r
    return out
  }
}

// ---- the shadow record ------------------------------------------------------------------------------------------

export interface ShadowEntry {
  t: string
  baseline: { allowed: boolean; reason: Decision['reason'] }
  proposed: ShadowDecision
  differs: boolean
  /** Baseline held, proposal would have indexed: an indexing opportunity the evidence must justify. */
  opportunity: boolean
  /** Baseline indexed, proposal would have held: the proposal is stricter here. */
  stricter: boolean
  conditions: { load1: number; loadPerCore: number; cpuUtil: number | null; cpuPsiSome10: number | null; cpuPsiFull10: number | null; memPsiSome10: number | null; ioPsiFull10: number | null; availMemMb: number | null; swapInPerSec: number | null; swapOutPerSec: number | null; activeConversions: number }
}
export interface ShadowSummary {
  observations: number
  agree: number
  opportunities: number
  stricter: number
  baselineAllowed: number
  proposedAllowed: number
  baselineReasons: Record<string, number>
  proposedReasons: Record<string, number>
  vetoes: Record<string, number>
  skippedTooSoon: number
  streakResets: number
  /** Did CPU PSI full ever read exactly 0 while the CPU was busy? Recorded to show why full=0 is not used as evidence. */
  cpuPsiFullZeroWhileBusy: number
  first?: string
  last?: string
}

const r3 = (n: number | undefined) => (n === undefined || !Number.isFinite(n) ? null : Math.round(n * 1000) / 1000)

/**
 * Bounded in-memory recorder. `observe` takes the baseline decision that was ALREADY made and the signals it saw; it
 * returns nothing the caller could act on. Capacity bounds memory; the summary counts every observation.
 */
export class ShadowGovernor {
  private streak = 0
  private lastAt: number | null = null
  private readonly entries: ShadowEntry[] = []
  private readonly s: ShadowSummary = { observations: 0, agree: 0, opportunities: 0, stricter: 0, baselineAllowed: 0, proposedAllowed: 0, baselineReasons: {}, proposedReasons: {}, vetoes: {}, skippedTooSoon: 0, streakResets: 0, cpuPsiFullZeroWhileBusy: 0 }
  constructor(private readonly capacity = 2880) {}

  observe(g: GovernorSettings, baseline: Decision, sig: PressureSignals): void {
    const at = sig.now.getTime()
    if (this.lastAt !== null) {
      const gap = (at - this.lastAt) / 1000
      if (gap < SHADOW_POLICY.minIntervalSec) { this.s.skippedTooSoon++; return }
      if (gap > SHADOW_POLICY.maxIntervalSec && this.streak > 0) { this.streak = 0; this.s.streakResets++ }
    }
    this.lastAt = at
    const { decision, streak } = propose(g, sig, this.streak)
    this.streak = streak
    const e: ShadowEntry = {
      t: sig.now.toISOString(),
      baseline: { allowed: baseline.allowed, reason: baseline.reason },
      proposed: decision,
      differs: baseline.allowed !== decision.allowed,
      opportunity: !baseline.allowed && decision.allowed,
      stricter: baseline.allowed && !decision.allowed,
      conditions: { load1: r3(sig.load1)!, loadPerCore: r3(sig.load1 / sig.cores)!, cpuUtil: r3(sig.cpuUtil), cpuPsiSome10: r3(sig.cpuPsi?.someAvg10), cpuPsiFull10: r3(sig.cpuPsi?.fullAvg10), memPsiSome10: r3(sig.memPsi?.someAvg10), ioPsiFull10: r3(sig.ioPsi?.fullAvg10), availMemMb: sig.availMemMb ?? null, swapInPerSec: r3(sig.swapInPerSec), swapOutPerSec: r3(sig.swapOutPerSec), activeConversions: sig.activeConversions },
    }
    this.entries.push(e)
    if (this.entries.length > this.capacity) this.entries.shift()
    const s = this.s
    s.observations++
    if (!e.differs) s.agree++
    if (e.opportunity) s.opportunities++
    if (e.stricter) s.stricter++
    if (baseline.allowed) s.baselineAllowed++
    if (decision.allowed) s.proposedAllowed++
    s.baselineReasons[baseline.reason] = (s.baselineReasons[baseline.reason] ?? 0) + 1
    s.proposedReasons[decision.reason] = (s.proposedReasons[decision.reason] ?? 0) + 1
    for (const v of decision.vetoes) s.vetoes[v] = (s.vetoes[v] ?? 0) + 1
    if (sig.cpuPsi && sig.cpuPsi.fullAvg10 === 0 && (sig.cpuUtil ?? 0) > SHADOW_POLICY.maxCpuUtil) s.cpuPsiFullZeroWhileBusy++
    s.first = s.first ?? e.t
    s.last = e.t
  }

  summary(): ShadowSummary { return JSON.parse(JSON.stringify(this.s)) }
  recent(n = 50): ShadowEntry[] { return this.entries.slice(-Math.max(0, Math.min(n, this.capacity))) }
}

/** Baseline signals derived from a pressure sample, so both policies judge the same moment. */
export const baselineSignals = (s: PressureSignals): Signals => ({ now: s.now, load1: s.load1, cores: s.cores, activeConversions: s.activeConversions, availMemMb: s.availMemMb })
