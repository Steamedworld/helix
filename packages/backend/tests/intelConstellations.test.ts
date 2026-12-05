/**
 * Wave VIII Phase 2 — Media Constellations: taxonomy classifier, scoped relationship graph, evidence validity,
 * permission isolation (delete-hidden oracle, starvation, revocation, cache freshness), administrator review
 * persistence, bounded payloads and no-provider behaviour. Deterministic; no model is involved.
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
import { classifyDoc, verifyEvidence, ensureAssertions } from '../src/services/intel/classifier'
import { buildDoc } from '../src/services/intel/knowledgeDoc'
import { buildConstellation, constellationCached, listThemes, warmScope, LIMITS } from '../src/services/intel/constellation'
import { THEMES_V1, TAXONOMY_VERSION } from '../src/services/intel/taxonomy'
import { evaluateThemes } from '../bench/themes'

const doc = (o: Partial<Parameters<typeof buildDoc>[0]>) => buildDoc({
  id: 'x', kind: 'movie', title: 'T', original_title: null, year: 2000, overview: null, content_rating: null, episode_title: null, parent_title: null,
  genres: null, directors: null, cast: null, ...o,
})

describe('theme classifier', () => {
  it('detects themes in four languages with verbatim, re-verifiable evidence', () => {
    const cases: Array<[string, string]> = [
      ['A widow learns to live with grief after the loss of her husband.', 'grief'],
      ['Una viuda enfrenta el duelo tras el funeral de su esposo en un pueblo remoto.', 'grief'],
      ['Une bande de voleurs prépare un braquage audacieux du coffre-fort.', 'heist'],
      ['Eine Diebesbande plant einen Raubüberfall auf den Tresor der Bank.', 'heist'],
    ]
    for (const [overview, theme] of cases) {
      const d = doc({ overview })
      const a = classifyDoc(d).find((x) => x.themeId === theme)
      expect(a, overview).toBeTruthy()
      expect(a!.evidence.length).toBeGreaterThan(0)
      for (const e of a!.evidence) expect(verifyEvidence(d, e)).toBe(true)
    }
  })

  it('a single description word yields only WEAK evidence; unrelated text and empty metadata yield nothing', () => {
    const weak = classifyDoc(doc({ overview: 'A quiet story about a trial run of a new bakery.' })).find((a) => a.themeId === 'justice')
    expect(weak?.strength ?? 0).toBeLessThan(0.5)
    expect(classifyDoc(doc({ overview: 'A baker opens a shop by the sea and learns to knead dough.' }))).toEqual([])
    expect(classifyDoc(doc({}))).toEqual([])
    const strong = classifyDoc(doc({ overview: 'A widow in grief at the funeral after the loss of her husband.' })).find((a) => a.themeId === 'grief')!
    expect(strong.strength).toBeGreaterThanOrEqual(0.8)
  })

  it('evidence stops verifying once the metadata changes (invalidated metadata invalidates assertions)', () => {
    const d = doc({ overview: 'A widow learns to live with grief after the loss of her husband.' })
    const a = classifyDoc(d).find((x) => x.themeId === 'grief')!
    const edited = doc({ overview: 'A baker opens a shop by the sea.' })
    expect(a.evidence.every((e) => !verifyEvidence(edited, e))).toBe(true)
  })

  it('has unique theme ids and a multilingual lexicon for each theme', () => {
    expect(new Set(THEMES_V1.map((t) => t.id)).size).toBe(THEMES_V1.length)
    for (const t of THEMES_V1) for (const l of ['en', 'es', 'fr', 'de'] as const) expect(t.lexicon[l].length, `${t.id}/${l}`).toBeGreaterThan(0)
  })
})

describe('inference relevance on the synthetic corpus (floors, not a quality claim)', () => {
  it('meets precision/recall floors per language, evidence is always valid, and nothing is asserted without text', () => {
    const r = evaluateThemes()
    expect(r.overall.precision).toBeGreaterThanOrEqual(0.95)
    expect(r.overall.recall).toBeGreaterThanOrEqual(0.85)
    for (const l of ['en', 'es', 'fr', 'de']) { expect(r.byLanguage[l].precision, l).toBeGreaterThanOrEqual(0.9); expect(r.byLanguage[l].recall, l).toBeGreaterThanOrEqual(0.8) }
    expect(r.evidenceValid).toBe(1)
    expect(r.noOverviewAssertions).toBe(0)
    expect(r.hiddenOnlyThemesInPublic).toBe(0)
  })
})

describe('constellations', () => {
  let app: TestApp
  let db: TestDb
  let localNodeId: string
  let adminCookie: string
  let testDir: string
  let alice: { id: string; cookie: string }
  let pub: string
  let secret: string
  const ids: Record<string, string> = {}
  const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
  const post = (url: string, cookie: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { cookie }, payload: payload as object })
  const scope = () => makeScope([pub])

  const PUBLIC: Array<SeedItem & { id: string }> = [
    { id: 'p-grief-1', library: '', title: 'The Quiet House', year: 2011, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Rosa Quiroga', 'Elias Brandt'], overview: 'A widow learns to live with grief after the loss of her husband in a remote village.' },
    { id: 'p-grief-2', library: '', title: 'Lluvia de Marzo', year: 2016, genres: ['Comedy'], directors: ['Ivo Bren'], cast: ['Rosa Quiroga', 'Elias Brandt'], overview: 'Una viuda enfrenta el duelo tras el funeral de su esposo, entre humor y silencio.' },
    { id: 'p-heist-1', library: '', title: 'Night Vault', year: 2015, genres: ['Crime'], directors: ['Ivo Bren'], overview: 'A crew of thieves plans an impossible heist of a bank vault during a snowstorm.' },
    { id: 'p-lone-1', library: '', title: 'Solitude Station', year: 2019, genres: ['Science Fiction'], directors: ['Mara Linde'], overview: 'An astronaut alone on a distant station confronts loneliness and isolation.' },
    { id: 'p-sparse', library: '', title: 'Untitled Project' },
  ]
  const HIDDEN: Array<SeedItem & { id: string }> = [
    { id: 'h-grief-1', library: '', title: 'Hidden Mourning', year: 2013, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Rosa Quiroga', 'Elias Brandt'], overview: 'grief mourning widow funeral grief widow' },
    { id: 'h-grief-2', library: '', title: 'Hidden Widow', year: 2014, genres: ['Drama'], overview: 'a widow in grief and mourning after a funeral' },
    { id: 'h-rev-1', library: '', title: 'Hidden Vengeance', year: 2010, genres: ['Thriller'], overview: 'A story of revenge and vengeance, an act of retribution to settle the score.' },
  ]
  const seedAll = (d: TestDb, pubId: string, secId: string | null) => {
    seedItems(d, PUBLIC.map((i) => ({ ...i, library: pubId })))
    if (secId) seedItems(d, HIDDEN.map((i) => ({ ...i, library: secId })))
  }

  beforeAll(async () => {
    ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('intel-constellations'))
    alice = await createUser(db, app, 'alice')
    pub = await createLocalLibrary(db, localNodeId, 'Public', join(testDir, 'pub'))
    secret = await createLocalLibrary(db, localNodeId, 'Secret', join(testDir, 'secret'))
    await grant(db, pub, alice.id)
    seedAll(db, pub, secret)
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
    Object.assign(ids, { g1: 'p-grief-1', g2: 'p-grief-2', heist: 'p-heist-1', lone: 'p-lone-1', sparse: 'p-sparse', hg1: 'h-grief-1' })
  })
  afterAll(async () => {
    getIntelRuntime(db).stop()
    await app.close()
    rmSync(testDir, { recursive: true, force: true })
  })

  it('connects titles through shared themes, creators and cast with typed provenance, and never through hidden ones', async () => {
    const c = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    expect(c.focus.id).toBe(ids.g1)
    const rel = c.edges.filter((e) => e.to === ids.g2)
    const kinds = new Set(rel.map((e) => e.relation))
    expect(kinds.has('contrast') || kinds.has('shared_theme')).toBe(true) // Drama vs Comedy → contrasting treatment of grief
    expect(kinds.has('collaboration')).toBe(true) // two shared cast members, verified
    expect(rel.find((e) => e.relation === 'collaboration')!.provenance).toBe('verified')
    expect(c.edges.find((e) => e.relation === 'theme' && e.to === 'theme:grief')!.provenance).toBe('inferred')
    expect(c.nodes.some((n) => n.id.startsWith('h-'))).toBe(false)
    expect(JSON.stringify(c)).not.toMatch(/Hidden|h-grief|Mourning/)
    for (const e of c.edges) { expect(e.explanation.length).toBeGreaterThan(5); expect(['strong', 'moderate', 'weak']).toContain(e.band) }
  })

  it('every inferred edge carries verbatim evidence from current metadata', async () => {
    const c = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    for (const e of c.edges.filter((x) => x.provenance === 'inferred')) {
      expect(e.evidence.length, e.id).toBeGreaterThan(0)
      for (const ev of e.evidence) {
        const owner = ev.itemId ?? ids.g1
        const row = db.get<{ overview: string | null; title: string }>(sql`SELECT overview, title FROM media_items WHERE id = ${owner}`)!
        expect(`${row.title} ${row.overview ?? ''}`.includes(ev.snippet), `${e.id}: ${ev.snippet}`).toBe(true)
      }
    }
  })

  it('delete-hidden oracle: output is identical to a library that never contained the hidden titles', async () => {
    const other = await createTestApp('intel-constellations-oracle')
    try {
      const p2 = await createLocalLibrary(other.db, other.localNodeId, 'Public', join(other.testDir, 'pub'))
      seedAll(other.db, p2, null)
      const s2 = makeScope([p2])
      const foci = [{ type: 'title', id: ids.g1 }, { type: 'title', id: ids.g2 }, { type: 'title', id: ids.lone }, { type: 'theme', id: 'grief' }, { type: 'theme', id: 'revenge' }, { type: 'creator', name: 'Mara Linde' }] as const
      for (const f of foci) {
        const a = await buildConstellation(db, scope(), f)
        const b = await buildConstellation(other.db, s2, f)
        expect(JSON.stringify(a), JSON.stringify(f)).toBe(JSON.stringify(b))
      }
      await warmScope(db, scope()); await warmScope(other.db, s2)
      expect(JSON.stringify(listThemes(db, scope()))).toBe(JSON.stringify(listThemes(other.db, s2)))
    } finally {
      getIntelRuntime(other.db).stop(); await other.app.close(); rmSync(other.testDir, { recursive: true, force: true })
    }
  })

  it('themes that exist only in an inaccessible library are not listed, counted or openable as populated', async () => {
    expect(listThemes(db, scope()).some((t) => t.id === 'revenge')).toBe(false)
    const c = (await buildConstellation(db, scope(), { type: 'theme', id: 'revenge' }))!
    expect(c.nodes).toHaveLength(1)
    expect(c.focus.count).toBe(0)
    expect(JSON.stringify(c)).not.toMatch(/Hidden|vengeance/)
    // the same theme IS populated for an unrestricted scope
    const all = (await buildConstellation(db, makeScope(null), { type: 'theme', id: 'revenge' }))!
    expect(all.focus.count).toBe(1)
  })

  it('candidate starvation: many strong hidden matches cannot displace the few visible connections', async () => {
    const many: Array<SeedItem & { id: string }> = Array.from({ length: 120 }, (_, i) => ({
      id: `h-flood-${String(i).padStart(3, '0')}`, library: secret, title: `Flood ${i}`, year: 2000, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Rosa Quiroga', 'Elias Brandt'],
      overview: 'grief mourning widow funeral grief widow mourning',
    }))
    seedItems(db, many)
    rebuildSearchIndex(db)
    const c = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    expect(c.edges.some((e) => e.to === ids.g2)).toBe(true)
    expect(JSON.stringify(c)).not.toContain('h-flood')
    db.run(sql`DELETE FROM media_items WHERE id LIKE 'h-flood-%'`)
    rebuildSearchIndex(db)
  })

  it('output is deterministic and bounded', async () => {
    const big: Array<SeedItem & { id: string }> = Array.from({ length: 90 }, (_, i) => ({
      id: `p-big-${String(i).padStart(3, '0')}`, library: pub, title: `Mourning Tale ${i}`, year: 1990 + (i % 20), genres: ['Drama'], directors: ['Mara Linde'],
      overview: 'grief and mourning, a widow at a funeral, the loss of her husband',
    }))
    seedItems(db, big)
    rebuildSearchIndex(db)
    const a = await buildConstellation(db, scope(), { type: 'title', id: ids.g1 })
    const b = await buildConstellation(db, scope(), { type: 'title', id: ids.g1 })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(a!.nodes.length).toBeLessThanOrEqual(LIMITS.nodes)
    expect(a!.edges.length).toBeLessThanOrEqual(LIMITS.edges)
    expect(a!.truncated).toBe(true)
    const t = (await buildConstellation(db, scope(), { type: 'theme', id: 'grief' }))!
    expect(t.nodes.filter((n) => n.type === 'title').length).toBeLessThanOrEqual(LIMITS.titlesPerTheme)
    expect(t.focus.count).toBeGreaterThan(LIMITS.titlesPerTheme) // the true scope-local total is reported even when the graph is bounded
    // edges are ordered by strength then id
    for (let i = 1; i < a!.edges.length; i++) expect(a!.edges[i - 1].strength >= a!.edges[i].strength).toBe(true)
    db.run(sql`DELETE FROM media_items WHERE id LIKE 'p-big-%'`)
    rebuildSearchIndex(db)
  })

  it('a title the viewer cannot see is reported exactly like a missing one', async () => {
    expect(await buildConstellation(db, scope(), { type: 'title', id: ids.hg1 })).toBeNull()
    expect(await buildConstellation(db, scope(), { type: 'title', id: 'does-not-exist' })).toBeNull()
    const r1 = await get(`/api/v1/discover/constellation?focus=title:${ids.hg1}`, alice.cookie)
    const r2 = await get('/api/v1/discover/constellation?focus=title:does-not-exist', alice.cookie)
    expect(r1.statusCode).toBe(404)
    expect(r1.body).toBe(r2.body)
  })

  it('honest sparse-data and empty states, no provider needed', async () => {
    const c = (await buildConstellation(db, scope(), { type: 'title', id: ids.sparse }))!
    expect(c.edges).toHaveLength(0)
    expect(c.notices).toContain('sparse_metadata')
    expect(c.notices).toContain('no_connections')
    expect(c.unavailable).toContain('cinematic_tradition')
    expect(getIntelRuntime(db).semanticAvailable).toBe(false)
    expect((await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!.edges.length).toBeGreaterThan(0)
  })

  it('cache: hits are reused, and metadata edits, revocation and admin reviews all invalidate', async () => {
    const f = { type: 'title', id: ids.g1 } as const
    const first = await constellationCached(db, scope(), alice.id, f)
    const second = await constellationCached(db, scope(), alice.id, f)
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    // a different member never shares an entry
    expect((await constellationCached(db, scope(), 'someone-else', f)).cached).toBe(false)
    // metadata change → new classification revision → miss, and the grief theme edge disappears when its evidence is gone
    db.run(sql`UPDATE media_items SET overview = 'A baker opens a shop by the sea.', updated_at = ${new Date(Date.now() + 5000).toISOString()} WHERE id = ${ids.g1}`)
    reindexMediaItem(db, ids.g1)
    const edited = await constellationCached(db, scope(), alice.id, f)
    expect(edited.cached).toBe(false)
    expect(edited.result!.edges.some((e) => e.to === 'theme:grief')).toBe(false)
    expect(edited.result!.edges.some((e) => e.to === ids.g2 && e.relation !== 'collaboration')).toBe(false)
    // revocation: scope shrinks → entry is not reachable and the title is no longer visible
    const revoked = await constellationCached(db, makeScope([]), alice.id, f)
    expect(revoked.result).toBeNull()
    // restore text for later tests
    db.run(sql`UPDATE media_items SET overview = 'A widow learns to live with grief after the loss of her husband in a remote village.', updated_at = ${new Date(Date.now() + 9000).toISOString()} WHERE id = ${ids.g1}`)
    reindexMediaItem(db, ids.g1)
  })

  it('a cached entry is re-resolved against the CURRENT scope before it is returned', async () => {
    const f = { type: 'title', id: ids.g1 } as const
    await constellationCached(db, scope(), alice.id, f)
    // Same key inputs except the library list is the same, but the neighbour has moved to a hidden library.
    db.run(sql`UPDATE media_items SET library_id = ${secret} WHERE id = ${ids.g2}`)
    const r = await constellationCached(db, scope(), alice.id, f)
    expect(JSON.stringify(r.result)).not.toContain(ids.g2)
    db.run(sql`UPDATE media_items SET library_id = ${pub} WHERE id = ${ids.g2}`)
  })

  it('administrator rejection persists across rebuilds; acceptance carries admin provenance', async () => {
    const r = await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: ids.g2, themeId: 'grief', decision: 'rejected' })
    expect(r.statusCode).toBe(200)
    const has = async () => (await buildConstellation(db, scope(), { type: 'title', id: ids.g2 }))!.edges.some((e) => e.to === 'theme:grief')
    expect(await has()).toBe(false)
    // full rebuild of the derived data cannot resurrect it
    db.run(sql`DELETE FROM intel_theme_assertions`)
    db.run(sql`DELETE FROM intel_classified`)
    expect(await has()).toBe(false)
    expect(listThemes(db, scope()).find((t) => t.id === 'grief')!.count).toBe(1) // only p-grief-1 remains
    // accept a theme with no lexical evidence
    await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: ids.lone, themeId: 'survival', decision: 'accepted' })
    const c = (await buildConstellation(db, scope(), { type: 'title', id: ids.lone }))!
    expect(c.edges.find((e) => e.to === 'theme:survival')!.provenance).toBe('admin')
    // clearing restores classifier behaviour
    await post('/api/v1/admin/intelligence/themes/review', adminCookie, { mediaItemId: ids.g2, themeId: 'grief', decision: 'clear' })
    expect(await has()).toBe(true)
    // members cannot review
    expect((await post('/api/v1/admin/intelligence/themes/review', alice.cookie, { mediaItemId: ids.g2, themeId: 'grief', decision: 'rejected' })).statusCode).toBeGreaterThanOrEqual(401)
  })

  it('administrator relationship review: rejected edges disappear, accepted edges are admin-provenance and still scope-checked', async () => {
    const before = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    expect(before.edges.some((e) => e.to === ids.g2 && e.relation === 'collaboration')).toBe(true)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g2, b: ids.g1, relation: 'collaboration', decision: 'rejected' })
    const after = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    expect(after.edges.some((e) => e.to === ids.g2 && e.relation === 'collaboration')).toBe(false)
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.heist, relation: 'shared_creator', decision: 'accepted' })
    const acc = (await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))!
    expect(acc.edges.find((e) => e.to === ids.heist && e.relation === 'shared_creator')!.provenance).toBe('admin')
    // an accepted edge to a hidden title never appears
    await post('/api/v1/admin/intelligence/relationships/review', adminCookie, { a: ids.g1, b: ids.hg1, relation: 'shared_theme', decision: 'accepted' })
    expect(JSON.stringify(await buildConstellation(db, scope(), { type: 'title', id: ids.g1 }))).not.toContain(ids.hg1)
  })

  it('routes: disabled by default, enabled returns cards, filters and a scoped theme list; capabilities advertise it', async () => {
    const url = `/api/v1/discover/constellation?focus=title:${ids.g1}`
    writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
    expect((await get(url, alice.cookie)).statusCode).toBe(404)
    expect(JSON.parse((await get('/api/v1/discover/capabilities', alice.cookie)).body).data.constellations).toBe(false)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
    const res = await get(url, alice.cookie)
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body).data
    expect(body.items.length).toBeGreaterThan(0)
    expect(body.nodes.find((n: { type: string }) => n.type === 'theme')).toBeTruthy()
    const filtered = JSON.parse((await get(`${url}&relations=creator`, alice.cookie)).body).data
    expect(filtered.edges.every((e: { relation: string }) => e.relation === 'creator')).toBe(true)
    expect((await get(`${url}&relations=bogus`, alice.cookie)).statusCode).toBe(400)
    expect((await get('/api/v1/discover/constellation?focus=nope', alice.cookie)).statusCode).toBe(400)
    const themes = JSON.parse((await get('/api/v1/discover/themes', alice.cookie)).body).data.themes
    expect(themes.some((t: { id: string }) => t.id === 'revenge')).toBe(false)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
  })

  it('taxonomy version bump re-derives assertions', async () => {
    const before = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_classified WHERE taxonomy_version = ${TAXONOMY_VERSION}`)!.n
    expect(before).toBeGreaterThan(0)
    db.run(sql`UPDATE intel_classified SET taxonomy_version = 0`)
    const warmed = ensureAssertions(db, [ids.g1, ids.g2])
    expect(warmed.rebuilt).toBe(2)
  })
})
