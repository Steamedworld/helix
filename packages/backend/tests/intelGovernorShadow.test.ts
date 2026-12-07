/**
 * Wave VIII final refinement — pressure-aware governor, SHADOW MODE. The baseline governor is unchanged and is the only
 * policy that gates indexing; the proposal is computed beside it and recorded. Multi-signal, hysteresis, bounded
 * intervals, conservative fallback, and CPU PSI full=0 is never read as spare capacity.
 */
import { describe, it, expect } from 'vitest'
import { decide, DEFAULT_GOVERNOR, HARDWARE_PROFILES, type GovernorSettings } from '../src/services/intel/governor'
import { propose, parsePsi, PressureSampler, ShadowGovernor, baselineSignals, SHADOW_POLICY, type PressureSignals } from '../src/services/intel/governorShadow'

const T0 = new Date('2026-12-07T12:00:00Z')
const at = (sec: number) => new Date(T0.getTime() + sec * 1000)
const calm = (o: Partial<PressureSignals> = {}): PressureSignals => ({
  now: T0, cores: 4, load1: 7, load5: 7, load15: 7, cpuUtil: 0.2, activeConversions: 0, availMemMb: 8000, swapInPerSec: 0, swapOutPerSec: 0,
  cpuPsi: { someAvg10: 2, someAvg60: 2, fullAvg10: 0, fullAvg60: 0 }, memPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 }, ioPsi: { someAvg10: 30, someAvg60: 30, fullAvg10: 2, fullAvg60: 2 }, ...o,
})
const G: GovernorSettings = { ...DEFAULT_GOVERNOR }

describe('protected baseline', () => {
  it('is unchanged: low profile, load ceiling 0.5 per core, memory floor 1536 MB, playback first', () => {
    expect(HARDWARE_PROFILES.low).toMatchObject({ batch: 8, pauseMs: 750, maxLoadPerCore: 0.5, minAvailMemMb: 1536 })
    expect(DEFAULT_GOVERNOR).toEqual({ profile: 'low', indexingWindow: null, pauseWhenBusy: true })
    expect(decide(G, { now: T0, load1: 7, cores: 4, activeConversions: 0, availMemMb: 8000 }).reason).toBe('load')
    expect(decide(G, { now: T0, load1: 1, cores: 4, activeConversions: 1, availMemMb: 8000 }).reason).toBe('playback')
  })
})

describe('proposed policy', () => {
  it('never overrides playback, conversions, the memory floor or the indexing window', () => {
    expect(propose(G, calm({ activeConversions: 1 }), 10).decision.reason).toBe('playback')
    expect(propose(G, calm({ availMemMb: 1000 }), 10).decision.reason).toBe('memory')
    const win: GovernorSettings = { ...G, indexingWindow: { startMin: 60, endMin: 300, utcOffsetMin: 0 } }
    expect(propose(win, calm(), 10).decision.reason).toBe('outside_window')
    for (const s of [calm({ activeConversions: 2 }), calm({ availMemMb: 10 })]) expect(propose(G, s, 99).streak).toBe(0)
  })
  it('high load with an idle CPU and calm pressure is an opportunity, but only after hysteresis', () => {
    expect(propose(G, calm(), 0)).toEqual({ decision: { allowed: false, reason: 'hysteresis', vetoes: ['hysteresis'] }, streak: 1 })
    expect(propose(G, calm(), 1).decision.allowed).toBe(false)
    expect(propose(G, calm(), SHADOW_POLICY.allowStreak - 1).decision).toEqual({ allowed: true, reason: 'ok', vetoes: [] })
  })
  it('CPU PSI full = 0 is not evidence of spare capacity: a busy CPU is vetoed', () => {
    const busy = calm({ cpuUtil: 0.97, cpuPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 } })
    const r = propose(G, busy, 10)
    expect(r.decision.allowed).toBe(false); expect(r.decision.vetoes).toContain('cpu_busy'); expect(r.streak).toBe(0)
  })
  it('each pressure signal can veto on its own; none can grant on its own', () => {
    const cases: Array<[Partial<PressureSignals>, string]> = [
      [{ cpuPsi: { someAvg10: 40, someAvg60: 30, fullAvg10: 0, fullAvg60: 0 } }, 'cpu_pressure'],
      [{ memPsi: { someAvg10: 9, someAvg60: 3, fullAvg10: 0, fullAvg60: 0 } }, 'memory_pressure'],
      [{ memPsi: { someAvg10: 1, someAvg60: 1, fullAvg10: 2, fullAvg60: 0 } }, 'memory_pressure'],
      [{ swapInPerSec: 5000 }, 'swap'], [{ swapOutPerSec: 5000 }, 'swap'],
      [{ ioPsi: { someAvg10: 90, someAvg60: 90, fullAvg10: 50, fullAvg60: 40 } }, 'io_pressure'],
      [{ load1: 9 }, 'load_hard'],
    ]
    for (const [o, v] of cases) { const r = propose(G, calm(o), 10); expect(r.decision.allowed, v).toBe(false); expect(r.decision.vetoes, v).toContain(v) }
  })
  it('falls back to the conservative baseline when the distinguishing metrics are unavailable', () => {
    expect(propose(G, calm({ cpuUtil: undefined }), 10).decision).toEqual({ allowed: false, reason: 'metrics_unavailable', vetoes: ['metrics_unavailable'] })
    expect(propose(G, calm({ cpuPsi: undefined }), 10).decision.reason).toBe('metrics_unavailable')
    expect(propose(G, calm({ cpuPsi: undefined, load1: 1 }), 10).decision.allowed).toBe(true) // exactly what the baseline would do
  })
})

