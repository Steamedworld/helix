/**
 * Wave IX-F — the pressure veto layer. It can only deny: never permit what the baseline prohibits, deny immediately,
 * release only after four consecutive calm observations, fall back to the baseline without the required CPU measurements,
 * and change nothing at all while switched off (the default). The baseline governor and its activation policy are untouched.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'
import { decide, DEFAULT_GOVERNOR, HARDWARE_PROFILES, type Decision, type Signals } from '../src/services/intel/governor'
import { PressureSampler, propose, SHADOW_POLICY, type PressureSignals } from '../src/services/intel/governorShadow'
import { VetoLayer, RELEASE_STREAK, pressureVetoes, applyGovernorVeto, vetoStatus, setVetoLayerForTests, getVetoLayer } from '../src/services/intel/governorVeto'
import { writeAdminSettings, DEFAULT_ADMIN_SETTINGS } from '../src/services/admin/settings'

const T0 = new Date('2026-12-12T12:00:00Z').getTime()
const calmSig = (o: Partial<PressureSignals> = {}): PressureSignals => ({
  now: new Date(T0), cores: 4, load1: 1, load5: 1, load15: 1, cpuUtil: 0.1, activeConversions: 0, availMemMb: 8000, swapInPerSec: 0, swapOutPerSec: 0,
  cpuPsi: { someAvg10: 1, someAvg60: 1, fullAvg10: 0, fullAvg60: 0 }, memPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 }, ioPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 }, ...o,
})
const busy = (o: Partial<PressureSignals> = {}) => calmSig({ cpuUtil: 0.9, cpuPsi: { someAvg10: 40, someAvg60: 40, fullAvg10: 0, fullAvg60: 0 }, ...o })

/** A sampler that returns what the test says, advancing a fake clock. */
function fake(): { sampler: PressureSampler; push: (s: PressureSignals, advanceSec?: number) => void; sec: () => number } {
  let queue: PressureSignals | null = null, t = T0
  const sampler = { sample: () => ({ ...(queue as PressureSignals), now: new Date(t) }) } as unknown as PressureSampler
  return { sampler, push: (s, adv = 10) => { t += adv * 1000; queue = s }, sec: () => (t - T0) / 1000 }
}
const sig = (o: Partial<Signals> = {}): Signals => ({ now: new Date(T0), load1: 0.1, cores: 4, activeConversions: 0, availMemMb: 8000, ...o })
const allowedBaseline = (): Decision => decide(DEFAULT_GOVERNOR, sig())

describe('the veto can only deny', () => {
  it('never permits what the baseline prohibits, and leaves the baseline decision untouched', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    const reasons: Signals[] = [sig({ activeConversions: 1 }), sig({ availMemMb: 100 }), sig({ load1: 9 })]
    for (const s of reasons) {
      const base = decide(DEFAULT_GOVERNOR, s)
      expect(base.allowed).toBe(false)
      f.push(calmSig(), 10); expect(layer.apply(base, layer.observe(s))).toBe(base)
      f.push(busy(), 10); expect(layer.apply(base, layer.observe(s))).toBe(base)
    }
  })
  it('fuzz: across thousands of random readings the applied decision is never more permissive than the baseline', () => {
    let seed = 12345
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
    const f = fake(); const layer = new VetoLayer(f.sampler)
    let denied = 0, passed = 0
    for (let i = 0; i < 4000; i++) {
      const s = calmSig({ cpuUtil: rnd(), load1: rnd() * 12, cpuPsi: rnd() < 0.05 ? undefined : { someAvg10: rnd() * 30, someAvg60: rnd() * 30, fullAvg10: 0, fullAvg60: 0 }, memPsi: rnd() < 0.2 ? undefined : { someAvg10: rnd() * 10, someAvg60: 0, fullAvg10: rnd() * 2, fullAvg60: 0 }, swapInPerSec: rnd() < 0.2 ? undefined : rnd() * 400, swapOutPerSec: rnd() * 400 })
      f.push(s, 5 + Math.floor(rnd() * 200))
      const base = decide(DEFAULT_GOVERNOR, sig({ load1: rnd() * 3, activeConversions: rnd() < 0.2 ? 1 : 0, availMemMb: rnd() < 0.1 ? 100 : 8000 }))
      const out = layer.apply(base, layer.observe(sig()))
      if (out.allowed) { expect(base.allowed).toBe(true); passed++ }
      if (out.allowed !== base.allowed) { expect(base.allowed).toBe(true); expect(out.reason).toBe('pressure'); denied++ }
      if (!base.allowed) expect(out).toBe(base)
      expect({ batch: out.batch, pauseMs: out.pauseMs }).toEqual({ batch: base.batch, pauseMs: base.pauseMs })
    }
    expect(denied).toBeGreaterThan(100); expect(passed).toBeGreaterThan(100)
  })
  it('keeps the profile-specific load ceilings: a calm machine is still held by the baseline above its profile ceiling', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(calmSig(), 10)
    const base = decide(DEFAULT_GOVERNOR, sig({ load1: 0.5 * 4 + 0.1 }))
    expect(base).toMatchObject({ allowed: false, reason: 'load' })
    expect(layer.apply(base, layer.observe(sig()))).toBe(base)
    expect(HARDWARE_PROFILES.low.maxLoadPerCore).toBe(0.5)
  })
})

