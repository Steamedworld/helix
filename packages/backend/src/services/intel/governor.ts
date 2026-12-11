import os from 'os'
import { readFileSync } from 'fs'

/**
 * Resource governor. Decides, from configuration and live signals, whether background indexing may run now and how hard.
 * Pure decision logic with injectable signals, so it is deterministic to test. Helix never hosts a model itself: "unloading"
 * is the provider's own keep-alive, and the governor's lever is to stop sending it work (which lets it idle out).
 *
 * Hardware profiles come from measured hardware. "low" is sized from the owner's i5-7500T (4 cores / 4 threads, AVX2+FMA,
 * no AVX-512, no GPU) and is the default: one batch at a time, small batches, long pauses, and a load ceiling that keeps
 * transcodes and playback ahead of indexing.
 */
export type ProfileId = 'low' | 'balanced' | 'high'
export interface HardwareProfile { id: ProfileId; label: string; batch: number; pauseMs: number; maxLoadPerCore: number; queryConcurrency: number; /** Indexing holds while less than this much memory is available to the whole machine. */ minAvailMemMb: number; basis: string }

export const HARDWARE_PROFILES: Record<ProfileId, HardwareProfile> = {
  low: { id: 'low', label: 'Low power (4-core CPU, no GPU)', batch: 8, pauseMs: 750, maxLoadPerCore: 0.5, queryConcurrency: 1, minAvailMemMb: 1536, basis: 'Measured: Intel i5-7500T, 4 cores / 4 threads, AVX2+FMA, no AVX-512/VNNI, no usable GPU.' },
  balanced: { id: 'balanced', label: 'Balanced (6-8 cores)', batch: 16, pauseMs: 250, maxLoadPerCore: 0.7, queryConcurrency: 2, minAvailMemMb: 1536, basis: 'Estimate, not measured on owner hardware.' },
  high: { id: 'high', label: 'High (12+ cores or GPU provider)', batch: 32, pauseMs: 100, maxLoadPerCore: 0.85, queryConcurrency: 4, minAvailMemMb: 2048, basis: 'Estimate, not measured on owner hardware.' },
}

export interface QuietHours { /** Local minutes after midnight, inclusive start. */ startMin: number; /** exclusive end; may be less than start to wrap midnight */ endMin: number; /** Offset from UTC in minutes of the Home's timezone. */ utcOffsetMin: number }
export interface GovernorSettings { profile: ProfileId; /** Indexing runs ONLY inside this window when set. */ indexingWindow: QuietHours | null; pauseWhenBusy: boolean }
export const DEFAULT_GOVERNOR: GovernorSettings = { profile: 'low', indexingWindow: null, pauseWhenBusy: true }

/** `availMemMb` is memory the machine could give a new process without swapping (Linux MemAvailable); undefined = unknown (not held). */
export interface Signals { now: Date; load1: number; cores: number; activeConversions: number; availMemMb?: number }
export type Reason = 'ok' | 'playback' | 'memory' | 'load' | 'outside_window' | 'pressure'
export interface Decision { allowed: boolean; reason: Reason; batch: number; pauseMs: number; retryInMs: number }

function availMemMb(): number | undefined {
  try {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8'))
    if (m) return Math.floor(Number(m[1]) / 1024)
  } catch { /* not Linux */ }
  const free = os.freemem()
  return Number.isFinite(free) && free > 0 ? Math.floor(free / 1048576) : undefined
}

export const liveSignals = (activeConversions: number): Signals => ({ now: new Date(), load1: os.loadavg()[0], cores: Math.max(1, os.cpus().length), activeConversions, availMemMb: availMemMb() })

export function inWindow(w: QuietHours, now: Date): boolean {
  const local = ((now.getUTCHours() * 60 + now.getUTCMinutes() + w.utcOffsetMin) % 1440 + 1440) % 1440
  return w.startMin <= w.endMin ? local >= w.startMin && local < w.endMin : local >= w.startMin || local < w.endMin
}

export function decide(g: GovernorSettings, s: Signals): Decision {
  const p = HARDWARE_PROFILES[g.profile]
  const base = { batch: p.batch, pauseMs: p.pauseMs }
  if (g.pauseWhenBusy && s.activeConversions > 0) return { allowed: false, reason: 'playback', ...base, retryInMs: 5_000 }
  // Memory safety is not an option: it holds under every policy, including pauseWhenBusy=false and inside the indexing window.
  if (s.availMemMb !== undefined && s.availMemMb < p.minAvailMemMb) return { allowed: false, reason: 'memory', ...base, retryInMs: 30_000 }
  if (g.indexingWindow && !inWindow(g.indexingWindow, s.now)) return { allowed: false, reason: 'outside_window', ...base, retryInMs: 5 * 60_000 }
  if (g.pauseWhenBusy && s.load1 > p.maxLoadPerCore * s.cores) return { allowed: false, reason: 'load', ...base, retryInMs: 30_000 }
  return { allowed: true, reason: 'ok', ...base, retryInMs: 0 }
}

export function validateGovernor(raw: unknown): GovernorSettings {
  if (raw === undefined || raw === null) return { ...DEFAULT_GOVERNOR }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('governor must be an object')
  const r = raw as Record<string, unknown>
  for (const k of Object.keys(r)) if (!['profile', 'indexingWindow', 'pauseWhenBusy'].includes(k)) throw new Error(`Unknown governor setting: ${k}`)
  const profile = r.profile === undefined ? 'low' : r.profile
  if (typeof profile !== 'string' || !(profile in HARDWARE_PROFILES)) throw new Error('Unknown hardware profile')
  const pauseWhenBusy = r.pauseWhenBusy === undefined ? true : r.pauseWhenBusy
  if (typeof pauseWhenBusy !== 'boolean') throw new Error('pauseWhenBusy must be true or false')
  let w: QuietHours | null = null
  if (r.indexingWindow !== undefined && r.indexingWindow !== null) {
    const x = r.indexingWindow as Record<string, unknown>
    const ok = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
    if (typeof x !== 'object' || !ok(x.startMin, 0, 1439) || !ok(x.endMin, 0, 1439) || !ok(x.utcOffsetMin, -840, 840) || x.startMin === x.endMin) throw new Error('Invalid indexing window')
    w = { startMin: x.startMin as number, endMin: x.endMin as number, utcOffsetMin: x.utcOffsetMin as number }
  }
  return { profile: profile as ProfileId, indexingWindow: w, pauseWhenBusy }
}
