/**
 * Wave XI-C..F member experiences, Layer 1 (Helix self-contained, synthetic only).
 *  - XI-C Pathways: three availability states from the member's own Scope, next stop from their own watch state, save as an
 *    ordinary collection holding only their titles
 *  - XI-D Cultural Context and the published-relationship layer (public works outside the libraries as plain nodes)
 *  - XI-E Curator: published reasons added to picks already made, never re-ranking, removed by the member's switch
 *  - XI-F related works in other families and the outbound link (no Helix identifiers, never fetched)
 *  - delete-hidden oracle, multi-member isolation, revocation, rights-blocked fields, no egress, Bridge-off equivalence
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { writeSettings } from '../src/services/intel/settings'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import { bridgePaths } from '../src/services/cultural/store'
import type { PackageFiles } from '../src/services/cultural/contract'
import { E, EX, OUTBOUND_URL, PX, W, WI, WX, devKey, experienceStream, trustRoot, writePackage } from './helpers/culturalFixtures'

const k1 = devKey()
const xs = experienceStream(k1)
const TR = trustRoot([{ k: k1 }])
const UNKNOWN = '00000000-0000-4000-8000-000000000000'

describe('Wave XI-C..F member experiences (synthetic Home)', () => {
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
  const imp = (name: string, files: PackageFiles) => { const p = join(bridgePaths(dir).inbox, name); rmSync(p, { recursive: true, force: true }); writePackage(p, files); return run('cultural.import_package', { entry: name }) }
  const link = (workId: string, mediaItemId: string) => run('cultural.confirm_mapping', { workId, mediaItemId })
  const body = async (r: Promise<{ body: string; statusCode: number }>) => { const x = await r; return `${x.statusCode}:${x.body}` }
  const data = async (url: string, cookie: string) => { const r = await get(url, cookie); expect(r.statusCode, url).toBe(200); return JSON.parse(r.body).data }
  const pathway = (cookie: string, id = PX.lamp) => data(`/api/v1/cultural/pathways/${id}`, cookie)
  const constellation = (cookie: string) => get('/api/v1/discover/constellation?focus=title:p-lantern', cookie)
  const memberUrls = () => ['/api/v1/cultural/status', '/api/v1/cultural/pathways', `/api/v1/cultural/pathways/${PX.lamp}`, '/api/v1/cultural/items/p-lantern/context', `/api/v1/cultural/entities/${EX.era}`, '/api/v1/cultural/preferences']
  const off: Record<string, string> = {}

  beforeAll(async () => {
    process.env.HELIX_CULTURAL_PROFILE = 'development-qualification'
    const h = await createTestApp('cultural-experience')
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
      { id: 'p-orchard', library: pub, title: 'Glass Orchard', year: 1979, overview: 'An orchard of glass trees and a family secret.', genres: ['Drama'] },
      { id: 's-salt', library: secret, title: 'Salt', year: 1950, genres: ['Drama'] },
      { id: 's-outside', library: secret, title: 'Harbour of Lamps', year: 1966, genres: ['Drama'] },
    ])
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
    for (const u of memberUrls()) off[u] = await body(get(u, alice.cookie))
    off.unknown = await body(get(`/api/v1/cultural/pathways/${UNKNOWN}`, alice.cookie))
    off.constellation = await body(constellation(alice.cookie))
    off.curator = await body(get('/api/v1/discover/curator', alice.cookie))
  })
  afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); delete process.env.HELIX_CULTURAL_PROFILE })

  it('while the Bridge is off every member experience answers exactly like an unknown id, and other answers carry no cultural field', async () => {
    for (const u of memberUrls()) expect(off[u], u).toBe(off.unknown)
    expect(off.unknown.startsWith('404:')).toBe(true)
    expect(off.constellation).not.toMatch(/culturalEdges|culturalNodes/)
    expect(off.curator).not.toMatch(/published/i)
  })

  it('imports the synthetic experience package; an administrator links some titles', async () => {
    expect((await run('cultural.set_enabled', { enabled: true })).ok).toBe(true)
    mkdirSync(bridgePaths(dir).inbox, { recursive: true }); writeFileSync(join(bridgePaths(dir).inbox, 'trust.json'), JSON.stringify(TR))
    expect((await run('cultural.pin_trust_root', { entry: 'trust.json' })).ok).toBe(true)
    expect((await imp('x1', xs.g1.files)).ok).toBe(true)
    for (const [w, i] of [[W.lantern, 'p-lantern'], [W.lanternRemake, 'p-remake'], [WI.salt1950, 's-salt']] as const) expect((await link(w, i)).ok, i).toBe(true)
    // p-orchard (Glass Orchard 1979) and s-outside (Harbour of Lamps 1966) are deliberately left unlinked
    const s = await data('/api/v1/cultural/status', alice.cookie)
    expect(s).toMatchObject({ available: true, pathways: 2, outbound: { url: OUTBOUND_URL } })
    expect(s.source.note).toMatch(/not known to this Home/)
  })

  it('XI-C: a pathway resolves to three plain availability states inside the member\'s own Scope', async () => {
    const list = await data('/api/v1/cultural/pathways', alice.cookie)
    expect(list.pathways.map((p: { title: string }) => p.title)).toEqual(['Stories of the Salt Coast', 'The Lamp Years'])
    const a = await pathway(alice.cookie)
    expect(a.steps.map((s: { type: string }) => s.type)).toEqual(['section', 'work', 'note', 'entity', 'work', 'pause', 'work', 'work', 'work'])
    const state = (d: { steps: Array<{ type: string; work?: { id: string }; availability?: { state: string; items: string[] } }> }, w: string) => d.steps.find((s) => s.work?.id === w)!.availability!
    expect(state(a, W.lantern)).toEqual({ state: 'available', items: ['p-lantern'] })
    expect(state(a, W.lanternRemake)).toEqual({ state: 'available', items: ['p-remake'] })
    expect(state(a, W.adaptation)).toMatchObject({ state: 'unknown', items: [] }) // an in-scope copy awaits an administrator
    expect(state(a, WI.salt1950)).toEqual({ state: 'not_in_libraries', items: [] }) // only in a library alice cannot see
    expect(state(a, WX.outside)).toEqual({ state: 'not_in_libraries', items: [] })
    expect(a.summary).toEqual({ stops: 5, inYourLibraries: 2, withdrawnStops: 0 })
    expect(a.next).toEqual({ stepId: a.steps[1].id, mediaItemId: 'p-lantern' })
    expect(a.programmeItems).toEqual(['p-lantern', 'p-remake'])
    expect(a.items.map((i: { id: string }) => i.id).sort()).toEqual(['p-lantern', 'p-remake'])
    const b = await pathway(bob.cookie)
    expect(state(b, WI.salt1950)).toEqual({ state: 'available', items: ['s-salt'] })
    expect(state(b, WX.outside)).toMatchObject({ state: 'unknown' })
    expect(b.summary.inYourLibraries).toBe(3)
    // the member's own progress moves "Watch next stop"; another member's progress never does
    db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, completed, updated_at) VALUES ('ws-a', ${alice.id}, 'p-lantern', 10, 1, ${new Date().toISOString()})`)
    expect((await pathway(alice.cookie)).next.mediaItemId).toBe('p-remake')
    expect((await pathway(bob.cookie)).next.mediaItemId).toBe('p-lantern')
  })

  it('XI-C: nothing about another member\'s copies or libraries leaks, and the delete-hidden oracle holds', async () => {
    const urls = [`/api/v1/cultural/pathways/${PX.lamp}`, `/api/v1/cultural/entities/${EX.era}`, '/api/v1/cultural/items/p-lantern/context', '/api/v1/discover/constellation?focus=title:p-lantern']
    const snap = async () => Promise.all(urls.map((u) => body(get(u, alice.cookie))))
    const before = await snap()
    for (const raw of before) for (const leak of [secret, 's-salt', 's-outside', 'private-root-CANARY', 'Private films', bob.id, '"path"', 'token']) expect(raw, leak).not.toContain(leak)
    expect((await run('cultural.remove_mapping', { workId: WI.salt1950, mediaItemId: 's-salt' })).ok).toBe(true)
    const unlinked = await snap()
    const rows = db.all<Record<string, unknown>>(sql`SELECT * FROM media_items WHERE library_id = ${secret}`)
    db.run(sql`DELETE FROM media_items WHERE library_id = ${secret}`)
    const deleted = await snap()
    expect(unlinked).toEqual(before)
    expect(deleted).toEqual(before)
    for (const r of rows) db.run(sql`INSERT INTO media_items (id, library_id, kind, title, year, created_at, updated_at, metadata_status) VALUES (${r.id as string}, ${secret}, 'movie', ${r.title as string}, ${r.year as number}, ${r.created_at as string}, ${r.updated_at as string}, 'matched')`)
    expect((await link(WI.salt1950, 's-salt')).ok).toBe(true)
  })

  it('XI-C: interleaved requests from two members give each exactly their own answer', async () => {
    const solo = { a: await body(get(`/api/v1/cultural/pathways/${PX.lamp}`, alice.cookie)), b: await body(get(`/api/v1/cultural/pathways/${PX.lamp}`, bob.cookie)) }
    for (let i = 0; i < 3; i++) {
      const [b1, a1, b2, a2] = await Promise.all([bob, alice, bob, alice].map((m) => body(get(`/api/v1/cultural/pathways/${PX.lamp}`, m.cookie))))
      expect({ a: a1, b: b1 }).toEqual(solo); expect({ a: a2, b: b2 }).toEqual(solo)
    }
    expect(solo.a).not.toEqual(solo.b)
  })

  it('XI-C: "Save as a programme" is an ordinary private collection of the member\'s own titles, with no link back', async () => {
    const p = await pathway(alice.cookie)
    const c = await app.inject({ method: 'POST', url: '/api/v1/collections', headers: { cookie: alice.cookie }, payload: { name: p.pathway.title, kind: 'manual', visibility: 'private' } })
    expect(c.statusCode).toBe(201)
    const id = JSON.parse(c.body).data.id
    for (const i of p.programmeItems) expect((await app.inject({ method: 'POST', url: `/api/v1/collections/${id}/items`, headers: { cookie: alice.cookie }, payload: { media_item_id: i } })).statusCode).toBe(200)
    const got = await data(`/api/v1/collections/${id}`, alice.cookie)
    expect(got.items.map((i: { id: string }) => i.id)).toEqual(p.programmeItems)
    const raw = JSON.stringify(db.all(sql`SELECT * FROM collections WHERE id = ${id}`))
    expect(raw).not.toContain(PX.lamp)
  })

  it('XI-D: the Cultural context tab shows only published knowledge, labelled, with the member\'s language first', async () => {
    const c = await data('/api/v1/cultural/items/p-lantern/context?lang=es', alice.cookie)
    expect(c.work).toMatchObject({ id: W.lantern, title: 'The Lantern Keeper', originalTitle: 'Le Gardien de la Lanterne', family: 'FILM_TV' })
    expect(c.titles[0]).toMatchObject({ text: 'El Guardián de la Linterna', language: 'es' })
    expect(c.claims.map((x: { kind: string; interpretive: boolean }) => [x.kind, x.interpretive])).toEqual([['FACTUAL', false], ['INTERPRETIVE', true]])
    expect(c.claims[1].sources).toEqual([{ label: 'Invented public almanac', type: 'PUBLIC_SOURCE', link: 'SUPPORTS', url: 'https://example.invalid/almanac' }, { label: 'Invented regional gazette', type: 'PUBLIC_SOURCE', link: 'CONTEXTUALIZES', citation: 'Invented Gazette, vol. 1 (synthetic).' }])
    expect(c.entities.map((e: { kind: string; name: string }) => `${e.kind}:${e.name}`)).toEqual(['CREATOR:Ama Lindqvist-Oduya', 'CURRENT:Coastal Realism', 'ERA:The Lamp Years', 'MOTIF:Lighthouses'])
    expect(c.appearsIn.map((p: { title: string }) => p.title)).toEqual(['Stories of the Salt Coast', 'The Lamp Years'])
    expect(c.linkedBy).toBe('administrator')
    expect(c.canReviewLink).toBe(false)
    expect((await data('/api/v1/cultural/items/p-lantern/context', adminCookie)).canReviewLink).toBe(true)
    expect((await data('/api/v1/cultural/items/p-lantern/context?lang=fr', alice.cookie)).titles[0].language).toBe('fr')
    // an unlinked title, a hidden title and an unknown id all answer the same 404
    const nf = await body(get('/api/v1/cultural/items/nope/context', alice.cookie))
    expect(await body(get('/api/v1/cultural/items/p-orchard/context', alice.cookie))).toBe(nf)
    expect(await body(get('/api/v1/cultural/items/s-salt/context', alice.cookie))).toBe(nf)
    expect((await get('/api/v1/cultural/items/s-salt/context', bob.cookie)).statusCode).toBe(200)
  })

  it('XI-D: entities (eras, currents) list their works with the member\'s own availability', async () => {
    const e = await data(`/api/v1/cultural/entities/${EX.era}`, alice.cookie)
    expect(e.entity).toMatchObject({ kind: 'ERA', name: 'The Lamp Years', startYear: 1955, endYear: 1970 })
    expect(e.claims.map((c: { text: string }) => c.text)).toEqual(['An invented era used only for Helix qualification.'])
    expect(e.works.map((w: { id: string; availability: { state: string } }) => [w.id, w.availability.state])).toEqual([[W.lantern, 'available'], [WX.outside, 'not_in_libraries']])
    const b = await data(`/api/v1/cultural/entities/${EX.era}`, bob.cookie)
    expect(b.works.find((w: { id: string }) => w.id === WX.outside).availability.state).toBe('unknown')
    expect((await get(`/api/v1/cultural/entities/${E.director}`, alice.cookie)).statusCode).toBe(200)
    expect((await get(`/api/v1/cultural/entities/${UNKNOWN}`, alice.cookie)).statusCode).toBe(404)
  })

  it('XI-D: published relationships are a separate layer; outside works are plain public nodes with no Helix card', async () => {
    const d = JSON.parse((await constellation(alice.cookie)).body).data
    const node = d.culturalNodes.find((n: { workId: string }) => n.workId === WX.outside)
    expect(node).toEqual({ id: `work:${WX.outside}`, workId: WX.outside, label: 'Harbour of Lamps', year: 1966, family: 'FILM_TV', availability: 'not_in_libraries' })
    expect(d.culturalEdges.find((e: { to: string; from: string }) => e.from === node.id && e.to === 'p-lantern')).toMatchObject({ relation: 'influenced_by', provenance: 'cultural', note: 'An invented note on a shared harbour imagery.' })
    expect(d.nodes.some((n: { id: string }) => n.id.startsWith('work:'))).toBe(false)
    expect(d.items.some((i: { id: string }) => i.id.startsWith('work:'))).toBe(false)
    expect(d.edges.every((e: { provenance: string }) => e.provenance !== 'cultural')).toBe(true)
    // apart from the two additive fields, the answer is the Bridge-off one (item cards also carry alice's newer progress)
    const { culturalEdges: _e, culturalNodes: _n, items: _i, ...rest } = d
    const { items: _oi, ...offRest } = JSON.parse(off.constellation.slice(4)).data
    expect(rest).toEqual(offRest)
    const b = JSON.parse((await constellation(bob.cookie)).body).data
    expect(b.culturalNodes.find((n: { workId: string }) => n.workId === WX.outside).availability).toBe('unknown')
  })

  it('XI-F: related works in other families come only from the package; the outbound link carries no Helix identifiers', async () => {
    const c = await data('/api/v1/cultural/items/p-lantern/context', alice.cookie)
    expect(c.relatedElsewhere).toEqual([{ id: WX.score, title: 'Lantern Suite', year: 1962, family: 'MUSIC', format: 'score', predicate: 'ASSOCIATED_WITH', direction: 'incoming', creators: ['Ione Varga-Sefton'] }])
    expect(c.outbound).toEqual({ url: OUTBOUND_URL, label: 'Open on Synthetic Publisher' })
    const o = await data('/api/v1/cultural/items/p-remake/context', alice.cookie)
    expect(o.relatedElsewhere).toEqual([])
  })

  it('XI-E: published reasons are added to picks already made, never change them, and the member can switch them off', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/v1/discover/curator/consent', headers: { cookie: alice.cookie }, payload: { enabled: true } })).statusCode).toBe(200)
    const strip = (d: Record<string, unknown>) => {
      const { publishedBy: _p, ...rest } = d
      const clean = (rows: Array<Record<string, unknown>>) => rows.map(({ published: _x, ...r }) => r)
      return { ...rest, picks: clean(rest.picks as Array<Record<string, unknown>>), overlooked: clean(rest.overlooked as Array<Record<string, unknown>>) }
    }
    const on = await data('/api/v1/discover/curator', alice.cookie)
    expect((await app.inject({ method: 'PUT', url: '/api/v1/cultural/preferences', headers: { cookie: alice.cookie }, payload: { useInSuggestions: false } })).statusCode).toBe(200)
    const offNow = await data('/api/v1/discover/curator', alice.cookie)
    expect(JSON.stringify(offNow)).not.toMatch(/published/i)
    expect(strip(on)).toEqual(offNow) // same picks, same order, same reasons: published context only adds labelled lines
    expect(await data('/api/v1/cultural/preferences', alice.cookie)).toEqual({ useInSuggestions: false })
    expect((await app.inject({ method: 'PUT', url: '/api/v1/cultural/preferences', headers: { cookie: alice.cookie }, payload: { useInSuggestions: 'yes' } })).statusCode).toBe(400)
    await app.inject({ method: 'PUT', url: '/api/v1/cultural/preferences', headers: { cookie: alice.cookie }, payload: { useInSuggestions: true } })
    // a pick linked to a work in the same current as a title alice finished says so, labelled as the publisher's
    const remake = [...on.picks, ...on.overlooked].find((p: { mediaItemId: string }) => p.mediaItemId === 'p-remake')
    expect(remake).toBeDefined()
    expect(remake.published).toEqual([{ entityId: EX.motif, kind: 'MOTIF', name: 'Lighthouses', becauseYouWatched: true, text: 'Because you like works the publisher places in the motif “Lighthouses”.' }])
    expect(on.publishedBy).toMatchObject({ name: 'Synthetic Publisher' })
  })

  it('XI-E: published reasons use history only with consent', async () => {
    const { publishedReasons } = await import('../src/services/cultural/experience')
    const { culturalContext } = await import('../src/services/cultural/member')
    const c = culturalContext({ db, dataDir: dir, now: () => new Date() })!
    const withHistory = publishedReasons(c, ['p-remake'], new Set([W.lantern])).get('p-remake')!
    const without = publishedReasons(c, ['p-remake'], new Set()).get('p-remake')!
    expect(withHistory[0]).toMatchObject({ becauseYouWatched: true })
    expect(without[0]).toEqual({ entityId: EX.motif, kind: 'MOTIF', name: 'Lighthouses', becauseYouWatched: false, text: 'The publisher places this in the motif “Lighthouses”.' })
  })

  it('no network traffic and no process spawning while serving any member experience', async () => {
    const mods = await Promise.all(['http', 'https', 'net', 'tls', 'dns', 'child_process'].map(async (m) => [m, (await import(m)).default] as const))
    const spies = mods.flatMap(([, mod]) => ['request', 'get', 'connect', 'createConnection', 'lookup', 'spawn', 'exec', 'execFile', 'fork'].filter((f) => typeof (mod as Record<string, unknown>)[f] === 'function').map((f) => vi.spyOn(mod as Record<string, (...a: unknown[]) => unknown>, f)))
    try {
      for (const u of [...memberUrls(), '/api/v1/discover/curator', '/api/v1/discover/constellation?focus=title:p-lantern']) for (const c of [alice.cookie, bob.cookie]) await get(u, c)
      for (const s of spies) expect(s).not.toHaveBeenCalled()
    } finally { for (const s of spies) s.mockRestore() }
  })

  it('a later generation that suppresses a work removes it from every experience; no stop is invented in its place', async () => {
    expect((await imp('x2', xs.g2.files)).ok).toBe(true)
    const a = await pathway(alice.cookie)
    expect(a.steps.some((s: { work?: { id: string } }) => s.work?.id === W.lanternRemake)).toBe(false)
    expect(a.summary).toEqual({ stops: 4, inYourLibraries: 1, withdrawnStops: 0 })
    expect(a.programmeItems).toEqual(['p-lantern'])
    expect((await get('/api/v1/cultural/items/p-remake/context', alice.cookie)).statusCode).toBe(404)
    const c = await data('/api/v1/cultural/items/p-lantern/context', alice.cookie)
    expect(c.appearsIn.map((p: { title: string }) => p.title)).toEqual(['Stories of the Salt Coast', 'The Lamp Years'])
    const d = JSON.parse((await constellation(alice.cookie)).body).data
    expect(JSON.stringify(d.culturalEdges)).not.toContain(W.lanternRemake)
    const cur = JSON.stringify(await data('/api/v1/discover/curator', alice.cookie))
    expect(cur).not.toContain(EX.motif)
  })

  it('withheld culture hides every experience while ordinary Helix keeps working; turning the Bridge off restores the baseline', async () => {
    const anchor = bridgePaths(dir).anchor
    const saved = (await import('fs')).readFileSync(anchor)
    rmSync(anchor)
    for (const u of memberUrls()) expect((await get(u, alice.cookie)).statusCode, u).toBe(404)
    expect(JSON.parse((await constellation(alice.cookie)).body).data.culturalNodes).toBeUndefined()
    writeFileSync(anchor, saved)
    expect((await run('cultural.set_enabled', { enabled: false })).ok).toBe(true)
    db.run(sql`DELETE FROM watch_states WHERE user_id = ${alice.id}`) // the baseline was taken before alice watched anything
    for (const u of memberUrls()) expect(await body(get(u, alice.cookie)), u).toBe(off.unknown)
    expect(await body(constellation(alice.cookie))).toBe(off.constellation)
  })
})