describe('deny at once, release after four calm observations', () => {
  it('denies on the first pressure reading and releases on exactly the fourth consecutive calm one', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(calmSig()); expect(layer.apply(allowedBaseline(), layer.observe(sig())).allowed).toBe(true)
    f.push(busy()); const d = layer.apply(allowedBaseline(), layer.observe(sig()))
    expect(d).toMatchObject({ allowed: false, reason: 'pressure' })
    for (let i = 1; i < RELEASE_STREAK; i++) { f.push(calmSig()); expect(layer.apply(allowedBaseline(), layer.observe(sig())).allowed).toBe(false) }
    f.push(calmSig()); expect(layer.apply(allowedBaseline(), layer.observe(sig())).allowed).toBe(true)
    expect(RELEASE_STREAK).toBe(4)
    expect(layer.counters.released).toBe(1)
  })
  it('a pressure reading during release starts the count again', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy()); layer.observe(sig())
    for (let i = 0; i < 3; i++) { f.push(calmSig()); layer.observe(sig()) }
    f.push(busy()); expect(layer.observe(sig()).streak).toBe(0)
    for (let i = 0; i < 3; i++) { f.push(calmSig()); expect(layer.observe(sig()).engaged).toBe(true) }
    f.push(calmSig()); expect(layer.observe(sig()).engaged).toBe(false)
  })
  it('readings closer than the minimum interval do not count; a long silence breaks the run', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy()); layer.observe(sig())
    f.push(calmSig(), 10); layer.observe(sig())
    for (let i = 0; i < 4; i++) { f.push(calmSig(), 1); expect(layer.observe(sig()).streak).toBe(1) } // readings under 5 s after the last counted one are not new observations
    f.push(calmSig(), SHADOW_POLICY.maxIntervalSec + 30) // measured from the last counted observation
    expect(layer.observe(sig()).streak).toBe(1) // reset by the gap, then this reading is the first calm one
  })
  it('memory, swap, disk, processor pressure, busy processor and extreme load each deny', () => {
    const cases: Array<[Partial<PressureSignals>, string]> = [
      [{ memPsi: { someAvg10: 9, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 } }, 'memory_pressure'], [{ swapOutPerSec: 999 }, 'swap'], [{ ioPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 50, fullAvg60: 0 } }, 'io_pressure'],
      [{ cpuPsi: { someAvg10: 50, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 } }, 'cpu_pressure'], [{ cpuUtil: 0.95 }, 'cpu_busy'], [{ load1: 99 }, 'load_hard'],
    ]
    for (const [o, want] of cases) expect(pressureVetoes(calmSig(o))).toContain(want)
    expect(pressureVetoes(calmSig())).toEqual([])
  })
})

