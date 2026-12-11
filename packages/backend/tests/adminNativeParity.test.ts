/**
 * Wave IX native summary parity. The phone and tablet read the same two admin routes as the web console. This test pins the exact
 * wire shape of those routes (identifiers and times normalised) in `docs/wave-ix/fixtures/health-v1.json`; the Kotlin test
 * `HomeHealthParityTest` decodes the same file and checks the words the phone shows against the web's. A change to either side
 * that breaks the shape fails one of the two tests. Set WAVE_IX_WRITE_FIXTURE=1 to regenerate the file deliberately.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname, resolve } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle } from '../src/services/admin/engine'

const FIXTURE = resolve(process.cwd(), '../../docs/wave-ix/fixtures/health-v1.json')
let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string, userCookie: string

beforeAll(async () => {
  const h = await createTestApp('adminnative')
  app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  userCookie = (await createUser(db, app, 'member1')).cookie
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g
function normalise(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(ISO, '<time>')
  if (Array.isArray(v)) return v.map(normalise)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, k === 'id' && typeof x === 'string' ? '<id>' : normalise(x)]))
  return v
}
const get = async (url: string, cookie = adminCookie) => app.inject({ method: 'GET', url, headers: { cookie } })

describe('native read-only health parity', () => {
  it('native calls are administrator-only and read-only (no write route is part of the native surface)', async () => {
    expect((await get('/api/v1/admin/health/summary', userCookie)).statusCode).toBe(403)
    expect((await get('/api/v1/admin/health/findings', userCookie)).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/health/summary' })).statusCode).toBe(401)
    const api = readFileSync(resolve(process.cwd(), '../../clients/android/core-data/src/main/kotlin/app/helix/data/HelixApi.kt'), 'utf8')
    const adminCalls = api.split('\n').filter((l) => l.includes('api/v1/admin'))
    expect(adminCalls).toHaveLength(2)
    for (const l of adminCalls) expect(l).toMatch(/http\.get\(/)
  })

  it('the summary and findings routes match the pinned wire shape, before and after the first check', async () => {
    const unknown = normalise((await get('/api/v1/admin/health/summary')).json().data)
    expect((unknown as { status: string }).status).toBe('unknown')

    const lib = await createLocalLibrary(db, nodeId, 'Films', `${dir}/lib-films`)
    const ids = seedItems(db, Array.from({ length: 600 }, (_, i) => ({ library: lib, title: `Item ${i}` })))
    const t = Date.now() - 30 * 3600_000
    for (const id of ids) db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, created_at, updated_at) VALUES (${crypto.randomUUID()}, ${id}, 'pending', 0, 3, ${t}, ${t})`)
    await runHealthCycle(makeContext(db, dir, nodeId, { now: () => new Date(), uptimeSec: () => 3600, busy: () => false }), { trigger: 'manual' })

    const summary = (await get('/api/v1/admin/health/summary')).json().data
    const findings = (await get('/api/v1/admin/health/findings?status=unresolved&limit=50')).json().data
    expect(summary.status).toBe('action')
    expect(findings.findings.length).toBeGreaterThan(0)
    // The native summary carries the same findings the web lists: no native-only counting.
    expect(summary.summary.unresolved).toBe(findings.total)
    const actual = { unknown, attention: normalise(summary), findings: normalise(findings) }
    if (process.env.WAVE_IX_WRITE_FIXTURE === '1') { mkdirSync(dirname(FIXTURE), { recursive: true }); writeFileSync(FIXTURE, JSON.stringify(actual, null, 2) + '\n') }
    const pinned = JSON.parse(readFileSync(FIXTURE, 'utf8'))
    // Shape and values, with the volatile parts (ids, times) normalised on both sides.
    expect(actual.unknown).toEqual(pinned.unknown)
    expect(Object.keys(actual.attention as object).sort()).toEqual(Object.keys(pinned.attention).sort())
    expect((actual.attention as { status: string }).status).toBe(pinned.attention.status)
    expect((actual.attention as { summary: unknown }).summary).toEqual(pinned.attention.summary)
    expect((actual.findings as { findings: Array<{ ruleId: string; severity: string; title: string }> }).findings.map((f) => [f.ruleId, f.severity, f.title])).toEqual(pinned.findings.findings.map((f: { ruleId: string; severity: string; title: string }) => [f.ruleId, f.severity, f.title]))
  })
})
