/**
 * Wave VIII-R bounded security review: regressions for the four areas reviewed in depth (theme classifier state,
 * intelligent-collection rule evaluation, administrator review actions; the Android adapter has its own Kotlin tests).
 *
 *  R-1  a catalogue edit must invalidate theme assertions immediately, not when a bounded warm-up reaches the item
 *  R-2  a review decision applies to exactly the relation it names (no cross-relation side effects), incl. 'similar'
 *  R-3  the administrator review queue does bounded, yielding work per request
 *  R-4  reviews are refused for item kinds the intelligence layer never serves
 *  R-5  assertion rebuild is atomic (all rows + marker, or none)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems, type SeedItem } from './helpers/intelFixtures'
import { rebuildSearchIndex, reindexMediaItem } from '../src/services/library/searchIndex'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'
import { makeScope } from '../src/services/intel/scope'
import { ensureAssertions, readAssertions } from '../src/services/intel/classifier'
import { evaluateIntelligent } from '../src/services/intel/intelligentCollections'
import { buildConstellation, warmScope, LIMITS, EFF } from '../src/services/intel/constellation'
import { rejectedRelations } from '../src/services/intel/reviews'

let app: TestApp
let db: TestDb
let localNodeId: string
let adminCookie: string
let testDir: string
let alice: { id: string; cookie: string }
let pub: string
const ids: Record<string, string> = {}
const post = (url: string, cookie: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { cookie }, payload: payload as object })
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const scope = () => makeScope([pub])

const ITEMS: Array<SeedItem & { id: string }> = [
  { id: 'r-g1', library: '', title: 'The Quiet House', year: 2011, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Rosa Quiroga', 'Elias Brandt'], overview: 'A widow learns to live with grief after the loss of her husband in a remote village.' },
  { id: 'r-g2', library: '', title: 'Lluvia de Marzo', year: 2016, genres: ['Comedy'], directors: ['Ivo Bren'], cast: ['Rosa Quiroga', 'Elias Brandt'], overview: 'Una viuda enfrenta el duelo tras el funeral de su esposo, entre humor y silencio.' },
  { id: 'r-g3', library: '', title: 'Second Winter', year: 2018, genres: ['Drama'], directors: ['Mara Linde'], overview: 'Mourning and grief follow a widow through a long winter.' },
  { id: 'r-h1', library: '', title: 'Night Vault', year: 2015, genres: ['Crime'], directors: ['Ivo Bren'], overview: 'A crew of thieves plans an impossible heist of a bank vault.' },
]

beforeAll(async () => {
  ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('intel-residual-security'))
  alice = await createUser(db, app, 'alice')
  pub = await createLocalLibrary(db, localNodeId, 'Public', join(testDir, 'pub'))
  await grant(db, pub, alice.id)
  seedItems(db, ITEMS.map((i) => ({ ...i, library: pub })))
  rebuildSearchIndex(db)
  writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
  getIntelRuntime(db).reconfigure()
  Object.assign(ids, { g1: 'r-g1', g2: 'r-g2', g3: 'r-g3', heist: 'r-h1' })
})
afterAll(async () => {
  getIntelRuntime(db).stop()
  await app.close()
  rmSync(testDir, { recursive: true, force: true })
})

describe('R-1 stale theme assertions after a catalogue edit', () => {
  it('an edited item leaves intelligent collections, readers and the theme list at once, before any warm-up reaches it', async () => {
    await warmScope(db, scope())
    const rules = { themes: ['grief'] }
    expect(evaluateIntelligent(db, scope(), alice.id, rules, 50, 0).ids).toContain(ids.g3)

    // The catalogue edit path: change the stored text, then notify the derived indexes (this is what the scanner/editor does).
    db.run(sql`UPDATE media_items SET overview = 'A baker opens a shop by the sea.' WHERE id = ${ids.g3}`)
    reindexMediaItem(db, ids.g3)

    // No warm-up has run. The old assertion row still physically exists, but nothing may serve it.
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_theme_assertions WHERE media_item_id = ${ids.g3}`)!.n).toBeGreaterThan(0)
    expect(evaluateIntelligent(db, scope(), alice.id, rules, 50, 0).ids).not.toContain(ids.g3)
    expect(readAssertions(db, [ids.g3])).toEqual([])
    expect(db.all(sql`SELECT * FROM ${EFF} e WHERE e.item = ${ids.g3}`)).toEqual([])

    // After the next warm-up it is classified against its CURRENT text (no grief).
    await warmScope(db, scope())
    expect(evaluateIntelligent(db, scope(), alice.id, rules, 50, 0).ids).not.toContain(ids.g3)
    expect(readAssertions(db, [ids.g3]).some((a) => a.themeId === 'grief')).toBe(false)
  })

  it('an administrator acceptance survives the edit (it is a decision, not a derivation)', async () => {
    await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: ids.g3, themeId: 'survival', decision: 'accepted' })
    db.run(sql`UPDATE media_items SET overview = 'Another quiet story.' WHERE id = ${ids.g3}`)
    reindexMediaItem(db, ids.g3)
    expect(readAssertions(db, [ids.g3]).find((a) => a.themeId === 'survival')?.provenance).toBe('admin')
    expect(evaluateIntelligent(db, scope(), alice.id, { themes: ['survival'] }, 50, 0).ids).toContain(ids.g3)
    await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: ids.g3, themeId: 'survival', decision: 'clear' })
  })
})

describe('R-2 a review applies to the relation it names', () => {
  it('rejecting "contrast" for a pair does not also remove the pair\'s "shared_theme", and vice versa', async () => {
    await warmScope(db, scope())
    const rel = async () => (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!.edges.filter((e) => e.to === ids.g2).map((e) => e.relation)
    const before = await rel()
    expect(before).toContain('contrast') // Drama vs Comedy over the same theme
    expect(before).toContain('collaboration')

    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'contrast', decision: 'rejected' })
    const afterContrast = await rel()
    expect(afterContrast).not.toContain('contrast')
    expect(afterContrast).not.toContain('shared_theme') // rejecting contrast must not turn it into a shared_theme claim
    expect(afterContrast).toContain('collaboration') // and must not remove an unrelated, verified relation
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'contrast', decision: 'clear' })

    // rejecting shared_theme leaves the contrast edge (a different claim) in place
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'shared_theme', decision: 'rejected' })
    expect(await rel()).toContain('contrast')
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'shared_theme', decision: 'clear' })
  })

  it('rejecting "collaboration" (cast) leaves "shared_creator" (crew) alone and vice versa', async () => {
    // g1 and g3 share a director; g1 and g2 share two cast members.
    const edges = async () => (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!.edges
    expect((await edges()).some((e) => e.to === ids.g3 && e.relation === 'shared_creator')).toBe(true)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g3, relation: 'collaboration', decision: 'rejected' })
    expect((await edges()).some((e) => e.to === ids.g3 && e.relation === 'shared_creator')).toBe(true)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g3, relation: 'collaboration', decision: 'clear' })
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'shared_creator', decision: 'rejected' })
    expect((await edges()).some((e) => e.to === ids.g2 && e.relation === 'collaboration')).toBe(true)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'shared_creator', decision: 'clear' })
  })

  it('a rejected "similar" relation is reported by rejectedRelations (so a similarity edge can be suppressed), unordered', async () => {
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g2, b: ids.g1, relation: 'similar', decision: 'rejected' })
    const set = rejectedRelations(db, ids.g1, [ids.g2, ids.g3])
    expect(set.has(`${ids.g2}:similar`)).toBe(true)
    expect(set.has(`${ids.g3}:similar`)).toBe(false)
    expect(set.has(`${ids.g2}:contrast`)).toBe(false)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.g2, relation: 'similar', decision: 'clear' })
    expect(rejectedRelations(db, ids.g1, [ids.g2]).size).toBe(0)
  })
})

describe('R-3 the review queue does bounded work per request', () => {
  it('derives at most one warm-up budget of assertions per call, reports what is left, and finishes over repeated calls', async () => {
    const N = LIMITS.warmBudget + 60
    const rows: SeedItem[] = Array.from({ length: N }, (_, i) => ({ id: `bulk-${i}`, library: pub, title: `Bulk ${i}`, overview: i % 2 ? 'A story of revenge and vengeance.' : 'A quiet day.' }))
    seedItems(db, rows)
    rebuildSearchIndex(db)
    const before = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_classified`)!.n
    const r1 = JSON.parse((await get('/api/v1/admin/intelligence/themes/review?theme=revenge', adminCookie)).body).data
    const after1 = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_classified`)!.n
    expect(after1 - before).toBeLessThanOrEqual(LIMITS.warmBudget)
    expect(r1.remaining).toBeGreaterThan(0)
    let remaining = r1.remaining
    for (let i = 0; i < 5 && remaining > 0; i++) remaining = JSON.parse((await get('/api/v1/admin/intelligence/themes/review?theme=revenge', adminCookie)).body).data.remaining
    expect(remaining).toBe(0)
    const done = JSON.parse((await get('/api/v1/admin/intelligence/themes/review?theme=revenge&limit=200', adminCookie)).body).data
    expect(done.rows.length).toBeGreaterThan(0)
    expect(done.rows.every((r: { themeId: string }) => r.themeId === 'revenge')).toBe(true)
  })
})

describe('R-4 reviews only for kinds the intelligence layer serves', () => {
  it('refuses a theme or edge review on an episode, season or unknown item', async () => {
    const now = new Date().toISOString()
    db.run(sql`INSERT INTO media_items (id, library_id, kind, title, created_at, updated_at, metadata_status) VALUES ('ep-1', ${pub}, 'episode', 'Pilot', ${now}, ${now}, 'matched')`)
    expect((await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: 'ep-1', themeId: 'grief', decision: 'accepted' })).statusCode).toBe(400)
    expect((await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: 'ep-1', b: ids.g1, relation: 'similar', decision: 'accepted' })).statusCode).toBe(400)
    expect((await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: 'nope', themeId: 'grief', decision: 'accepted' })).statusCode).toBe(400)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_theme_reviews WHERE media_item_id = 'ep-1'`)!.n).toBe(0)
    // malformed bodies never reach SQL as non-strings
    for (const bad of [{ mediaItemId: { x: 1 }, themeId: 'grief', decision: 'accepted' }, { mediaItemId: ids.g1, themeId: ['grief'], decision: 'accepted' }, { mediaItemId: ids.g1, themeId: 'grief', decision: 7 }]) {
      expect((await post('/api/v1/admin/intelligence/themes/review', adminCookie, bad)).statusCode, JSON.stringify(bad)).toBe(400)
    }
  })

  it('members cannot use any review route', async () => {
    expect((await post('/api/v1/admin/intelligence/relationships/review', alice.cookie, { a: ids.g1, b: ids.g2, relation: 'similar', decision: 'rejected' })).statusCode).toBeGreaterThanOrEqual(401)
    expect((await get('/api/v1/admin/intelligence/themes/review?theme=grief', alice.cookie)).statusCode).toBeGreaterThanOrEqual(401)
  })
})

describe('R-5 atomic rebuild', () => {
  it('a failure part-way through leaves neither a marker nor partial rows, so the item is simply stale and retried', () => {
    db.run(sql`DELETE FROM intel_classified WHERE media_item_id = ${ids.g1}`)
    db.run(sql`DELETE FROM intel_theme_assertions WHERE media_item_id = ${ids.g1}`)
    // Force the marker upsert to fail after the assertion rows were inserted.
    db.run(sql`CREATE TRIGGER fail_marker BEFORE INSERT ON intel_classified BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    try {
      expect(() => ensureAssertions(db, [ids.g1])).toThrow()
      expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_theme_assertions WHERE media_item_id = ${ids.g1}`)!.n).toBe(0)
    } finally {
      db.run(sql`DROP TRIGGER fail_marker`)
    }
    expect(ensureAssertions(db, [ids.g1]).rebuilt).toBe(1)
    expect(readAssertions(db, [ids.g1]).some((a) => a.themeId === 'grief')).toBe(true)
  })
})