describe('missing measurements', () => {
  it('without utilisation or CPU pressure the layer does nothing and says so', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy({ cpuUtil: undefined })); let v = layer.observe(sig())
    expect(v).toMatchObject({ engaged: false, metrics: 'baseline_only' }); expect(v.missingOptional).toContain('processor use')
    f.push(busy({ cpuPsi: undefined, memPsi: { someAvg10: 99, someAvg60: 0, fullAvg10: 9, fullAvg60: 0 } })); v = layer.observe(sig())
    expect(v).toMatchObject({ engaged: false, metrics: 'baseline_only' }); expect(v.plain).toMatch(/not available/)
    const base = allowedBaseline(); expect(layer.apply(base, v)).toBe(base)
  })
  it('losing the measurements while holding does not count towards release', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy()); layer.observe(sig())
    f.push(calmSig()); layer.observe(sig()); f.push(calmSig()); layer.observe(sig())
    f.push(calmSig({ cpuUtil: undefined })); layer.observe(sig())
    for (let i = 0; i < 3; i++) { f.push(calmSig()); expect(layer.observe(sig()).engaged).toBe(true) }
    f.push(calmSig()); expect(layer.observe(sig()).engaged).toBe(false)
  })
  it('missing optional measurements are disclosed and the available ones still veto', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy({ memPsi: undefined, ioPsi: undefined, swapInPerSec: undefined }))
    const v = layer.observe(sig())
    expect(v.engaged).toBe(true); expect(v.missingOptional).toEqual(['memory pressure', 'disk pressure', 'swap activity'])
  })
  it('a processor "full" pressure of zero is never read as spare capacity', () => {
    const s = busy(); expect(s.cpuPsi!.fullAvg10).toBe(0)
    expect(pressureVetoes(s)).toEqual(expect.arrayContaining(['cpu_busy', 'cpu_pressure']))
    const f = fake(); const layer = new VetoLayer(f.sampler); f.push(s)
    expect(layer.apply(allowedBaseline(), layer.observe(sig())).allowed).toBe(false)
  })
  it('the real sampler reports baseline-only when the kernel exposes no pressure files', () => {
    const files: Record<string, string> = { '/proc/loadavg': '0.1 0.1 0.1 1/100 1', '/proc/stat': 'cpu  100 0 100 800 0 0 0 0', '/proc/vmstat': 'pswpin 0\npswpout 0' }
    let t = T0
    const layer = new VetoLayer(new PressureSampler((p) => files[p], () => new Date(t)))
    expect(layer.observe(sig()).metrics).toBe('baseline_only')
    t += 10_000; files['/proc/stat'] = 'cpu  200 0 200 1600 0 0 0 0'
    expect(layer.observe(sig()).metrics).toBe('baseline_only') // utilisation known now, pressure files still absent
  })
})

describe('parity with the evaluated shadow policy', () => {
  it('lists exactly the vetoes the shadow policy lists, so the two cannot drift apart', () => {
    let seed = 99
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    for (let i = 0; i < 1500; i++) {
      const s = calmSig({ cpuUtil: rnd(), load1: rnd() * 12, cpuPsi: { someAvg10: rnd() * 30, someAvg60: rnd() * 30, fullAvg10: 0, fullAvg60: 0 }, memPsi: { someAvg10: rnd() * 10, someAvg60: 0, fullAvg10: rnd() * 2, fullAvg60: 0 }, ioPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: rnd() * 20, fullAvg60: 0 }, swapInPerSec: rnd() * 400, swapOutPerSec: rnd() * 400 })
      const shadow = propose(DEFAULT_GOVERNOR, s, 0).decision
      const mine = pressureVetoes(s)
      if (mine.length) expect(new Set(shadow.vetoes)).toEqual(new Set(mine))
      else expect(shadow.vetoes.filter((v) => v !== 'hysteresis')).toEqual([])
    }
  })
})

