/**
 * Wave IX-Q — governor veto qualification. Activation happens ONLY inside isolated synthetic Homes created by this file
 * (a throw-away data directory, a throw-away database, hash embeddings). Nothing here reads or writes any existing Home, and the
 * default (off) is asserted for a fresh Home. The pressure readings are scripted; no real machine measurement is claimed.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'
import { decide, DEFAULT_GOVERNOR, type Signals } from '../src/services/intel/governor'
import type { PressureSampler, PressureSignals } from '../src/services/intel/governorShadow'
import { VetoLayer, applyGovernorVeto, vetoStatus, setVetoLayerForTests, RELEASE_STREAK } from '../src/services/intel/governorVeto'
import { writeAdminSettings, readAdminSettings } from '../src/services/admin/settings'

const T0 = new Date('2026-12-12T12:00:00Z').getTime()
const calm = (): PressureSignals => ({
  now: new Date(T0), cores: 4, load1: 1, load5: 1, load15: 1, cpuUtil: 0.1, activeConversions: 0, availMemMb: 8000, swapInPerSec: 0, swapOutPerSec: 0,
  cpuPsi: { someAvg10: 1, someAvg60: 1, fullAvg10: 0, fullAvg60: 0 }, memPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 }, ioPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 },
})
const pressured = (): PressureSignals => ({ ...calm(), cpuUtil: 0.9, cpuPsi: { someAvg10: 40, someAvg60: 40, fullAvg10: 0, fullAvg60: 0 } })
const sig = (o: Partial<Signals> = {}): Signals => ({ now: new Date(T0), load1: 0.1, cores: 4, activeConversions: 0, availMemMb: 8000, ...o })

/** A sampler that follows a script: each call advances a fake clock by ten seconds and returns the next reading. */
function scripted(script: (n: number) => PressureSignals) {
  let n = 0
  const sampler = { sample: () => { n++; return { ...script(n), now: new Date(T0 + n * 10_000) } } } as unknown as PressureSampler
  return { sampler, calls: () => n }
}

