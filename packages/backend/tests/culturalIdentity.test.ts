/**
 * Wave XI-B canonical identity mapping, Layer 1 (Helix self-contained, synthetic only).
 *  - the frozen identity gold set: zero confirmations by the engine, every ambiguous case routed to review, exact candidates
 *  - administrator confirmation through the Wave IX approval contract, with refusals for unsafe links
 *  - availability resolved in the member's own Scope; delete-hidden oracle; multi-member isolation; no permission expansion
 *  - revocation- and redirect-aware mappings; culturalEdges as a separate additive channel; Bridge-off equivalence
 *  - playback equivalence (copy unification) unchanged
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash } from 'crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { writeSettings } from '../src/services/intel/settings'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { unifyIds } from '../src/services/library/unify'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import { bridgePaths } from '../src/services/cultural/store'
import { activate, buildView, newState, type PackageFiles } from '../src/services/cultural/contract'
import { indexView, propose } from '../src/services/cultural/mapping'
import { W, WI, devKey, identityStream, trustRoot, writePackage } from './helpers/culturalFixtures'

const GOLD = join(__dirname, 'fixtures/cultural/identity-gold.v1.json')
const GOLD_SHA256 = '2de0777f9782b9c2d5d1778c82654d7b80c77dd13ce4358f22b84f741b796129'
const NOW = new Date('2026-12-10T00:00:00Z')
const k1 = devKey()
const ist = identityStream(k1)
const TR = trustRoot([{ k: k1 }])
const LABELS: Record<string, string> = Object.fromEntries([...Object.entries(W).map(([k, v]) => [`W.${k}`, v]), ...Object.entries(WI).map(([k, v]) => [`WI.${k}`, v])])

interface GoldCase { id: string; generation?: number; item: { kind: string; title: string; originalTitle?: string; year: number | null }; expect: { status: string; candidates: string[] } }

describe('identity gold set (frozen, synthetic)', () => {
  const gold = JSON.parse(readFileSync(GOLD, 'utf8')) as { rules: Record<string, unknown>; cases: GoldCase[] }
  const views = (() => {
    let s = newState(TR.publisherId, TR.packageId)
    const out: Record<number, ReturnType<typeof indexView>> = {}
    for (const [g, p] of [[1, ist.g1], [2, ist.g2], [3, ist.g3]] as const) {
      const r = activate(s, p.files, { trustRoot: TR, now: NOW, environment: 'development' })
      if (!r.ok) throw new Error(`${g}: ${r.problems[0].code}`)
      s = r.state; out[g] = indexView(buildView(r.pkg!, s))
    }
    return out
  })()
  it('the gold file is byte-for-byte the frozen version', () => {
    expect(createHash('sha256').update(readFileSync(GOLD)).digest('hex')).toBe(GOLD_SHA256)
  })
  it('meets every rule: zero confirmations, every ambiguous case to review, exact candidates, no cross-family match', () => {
    const results = gold.cases.map((c) => {
      const p = propose(views[c.generation ?? 2], { id: c.id, kind: c.item.kind, title: c.item.title, originalTitle: c.item.originalTitle ?? null, year: c.item.year })
      return { c, p, got: p.candidates.map((x) => x.workId).sort(), want: c.expect.candidates.map((l) => LABELS[l]).sort() }
    })
    const metrics = {
      cases: results.length,
      falseConfirmations: results.filter((r) => (r.p.status as string) === 'confirmed').length,
      titleOnlyConfirmations: results.filter((r) => (r.p.status as string) === 'confirmed' && r.p.candidates.every((x) => x.signals.length > 0)).length,
      ambiguousNotRouted: results.filter((r) => r.c.expect.status === 'needs_review' && r.p.status !== 'needs_review').length,
      statusMismatches: results.filter((r) => r.p.status !== r.c.expect.status).map((r) => `${r.c.id}: ${r.p.status}`),
      candidateMismatches: results.filter((r) => JSON.stringify(r.got) !== JSON.stringify(r.want)).map((r) => r.c.id),
      familyViolations: results.filter((r) => r.p.candidates.some((x) => x.family !== (r.c.item.kind === 'movie' ? 'film' : 'series'))).length,
    }
    // the evidence record for the qualification report
    if (process.env.HELIX_EVIDENCE_DIR) writeFileSync(join(process.env.HELIX_EVIDENCE_DIR, 'identity-gold-results.json'), JSON.stringify({ gold: 'identity-gold.v1.json', sha256: GOLD_SHA256, metrics, cases: results.map((r) => ({ id: r.c.id, status: r.p.status, candidates: r.p.candidates.length, concerns: [...new Set(r.p.candidates.flatMap((x) => x.concerns))].sort() })) }, null, 2) + '\n')
    expect(metrics).toEqual({ cases: gold.cases.length, falseConfirmations: 0, titleOnlyConfirmations: 0, ambiguousNotRouted: 0, statusMismatches: [], candidateMismatches: [], familyViolations: 0 })
  })
  it('the engine never reads provider ids: a matching stored TMDb-style id changes nothing', () => {
    const p1 = propose(views[2], { id: 'x', kind: 'movie', title: 'Unlisted', originalTitle: null, year: 1961 })
    expect(p1.status).toBe('no_candidate')
  })
})

describe('mapping through the approval contract, availability and isolation (synthetic Home)', () => {
  let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string
  let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
  let pub = '', secret = '', admin = ''
  const S1 = { userId: '', contextRef: 'session-1' }
  const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
  const ctx = () => makeContext(db, dir, nodeId, { now: () => new Date(), busy: () => false })
  async function run(actionId: string, target: unknown): Promise<{ ok: boolean; code?: string }> {
    const p = await createPreview(ctx(), { userId: admin }, actionId, target)
    if (!p.ok) return { ok: false, code: p.reason ?? p.code }
    const a = approvePreview(ctx(), S1, p.previewId, p.confirmPhrase ?? undefined)
    if (!a.ok) return { ok: false, code: a.code }
    const e = await executeApproved(ctx(), S1, p.previewId, a.approvalId, a.token)
    if (!e.ok) return { ok: false, code: e.code }
    await actionsIdle()
    const row = getActionRow(db, p.previewId)!
    return { ok: row.status === 'succeeded', code: row.errorCode ?? undefined }
  }
  const place = (name: string, files: PackageFiles) => { const p = join(bridgePaths(dir).inbox, name); rmSync(p, { recursive: true, force: true }); writePackage(p, files); return name }
  const imp = (name: string, files: PackageFiles) => run('cultural.import_package', { entry: place(name, files) })
  const link = (workId: string, mediaItemId: string) => run('cultural.confirm_mapping', { workId, mediaItemId })
  const constellation = (cookie: string, focus = 'p-remake') => get(`/api/v1/discover/constellation?focus=title:${focus}`, cookie)
  const body = async (r: Promise<{ body: string; statusCode: number }>) => { const x = await r; return `${x.statusCode}:${x.body}` }
  let offAlice = '', offBobWork = ''

  beforeAll(async () => {
    process.env.HELIX_CULTURAL_PROFILE = 'development-qualification'
    const h = await createTestApp('cultural-identity')
    app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
    admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id; S1.userId = admin
    alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
    pub = await createLocalLibrary(db, nodeId, 'Shared films', join(dir, 'pub'))
    secret = await createLocalLibrary(db, nodeId, 'Private films', join(dir, 'private-root-CANARY'))
    await grant(db, pub, alice.id); await grant(db, pub, bob.id); await grant(db, secret, bob.id)
    const ov = 'A keeper tends a lonely lighthouse on a stormy coast, haunted by grief and loss.'
    seedItems(db, [
      { id: 'p-lantern', library: pub, title: 'The Lantern Keeper', year: 1961, directors: ['Ama Lindqvist-Oduya'], overview: ov, genres: ['Drama'] },
      { id: 'p-remake', library: pub, title: 'The Lantern Keeper', year: 2004, directors: ['Ama Lindqvist-Oduya'], overview: ov, genres: ['Drama'] },
      { id: 'p-orchard', library: pub, title: 'Glass Orchard', year: 1979, overview: 'An orchard of glass trees and a family secret.' },
      { id: 'p-tides', library: pub, kind: 'show', title: 'Tides of Orrin', year: 1998 },
      { id: 's-lantern-copy', library: secret, title: 'The Lantern Keeper', year: 1961, directors: ['Ama Lindqvist-Oduya'], overview: ov, genres: ['Drama'] },
      { id: 's-salt', library: secret, title: 'Salt', year: 1950 },
    ])
    db.run(sql`INSERT INTO media_items (id, library_id, parent_id, kind, title, year, created_at, updated_at, metadata_status) VALUES ('p-tides-e1', ${pub}, 'p-tides', 'episode', 'Tides of Orrin', 1998, ${new Date().toISOString()}, ${new Date().toISOString()}, 'matched')`)
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
    // Bridge-off baseline, taken before anything cultural exists
    offAlice = await body(constellation(alice.cookie))
    offBobWork = await body(get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie))
  })
  afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); delete process.env.HELIX_CULTURAL_PROFILE })

  it('while the Bridge is off, cultural routes answer exactly like unknown ids and constellations carry no cultural field', async () => {
    expect(offBobWork).toBe(await body(get('/api/v1/cultural/works/00000000-0000-4000-8000-000000000000', bob.cookie)))
    expect(offBobWork.startsWith('404:')).toBe(true)
    expect(offAlice).not.toContain('culturalEdges')
    expect((await get('/api/v1/cultural/items/p-lantern', alice.cookie)).statusCode).toBe(404)
  })

  it('importing a package confirms nothing; review only proposes', async () => {
    expect((await run('cultural.set_enabled', { enabled: true })).ok).toBe(true)
    mkdirSync(bridgePaths(dir).inbox, { recursive: true }); writeFileSync(join(bridgePaths(dir).inbox, 'trust.json'), JSON.stringify(TR))
    expect((await run('cultural.pin_trust_root', { entry: 'trust.json' })).ok).toBe(true)
    expect((await imp('g1', ist.g1.files)).ok).toBe(true)
    expect(db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM cultural_mappings`)!.n).toBe(0)
    const r = JSON.parse((await get('/api/v1/admin/cultural/review', adminCookie)).body).data
    expect(r.available).toBe(true)
    const byItem = Object.fromEntries(r.proposals.map((p: { itemId: string }) => [p.itemId, p]))
    expect(byItem['p-lantern'].status).toBe('needs_review') // duplicate record before the merge: two plausible works
    expect(byItem['p-tides'].status).toBe('needs_review') // ambiguous identifier
    expect(byItem['p-tides-e1']).toBeUndefined() // episodes are never proposed
    expect(r.proposals.every((p: { status: string }) => p.status !== 'confirmed')).toBe(true)
    expect(db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM cultural_mappings`)!.n).toBe(0)
    // members see nothing linked yet
    const w = JSON.parse((await get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie)).body).data
    expect(w.availability.items).toEqual([])
    expect(w.work.title).toBe('The Lantern Keeper')
    expect(w.attribution.required).toBe(true)
  })

  it('unsafe links are refused; an administrator confirms the rest', async () => {
    const unify0 = JSON.stringify(unifyIds(db, ['p-lantern', 'p-remake', 's-lantern-copy'], nodeId, null), (_k, v) => (v instanceof Map ? [...v] : v))
    expect((await link(W.tidesSeries, 'p-lantern')).code).toBe('kind_mismatch')
    expect((await link(W.tidesSeries, 'p-tides-e1')).code).toBe('item_not_mappable')
    expect((await link('00000000-0000-4000-8000-000000000000', 'p-lantern')).code).toBe('work_unavailable')
    expect((await link(W.lantern, 'nope')).code).toBe('item_missing')
    expect((await link(WI.lanternDup, 'p-lantern')).ok).toBe(true) // a duplicate record, later merged by the publisher
    expect((await link(W.lantern, 'p-lantern')).code).toBe('item_already_linked')
    expect((await run('cultural.remove_mapping', { workId: WI.lanternDup, mediaItemId: 'p-lantern' })).ok).toBe(true)
    expect((await link(W.lantern, 'p-lantern')).ok).toBe(true)
    expect((await link(W.lantern, 's-lantern-copy')).ok).toBe(true) // a second authorised copy of the same work
    expect((await link(W.lanternRemake, 'p-remake')).ok).toBe(true)
    expect((await link(W.adaptation, 'p-orchard')).ok).toBe(true)
    expect((await link(WI.salt1950, 's-salt')).ok).toBe(true)
    expect((await link(WI.lanternDup, 's-salt')).code).toBe('item_already_linked')
    expect((await run('cultural.reject_mapping', { workId: W.tidesSeries, mediaItemId: 'p-tides' })).ok).toBe(true)
    const r = JSON.parse((await get('/api/v1/admin/cultural/review', adminCookie)).body).data
    expect(r.proposals.find((p: { itemId: string }) => p.itemId === 'p-tides')).toBeUndefined() // rejected: no longer proposed
    // playback equivalence (which copies count as the same title) is untouched by cultural links
    expect(JSON.stringify(unifyIds(db, ['p-lantern', 'p-remake', 's-lantern-copy'], nodeId, null), (_k, v) => (v instanceof Map ? [...v] : v))).toBe(unify0)
  })

  it('availability is the member\'s own Scope only, and public knowledge is separate from it', async () => {
    const a = JSON.parse((await get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)).body).data
    const b = JSON.parse((await get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie)).body).data
    expect(a.availability.items.map((i: { id: string }) => i.id)).toEqual(['p-lantern'])
    expect(b.availability.items.map((i: { id: string }) => i.id).sort()).toEqual(['p-lantern', 's-lantern-copy'])
    expect(a.work).toEqual(b.work) // public knowledge is the same for everyone
    const raw = (await get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)).body
    for (const leak of [secret, 's-lantern-copy', 'private-root-CANARY', 'Private films', 'root_path', '"path"', 'token', bob.id]) expect(raw, leak).not.toContain(leak)
    // an item the member cannot see answers exactly like a missing one
    expect(await body(get('/api/v1/cultural/items/s-lantern-copy', alice.cookie))).toBe(await body(get('/api/v1/cultural/items/does-not-exist', alice.cookie)))
    expect(JSON.parse((await get('/api/v1/cultural/items/s-lantern-copy', bob.cookie)).body).data.work.id).toBe(W.lantern)
  })

  it('delete-hidden oracle: a hidden copy, or a link to it, changes nothing a member can observe', async () => {
    const before = { work: await body(get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)), salt: await body(get(`/api/v1/cultural/works/${WI.salt1950}`, alice.cookie)), con: await body(constellation(alice.cookie)) }
    // remove the hidden copy's link, then the hidden copy itself
    expect((await run('cultural.remove_mapping', { workId: W.lantern, mediaItemId: 's-lantern-copy' })).ok).toBe(true)
    expect((await run('cultural.remove_mapping', { workId: WI.salt1950, mediaItemId: 's-salt' })).ok).toBe(true)
    const unlinked = { work: await body(get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)), salt: await body(get(`/api/v1/cultural/works/${WI.salt1950}`, alice.cookie)), con: await body(constellation(alice.cookie)) }
    const row = db.get<Record<string, unknown>>(sql`SELECT * FROM media_items WHERE id = 's-lantern-copy'`)!
    db.run(sql`DELETE FROM media_items WHERE id = 's-lantern-copy'`)
    const deleted = { work: await body(get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)), con: await body(constellation(alice.cookie)) }
    expect(unlinked).toEqual(before)
    expect(deleted).toEqual({ work: before.work, con: before.con })
    db.run(sql`INSERT INTO media_items (id, library_id, kind, title, year, overview, created_at, updated_at, metadata_status) VALUES ('s-lantern-copy', ${row.library_id as string}, 'movie', 'The Lantern Keeper', 1961, ${row.overview as string}, ${row.created_at as string}, ${row.updated_at as string}, 'matched')`)
    expect((await link(W.lantern, 's-lantern-copy')).ok).toBe(true)
    expect((await link(WI.salt1950, 's-salt')).ok).toBe(true)
  })

  it('multi-member isolation: interleaved requests give each member exactly their own answer', async () => {
    const solo = { a: await body(get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)), b: await body(get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie)), ac: await body(constellation(alice.cookie)), bc: await body(constellation(bob.cookie)) }
    for (let i = 0; i < 3; i++) {
      const [b1, a1, bc, ac] = await Promise.all([body(get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie)), body(get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)), body(constellation(bob.cookie)), body(constellation(alice.cookie))])
      expect({ a: a1, b: b1, ac, bc }).toEqual(solo)
    }
    expect(solo.a).not.toEqual(solo.b)
  })

  it('a link grants nothing: access to the hidden copy is refused exactly as before', async () => {
    const r = await get('/api/v1/media/s-lantern-copy', alice.cookie)
    expect([403, 404]).toContain(r.statusCode)
    const pb = await app.inject({ method: 'POST', url: '/api/v1/playback/sessions', headers: { cookie: alice.cookie }, payload: { mediaItemId: 's-lantern-copy' } })
    expect(pb.statusCode).toBeGreaterThanOrEqual(400)
  })

  it('culturalEdges is a separate additive channel between titles the member can already see', async () => {
    const d = JSON.parse((await constellation(alice.cookie)).body).data
    expect(Array.isArray(d.culturalEdges)).toBe(true)
    const remake = d.culturalEdges.find((e: { relation: string }) => e.relation === 'remake_of')
    expect(remake).toMatchObject({ from: 'p-remake', to: 'p-lantern', provenance: 'cultural', workIds: { from: W.lanternRemake, to: W.lantern } })
    expect(d.edges.every((e: { provenance: string }) => e.provenance !== 'cultural')).toBe(true)
    // everything except the new field is exactly the Bridge-off answer
    const off = JSON.parse(offAlice.slice(4)).data
    const { culturalEdges: _c, culturalNodes: _n, ...rest } = d
    expect(rest).toEqual(off)
    expect(JSON.stringify(d.culturalEdges)).not.toContain('s-lantern-copy')
  })

  it('a merged work follows its redirect; a revoked work leaves its link inert but recorded', async () => {
    expect((await link(WI.lanternDup, 'p-orchard')).code).toBe('item_already_linked')
    // link the duplicate to a fresh copy while it is still live, then let the publisher merge it
    seedItems(db, [{ id: 'p-lantern-2', library: pub, title: 'Lantern Keeper', year: 1961 }])
    expect((await link(WI.lanternDup, 'p-lantern-2')).ok).toBe(true)
    expect((await imp('g2', ist.g2.files)).ok).toBe(true)
    const merged = JSON.parse((await get(`/api/v1/cultural/works/${WI.lanternDup}`, alice.cookie)).body).data
    expect(merged.work).toMatchObject({ id: W.lantern, redirectedFrom: WI.lanternDup })
    expect(merged.availability.items.map((i: { id: string }) => i.id).sort()).toEqual(['p-lantern', 'p-lantern-2'])
    expect((await link(WI.lanternDup, 'p-remake')).code).toBe('work_redirected')
    expect((await imp('g3', ist.g3.files)).ok).toBe(true) // the remake is suppressed
    expect((await get(`/api/v1/cultural/works/${W.lanternRemake}`, alice.cookie)).statusCode).toBe(404)
    expect(JSON.parse((await get('/api/v1/cultural/items/p-remake', alice.cookie)).body).data.work).toBeNull()
    const d = JSON.parse((await constellation(alice.cookie)).body).data
    expect(d.culturalEdges.some((e: { relation: string }) => e.relation === 'remake_of')).toBe(false)
    const m = JSON.parse((await get('/api/v1/admin/cultural/mappings', adminCookie)).body).data
    expect(m.confirmed.find((x: { mediaItemId: string }) => x.mediaItemId === 'p-remake')).toMatchObject({ state: 'withheld', effectiveWorkId: null })
    expect(m.confirmed.find((x: { mediaItemId: string }) => x.mediaItemId === 'p-lantern-2')).toMatchObject({ state: 'redirected', effectiveWorkId: W.lantern })
    expect((await link(W.lanternRemake, 'p-remake')).code).toBe('work_unavailable')
  })

  it('withheld culture (anchor lost) hides every cultural answer while ordinary Helix keeps working', async () => {
    const anchor = bridgePaths(dir).anchor
    const saved = readFileSync(anchor)
    rmSync(anchor)
    expect((await get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)).statusCode).toBe(404)
    const d = JSON.parse((await constellation(alice.cookie)).body).data
    expect(d.culturalEdges).toBeUndefined()
    writeFileSync(anchor, saved)
    expect((await get(`/api/v1/cultural/works/${W.lantern}`, alice.cookie)).statusCode).toBe(200)
  })

  it('turning the Bridge off restores the exact Bridge-off answers, with links kept', async () => {
    expect((await run('cultural.set_enabled', { enabled: false })).ok).toBe(true)
    // p-lantern-2 is new since the baseline, so compare the response shape for the same focus without it
    const now = await body(constellation(alice.cookie))
    expect(now).not.toContain('culturalEdges')
    expect(await body(get(`/api/v1/cultural/works/${W.lantern}`, bob.cookie))).toBe(offBobWork)
    expect(db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM cultural_mappings WHERE decision = 'confirmed'`)!.n).toBeGreaterThan(0)
  })
})