describe('plain reasons', () => {
  it('say what is happening in words with the figures, and say how release works', () => {
    const f = fake(); const layer = new VetoLayer(f.sampler)
    f.push(busy()); const v = layer.observe(sig())
    expect(v.plain).toMatch(/90%/); expect(v.plain).toMatch(/waiting for processor time/); expect(v.plain).toMatch(/Background work waits/)
    f.push(calmSig()); expect(layer.observe(sig()).plain).toMatch(/1 of 4/)
  })
})

describe('wiring: the intelligence runtime', () => {
  let app: TestApp, db: TestDb, localNodeId: string, dir: string
  const N = 12
  const covered = (key: string) => db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings WHERE model_key = ${key}`)!.n
  beforeAll(async () => {
    ;({ app, db, localNodeId, testDir: dir } = await createTestApp('adminveto'))
    const lib = await createLocalLibrary(db, localNodeId, 'L', join(dir, 'l'))
    seedItems(db, Array.from({ length: N }, (_, i) => ({ library: lib, title: `Title ${i}`, overview: `A story number ${i} about a harbour.` })))
    rebuildSearchIndex(db)
  })
  afterAll(async () => { setVetoLayerForTests(db, null); getIntelRuntime(db).stop(); await app.close(); rmSync(dir, { recursive: true, force: true }) })
  beforeEach(() => { writeAdminSettings(db, { governorVeto: { enabled: false } }); setVetoLayerForTests(db, null); db.run(sql`DELETE FROM intel_embeddings`) })

  it('is off by default and the default settings say so', () => {
    expect(DEFAULT_ADMIN_SETTINGS.governorVeto.enabled).toBe(false)
    expect(vetoStatus(db).enabled).toBe(false)
    expect(vetoStatus(db).notes.join(' ')).toMatch(/switched off/)
  })
  it('while off, indexing behaves exactly as before even under heavy pressure readings', async () => {
    const f = fake(); setVetoLayerForTests(db, new VetoLayer(f.sampler)); f.push(busy())
    const rt = getIntelRuntime(db); rt.setProviderForTests(createTestHashProvider(64, 'm-off')); rt.pauseMs = 0
    rt.setSignalsForTests(() => sig())
    await rt.tick()
    expect(covered('m-off')).toBe(N); expect(rt.status().indexing.held).toBe('ok')
    expect(getVetoLayer(db).counters.observations).toBe(0)
  })
  it('when switched on, pressure holds indexing ("pressure"), nothing is embedded, and it resumes after four calm readings', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    const f = fake(); setVetoLayerForTests(db, new VetoLayer(f.sampler))
    const rt = getIntelRuntime(db); rt.setProviderForTests(createTestHashProvider(64, 'm-on')); rt.pauseMs = 0
    rt.setSignalsForTests(() => sig())
    f.push(busy()); await rt.tick()
    expect(covered('m-on')).toBe(0); expect(rt.status().indexing.held).toBe('pressure')
    expect(vetoStatus(db)).toMatchObject({ enabled: true, holding: true })
    expect(vetoStatus(db).last!.verdict.plain).toMatch(/busy/)
    for (let i = 0; i < 3; i++) { f.push(calmSig()); await rt.tick(); expect(covered('m-on')).toBe(0) }
    f.push(calmSig()); await rt.tick()
    expect(covered('m-on')).toBe(N); expect(rt.status().indexing.held).toBe('ok')
  })
  it('when switched on, playback still holds first and the veto never lets indexing run through it', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    const f = fake(); setVetoLayerForTests(db, new VetoLayer(f.sampler)); f.push(calmSig())
    const rt = getIntelRuntime(db); rt.setProviderForTests(createTestHashProvider(64, 'm-pb')); rt.pauseMs = 0
    rt.setSignalsForTests(() => sig({ activeConversions: 1 }))
    await rt.tick()
    expect(covered('m-pb')).toBe(0); expect(rt.status().indexing.held).toBe('playback')
  })
  it('a failing veto layer falls back to the baseline decision', () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    setVetoLayerForTests(db, new VetoLayer({ sample: () => { throw new Error('boom') } } as unknown as PressureSampler))
    const base = allowedBaseline()
    expect(applyGovernorVeto(db, base, sig())).toBe(base)
  })
})