describe('governor veto activation in isolated synthetic Homes', () => {
  let app: TestApp, db: TestDb, nodeId: string, dir: string, adminCookie: string, memberCookie: string
  let app2: TestApp, db2: TestDb, dir2: string
  const N = 20
  const covered = (d: TestDb, key: string) => d.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings WHERE model_key = ${key}`)!.n
  const rt = (key: string) => { const r = getIntelRuntime(db); r.setProviderForTests(createTestHashProvider(64, key)); r.pauseMs = 0; r.setSignalsForTests(() => sig()); return r }

  beforeAll(async () => {
    const h = await createTestApp('govq'); app = h.app; db = h.db; nodeId = h.localNodeId; dir = h.testDir; adminCookie = h.adminCookie
    memberCookie = (await createUser(db, app, 'ordinary-member')).cookie
    const lib = await createLocalLibrary(db, nodeId, 'L', join(dir, 'l'))
    seedItems(db, Array.from({ length: N }, (_, i) => ({ library: lib, title: `Title ${i}`, overview: `A story number ${i} about a harbour.` })))
    rebuildSearchIndex(db)
    const h2 = await createTestApp('govq-other'); app2 = h2.app; db2 = h2.db; dir2 = h2.testDir          // a second Home, never activated
  })
  afterAll(async () => {
    setVetoLayerForTests(db, null); getIntelRuntime(db).stop(); getIntelRuntime(db2).stop(); await app.close(); await app2.close()
    rmSync(dir, { recursive: true, force: true }); rmSync(dir2, { recursive: true, force: true })
  })
  beforeEach(() => { writeAdminSettings(db, { governorVeto: { enabled: false } }); setVetoLayerForTests(db, null); db.run(sql`DELETE FROM intel_embeddings`) })

  it('is OFF in every freshly created Home, and activating one Home does not activate another', () => {
    expect(readAdminSettings(db2).governorVeto.enabled).toBe(false)
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    expect(readAdminSettings(db).governorVeto.enabled).toBe(true)
    expect(readAdminSettings(db2).governorVeto.enabled).toBe(false)
    const f = scripted(() => pressured()); setVetoLayerForTests(db, new VetoLayer(f.sampler))
    const base = decide(DEFAULT_GOVERNOR, sig())
    expect(applyGovernorVeto(db, base, sig()).reason).toBe('pressure')
    expect(applyGovernorVeto(db2, base, sig())).toBe(base)                              // the other Home gets the baseline, untouched
    expect(vetoStatus(db2).enabled).toBe(false)
  })

  it('a baseline denial is never overridden, whatever the pressure layer says: playback, conversion, memory, extreme load', () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    setVetoLayerForTests(db, new VetoLayer(scripted(() => calm()).sampler))              // the layer sees a perfectly calm machine
    for (const s of [sig({ activeConversions: 1 }), sig({ availMemMb: 100 }), sig({ load1: 40 })]) {
      const base = decide(DEFAULT_GOVERNOR, s)
      expect(base.allowed).toBe(false)
      const out = applyGovernorVeto(db, base, s)
      expect(out.allowed).toBe(false); expect(out.reason).toBe(base.reason)
    }
  })

  it('mid-batch: a batch already running finishes, the next batch is refused when pressure arrives, and work resumes only after four calm readings', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    // reading 1 calm (first batch of 8 is embedded), then pressure, then calm again
    const f = scripted((n) => (n === 1 ? calm() : n <= 2 ? pressured() : calm()))
    setVetoLayerForTests(db, new VetoLayer(f.sampler))
    const r = rt('m-mid')
    await r.tick()
    expect(covered(db, 'm-mid')).toBe(8)                                                  // exactly one batch completed, none cut short
    expect(r.status().indexing.held).toBe('pressure')
    for (let i = 0; i < RELEASE_STREAK - 1; i++) { await r.tick(); expect(covered(db, 'm-mid')).toBe(8) }
    await r.tick()
    expect(covered(db, 'm-mid')).toBe(N)
    expect(r.status().indexing.held).toBe('ok')
  })

  it('restart: the setting persists, the in-memory hold does not; a restarted Home re-reads pressure at once and still vetoes immediately', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    const first = new VetoLayer(scripted(() => pressured()).sampler); setVetoLayerForTests(db, first)
    const base = decide(DEFAULT_GOVERNOR, sig())
    expect(applyGovernorVeto(db, base, sig()).allowed).toBe(false)
    expect(first.isHolding).toBe(true)
    // "restart": a brand new layer, no memory of the hold; the stored setting is read again from the database
    expect(readAdminSettings(db).governorVeto.enabled).toBe(true)
    const second = new VetoLayer(scripted(() => pressured()).sampler); setVetoLayerForTests(db, second)
    expect(second.isHolding).toBe(false)
    expect(applyGovernorVeto(db, base, sig())).toMatchObject({ allowed: false, reason: 'pressure' })   // first reading after restart: vetoed
    // and when the restart finds a calm machine, nothing is held back beyond the baseline
    setVetoLayerForTests(db, new VetoLayer(scripted(() => calm()).sampler))
    expect(applyGovernorVeto(db, base, sig()).allowed).toBe(true)
  })

  it('explicit disablement is an immediate rollback: the hold is dropped and indexing is exactly the baseline again', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    const f = scripted(() => pressured()); setVetoLayerForTests(db, new VetoLayer(f.sampler))
    const r = rt('m-roll')
    await r.tick(); expect(covered(db, 'm-roll')).toBe(0); expect(vetoStatus(db).holding).toBe(true)
    writeAdminSettings(db, { governorVeto: { enabled: false } })                          // the administrator switches it off
    const seen = f.calls()
    await r.tick()
    expect(covered(db, 'm-roll')).toBe(N); expect(r.status().indexing.held).toBe('ok')
    expect(f.calls()).toBe(seen)                                                          // while off the layer is not even consulted
    expect(vetoStatus(db)).toMatchObject({ enabled: false, holding: false })
    expect(vetoStatus(db).notes.join(' ')).toMatch(/switched off/)
  })

  it('administrators can see what the guard is doing and why; ordinary members cannot see it', async () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    setVetoLayerForTests(db, new VetoLayer(scripted(() => pressured()).sampler))
    applyGovernorVeto(db, decide(DEFAULT_GOVERNOR, sig()), sig())
    const a = await app.inject({ method: 'GET', url: '/api/v1/admin/governor', headers: { cookie: adminCookie } })
    expect(a.statusCode).toBe(200)
    const g = a.json().data?.governor ?? a.json().governor
    expect(g).toMatchObject({ enabled: true, holding: true, releaseNeeded: RELEASE_STREAK })
    expect(g.last.verdict.plain).toMatch(/busy|waits/i)
    const m = await app.inject({ method: 'GET', url: '/api/v1/admin/governor', headers: { cookie: memberCookie } })
    expect(m.statusCode).toBe(403)
    const anon = await app.inject({ method: 'GET', url: '/api/v1/admin/governor' })
    expect([401, 403]).toContain(anon.statusCode)
  })

  it('the existing load ceilings are untouched by activation (the layer adds vetoes, it never raises a ceiling)', () => {
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    setVetoLayerForTests(db, new VetoLayer(scripted(() => calm()).sampler))
    // 4 cores, low profile ceiling 0.5/core = 2.0: a load of 2.5 is refused by the baseline and stays refused
    const s = sig({ load1: 2.5 }); const base = decide(DEFAULT_GOVERNOR, s)
    expect(base.allowed).toBe(false)
    expect(applyGovernorVeto(db, base, s).allowed).toBe(false)
  })
})
