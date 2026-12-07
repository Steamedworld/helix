/**
 * Wave VIII Phase 5 — Local Intelligence Engine: resource governor (hardware profiles, indexing window, playback and load
 * protection), resumable indexing, dual-index activation and rollback, admin routes. No model is downloaded or used.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { getIntelRuntime, keyOf } from '../src/services/intel/runtime'
import { writeSettings, readSettings, validateSettings, SettingsError } from '../src/services/intel/settings'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'
import { decide, inWindow, validateGovernor, HARDWARE_PROFILES, DEFAULT_GOVERNOR, type Signals } from '../src/services/intel/governor'
import { MODEL_PROFILES } from '../src/services/intel/providers/modelProfiles'

const sig = (o: Partial<Signals> = {}): Signals => ({ now: new Date('2026-12-06T15:00:00Z'), load1: 0.1, cores: 4, activeConversions: 0, ...o })

describe('resource governor (pure)', () => {
  it('defaults to the low profile sized from the measured 4-core CPU', () => {
    expect(DEFAULT_GOVERNOR.profile).toBe('low')
    expect(HARDWARE_PROFILES.low.basis).toMatch(/i5-7500T/)
    expect(HARDWARE_PROFILES.low.batch).toBeLessThan(HARDWARE_PROFILES.high.batch)
  })
  it('runs when idle, holds for playback and for load above the profile ceiling', () => {
    expect(decide(DEFAULT_GOVERNOR, sig()).allowed).toBe(true)
    expect(decide(DEFAULT_GOVERNOR, sig({ activeConversions: 1 }))).toMatchObject({ allowed: false, reason: 'playback' })
    expect(decide(DEFAULT_GOVERNOR, sig({ load1: 2.5 }))).toMatchObject({ allowed: false, reason: 'load' })
    expect(decide(DEFAULT_GOVERNOR, sig({ load1: 1.9 })).allowed).toBe(true)
    expect(decide({ ...DEFAULT_GOVERNOR, pauseWhenBusy: false }, sig({ activeConversions: 3, load1: 20 })).allowed).toBe(true)
  })
  it('holds for low memory under EVERY policy: inside the window, and with pauseWhenBusy off (VIII-R)', () => {
    const low = HARDWARE_PROFILES.low.minAvailMemMb
    expect(decide(DEFAULT_GOVERNOR, sig({ availMemMb: low - 1 }))).toMatchObject({ allowed: false, reason: 'memory' })
    expect(decide(DEFAULT_GOVERNOR, sig({ availMemMb: low })).allowed).toBe(true)
    expect(decide(DEFAULT_GOVERNOR, sig()).allowed).toBe(true) // unknown memory does not hold
    const night = { startMin: 0, endMin: 1439, utcOffsetMin: 0 }
    expect(decide({ ...DEFAULT_GOVERNOR, indexingWindow: night }, sig({ availMemMb: 10 }))).toMatchObject({ allowed: false, reason: 'memory' })
    expect(decide({ ...DEFAULT_GOVERNOR, pauseWhenBusy: false }, sig({ availMemMb: 10 }))).toMatchObject({ allowed: false, reason: 'memory' })
    // playback outranks memory in the report, and the window never overrides the load ceiling
    expect(decide(DEFAULT_GOVERNOR, sig({ availMemMb: 10, activeConversions: 1 })).reason).toBe('playback')
    expect(decide({ ...DEFAULT_GOVERNOR, indexingWindow: night }, sig({ load1: 9 }))).toMatchObject({ allowed: false, reason: 'load' })
  })
  it('honours an indexing window, including one that wraps midnight and a timezone offset', () => {
    const night = { startMin: 22 * 60, endMin: 6 * 60, utcOffsetMin: -300 } // 22:00-06:00 New York
    expect(inWindow(night, new Date('2026-12-07T04:00:00Z'))).toBe(true) // 23:00 local
    expect(inWindow(night, new Date('2026-12-06T15:00:00Z'))).toBe(false) // 10:00 local
    expect(decide({ ...DEFAULT_GOVERNOR, indexingWindow: night }, sig())).toMatchObject({ allowed: false, reason: 'outside_window' })
  })
  it('rejects malformed governor settings', () => {
    for (const bad of [{ profile: 'huge' }, { x: 1 }, { indexingWindow: { startMin: 5, endMin: 5, utcOffsetMin: 0 } }, { indexingWindow: { startMin: -1, endMin: 5, utcOffsetMin: 0 } }, { pauseWhenBusy: 'yes' }, 'low']) expect(() => validateGovernor(bad)).toThrow()
    expect(() => validateSettings({ enabled: true, governor: { profile: 'nope' } })).toThrow(SettingsError)
  })
})

describe('engine runtime', () => {
  let app: TestApp, db: TestDb, localNodeId: string, adminCookie: string, testDir: string
  const prof = Object.keys(MODEL_PROFILES)[0]
  const emb = (model: string) => ({ profile: prof, endpoint: 'http://127.0.0.1:9', model, lanApproval: null })
  const N = 40
  const covered = (key: string) => db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings WHERE model_key = ${key}`)!.n
  const post = (url: string, payload?: unknown) => app.inject({ method: 'POST', url, headers: { cookie: adminCookie }, ...(payload ? { payload: payload as object } : {}) })

  beforeAll(async () => {
    ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('intel-engine'))
    const lib = await createLocalLibrary(db, localNodeId, 'L', join(testDir, 'l'))
    seedItems(db, Array.from({ length: N }, (_, i) => ({ library: lib, title: `Title ${i}`, overview: `A story number ${i} about a lighthouse keeper.` })))
    rebuildSearchIndex(db)
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  it('indexing holds for playback, resumes, and reports why it is held', async () => {
    const rt = getIntelRuntime(db)
    rt.setProviderForTests(createTestHashProvider(64, 'm-play'))
    rt.pauseMs = 0
    let busy = 1
    rt.setSignalsForTests(() => sig({ activeConversions: busy }))
    await rt.tick()
    expect(covered('m-play')).toBe(0)
    expect(rt.status().indexing.held).toBe('playback')
    busy = 0
    await rt.tick()
    expect(covered('m-play')).toBe(N)
    expect(rt.status().indexing.held).toBe('ok')
  })

  it('a hold that arrives MID-BATCH lets that one batch finish (no active cancellation) and starts no further batch (VIII-R)', async () => {
    const rt = getIntelRuntime(db)
    const base = createTestHashProvider(64, 'm-mid')
    let calls = 0, release!: () => void, started!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const inFlight = new Promise<void>((r) => { started = r })
    rt.setProviderForTests({ ...base, embedDocuments: async (t, s) => { calls++; started(); await gate; return base.embedDocuments(t, s) } })
    rt.stop(); rt.pauseMs = 0
    let busy = 0
    rt.setSignalsForTests(() => sig({ activeConversions: busy }))
    const tick = rt.tick()
    await inFlight
    busy = 1                       // playback begins while the batch is running
    const t0 = Date.now()
    release()                      // the provider finishes its batch
    await tick
    expect(calls).toBe(1)          // exactly one batch ran; the hold was seen before the next one
    expect(covered('m-mid')).toBe(HARDWARE_PROFILES.low.batch)   // the in-flight batch was kept, not cancelled
    expect(rt.status().indexing.held).toBe('playback')
    expect(Date.now() - t0).toBeLessThan(2000)
    busy = 0
    rt.setProviderForTests(createTestHashProvider(64, 'm-mid'))  // later runs resume where it stopped
    rt.pauseMs = 0
    await rt.tick()
    expect(covered('m-mid')).toBe(N)
  })

  it('outside the indexing window nothing is embedded; inside it everything resumes where it stopped', async () => {
    const rt = getIntelRuntime(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1, governor: { ...DEFAULT_GOVERNOR, indexingWindow: { startMin: 0, endMin: 1, utcOffsetMin: 0 } } })
    rt.setProviderForTests(createTestHashProvider(64, 'm-window'))
    rt.settings = { ...rt.settings, governor: { ...DEFAULT_GOVERNOR, indexingWindow: { startMin: 0, endMin: 1, utcOffsetMin: 0 } } }
    rt.pauseMs = 0
    rt.setSignalsForTests(() => sig({ now: new Date('2026-12-06T15:00:00Z') }))
    await rt.tick()
    expect(covered('m-window')).toBe(0)
    expect(rt.status().indexing.held).toBe('outside_window')
    rt.setSignalsForTests(() => sig({ now: new Date('2026-12-06T00:00:30Z') }))
    await rt.tick()
    expect(covered('m-window')).toBe(N)
  })

  it('dual index: a candidate builds beside the active model, is refused until complete, activates, and rolls back', async () => {
    const a = emb('model-a'), b = emb('model-b')
    writeSettings(db, { enabled: true, embedding: a, semanticWeight: 1, candidate: b })
    const rt = getIntelRuntime(db)
    rt.reconfigure(); rt.stop()
    const ka = keyOf(a), kb = keyOf(b)
    rt.provider = createTestHashProvider(64, ka); rt.candidate = createTestHashProvider(64, kb)
    rt.pauseMs = 0
    rt.setSignalsForTests(() => sig())
    expect(rt.activateCandidate()).toEqual({ ok: false, reason: 'not_ready' })
    await rt.tick()
    expect(covered(ka)).toBe(N); expect(covered(kb)).toBe(N)
    expect(rt.status().candidate?.ready).toBe(true)
    expect((await post('/api/v1/admin/intelligence/candidate/activate')).statusCode).toBe(200)
    const after = readSettings(db)
    expect(after.embedding?.model).toBe('model-b'); expect(after.previous?.model).toBe('model-a'); expect(after.candidate).toBeNull()
    // the old index is still there, so rollback is possible and immediate
    expect(rt.status().previous?.rollbackPossible).toBe(true)
    expect((await post('/api/v1/admin/intelligence/rollback')).statusCode).toBe(200)
    expect(readSettings(db).embedding?.model).toBe('model-a')
    expect(covered(ka)).toBe(N)
  })

  it('refuses activation or rollback when there is nothing to activate or roll back to', async () => {
    writeSettings(db, { enabled: true, embedding: emb('model-a'), semanticWeight: 1 })
    getIntelRuntime(db).reconfigure(); getIntelRuntime(db).stop()
    expect((await post('/api/v1/admin/intelligence/candidate/activate')).statusCode).toBe(409)
    expect((await post('/api/v1/admin/intelligence/rollback')).statusCode).toBe(409)
  })

  it('prunes only models that are neither active, candidate nor previous', async () => {
    const rt = getIntelRuntime(db)
    writeSettings(db, { enabled: true, embedding: emb('model-a'), semanticWeight: 1 })
    rt.reconfigure(); rt.stop()
    rt.provider = createTestHashProvider(64, keyOf(emb('model-a')))
    const r = JSON.parse((await post('/api/v1/admin/intelligence/models/prune')).body).data
    expect(r.removed).toBeGreaterThan(0)
    expect(covered('m-play')).toBe(0)
    expect(covered(keyOf(emb('model-a')))).toBe(N)
  })

  it('routes are administrator-only, expose profiles, and offer no download', async () => {
    const me = await app.inject({ method: 'GET', url: '/api/v1/admin/intelligence/hardware-profiles', headers: { cookie: adminCookie } })
    expect(JSON.parse(me.body).data.recommended).toBe('low')
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/intelligence/hardware-profiles' })).statusCode).toBe(401)
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/admin/intelligence/settings', headers: { cookie: adminCookie }, payload: { enabled: true, governor: { profile: 'x' } } })
    expect(bad.statusCode).toBe(400)
    for (const u of ['/api/v1/admin/intelligence/download', '/api/v1/admin/intelligence/models/install']) expect((await post(u)).statusCode).toBe(404)
  })
})