describe('reading /proc', () => {
  it('parses PSI with and without a full line', () => {
    expect(parsePsi('some avg10=1.50 avg60=2.25 avg300=0.00 total=1\nfull avg10=0.00 avg60=0.10 avg300=0.00 total=0')).toEqual({ someAvg10: 1.5, someAvg60: 2.25, fullAvg10: 0, fullAvg60: 0.1 })
    expect(parsePsi('some avg10=3.00 avg60=4.00 avg300=0.00 total=1')).toEqual({ someAvg10: 3, someAvg60: 4, fullAvg10: 0, fullAvg60: 0 })
    expect(parsePsi('')).toBeUndefined()
  })
  it('derives utilisation and swap rates from successive samples; missing files leave them unknown', () => {
    let t = 0; let busy = 1000; let idle = 9000; let swin = 100
    const files = (): Record<string, string> => ({
      '/proc/stat': `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 1 1 1 1`, '/proc/vmstat': `pswpin ${swin}\npswpout 50\n`, '/proc/loadavg': '7.10 6.90 6.50 3/900 1234',
      '/proc/pressure/cpu': 'some avg10=2.00 avg60=1.00 avg300=0 total=1\nfull avg10=0.00 avg60=0.00 avg300=0 total=0',
    })
    const s = new PressureSampler((p) => files()[p], () => at(t))
    const first = s.sample(0, 5000)
    expect(first.cpuUtil).toBeUndefined(); expect(first.load1).toBe(7.1); expect(first.cpuPsi?.someAvg10).toBe(2); expect(first.memPsi).toBeUndefined()
    t = 10; busy += 300; idle += 700; swin += 1000
    const second = s.sample(0, 5000)
    expect(second.cpuUtil).toBeCloseTo(0.3); expect(second.swapInPerSec).toBe(100); expect(second.swapOutPerSec).toBe(0); expect(second.intervalSec).toBe(10)
    const none = new PressureSampler(() => undefined, () => at(0)).sample(0)
    expect(none.cpuUtil).toBeUndefined(); expect(none.cpuPsi).toBeUndefined()
    expect(propose(G, none, 10).decision.allowed).toBe(decide(G, baselineSignals(none)).allowed)
  })
})

describe('shadow record', () => {
  it('records baseline vs proposal, opportunities and reasons, without touching the baseline decision', () => {
    const sh = new ShadowGovernor()
    for (let i = 0; i < 5; i++) {
      const sig = calm({ now: at(i * 30) })
      const base = decide(G, baselineSignals(sig)); const frozen = JSON.stringify(base)
      sh.observe(G, base, sig)
      expect(JSON.stringify(base)).toBe(frozen)
    }
    const s = sh.summary()
    expect(s.observations).toBe(5); expect(s.baselineAllowed).toBe(0)
    expect(s.proposedAllowed).toBe(3); expect(s.opportunities).toBe(3); expect(s.stricter).toBe(0)
    expect(s.baselineReasons).toEqual({ load: 5 }); expect(s.proposedReasons).toEqual({ hysteresis: 2, ok: 3 })
    const e = sh.recent(1)[0]
    expect(e.conditions.loadPerCore).toBe(1.75); expect(e.opportunity).toBe(true)
  })
  it('bounds the observation interval: too-soon samples are skipped, long gaps reset the streak', () => {
    const sh = new ShadowGovernor()
    sh.observe(G, decide(G, baselineSignals(calm())), calm({ now: at(0) }))
    sh.observe(G, decide(G, baselineSignals(calm())), calm({ now: at(1) }))
    expect(sh.summary().skippedTooSoon).toBe(1)
    sh.observe(G, decide(G, baselineSignals(calm())), calm({ now: at(30) }))
    sh.observe(G, decide(G, baselineSignals(calm())), calm({ now: at(30 + SHADOW_POLICY.maxIntervalSec + 1) }))
    expect(sh.summary().streakResets).toBe(1)
    expect(sh.recent(1)[0].proposed.reason).toBe('hysteresis')
  })
  it('counts CPU PSI full=0 while the CPU is busy, and keeps memory bounded', () => {
    const sh = new ShadowGovernor(3)
    for (let i = 0; i < 10; i++) sh.observe(G, decide(G, baselineSignals(calm())), calm({ now: at(i * 30), cpuUtil: 0.95 }))
    expect(sh.summary().cpuPsiFullZeroWhileBusy).toBe(10)
    expect(sh.recent(100).length).toBe(3); expect(sh.summary().observations).toBe(10)
  })
  it('the proposal can also be stricter than the baseline (memory pressure at low load)', () => {
    const sh = new ShadowGovernor()
    const sig = calm({ load1: 0.5, memPsi: { someAvg10: 20, someAvg60: 10, fullAvg10: 5, fullAvg60: 2 } })
    sh.observe(G, decide(G, baselineSignals(sig)), sig)
    expect(sh.summary().stricter).toBe(1)
  })
})
