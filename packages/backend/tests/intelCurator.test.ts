/**
 * Wave VIII Phase 3 — Personal Curator and intelligent collections: consent, private profile lifecycle, own-signals-only,
 * permission isolation, explanations with evidence, diversity, overlooked titles, programmes, bounded collection rules.
 * Deterministic; no model involved.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems, type SeedItem } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'
import { makeScope } from '../src/services/intel/scope'
import { curate, ensureProfile, programme } from '../src/services/intel/curator'
import { validateIntelligentRules } from '../src/services/intel/intelligentCollections'

type Item = SeedItem & { id: string; runtime?: number; ageDays?: number }
const GRIEF = 'A widow learns to live with grief after the loss of her husband and the funeral in the village.'
const HEIST = 'A crew of thieves plans an impossible heist of a bank vault during a snowstorm.'
const LONELY = 'An astronaut alone on a distant station confronts loneliness and isolation.'

describe('Personal Curator', () => {
  let app: TestApp, db: TestDb, localNodeId: string, adminCookie: string, testDir: string
  let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
  let pub: string, secret: string
  const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
  const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: unknown) => app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) })
  const body = (r: { body: string }) => JSON.parse(r.body).data
  const watch = (user: string, item: string, completed = true) => db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at, revision) VALUES (${randomUUID()}, ${user}, ${item}, 0, 6000, ${completed ? 1 : 0}, ${new Date().toISOString()}, 1)`)
  const scope = () => makeScope([pub])
  const profileRow = (u: string) => db.get<{ valid_key: string; profile_json: string }>(sql`SELECT valid_key, profile_json FROM intel_member_profiles WHERE user_id = ${u}`)

  const PUBLIC: Item[] = [
    { id: 'w-grief', library: '', title: 'Seen Grief', year: 2001, genres: ['Drama'], directors: ['Mara Linde'], overview: GRIEF, runtime: 6000 },
    { id: 'w-heist', library: '', title: 'Seen Vault', year: 2002, genres: ['Crime'], directors: ['Ivo Bren'], overview: HEIST, runtime: 6000 },
    { id: 'w-lone', library: '', title: 'Seen Station', year: 2003, genres: ['Science Fiction'], directors: ['Hanna Voss'], overview: LONELY, runtime: 6000 },
    ...[1, 2, 3, 4, 5].map((i): Item => ({ id: `c-grief-${i}`, library: '', title: `Mourning Tale ${i}`, year: i === 5 ? 1999 : 2010 + i, genres: ['Drama'], directors: [`Dir Grief ${i}`], overview: GRIEF, runtime: 4800 + i * 300, ageDays: i === 5 ? 200 : 5 })),
    ...[1, 2].map((i): Item => ({ id: `c-heist-${i}`, library: '', title: `Vault Job ${i}`, year: 2015 + i, genres: ['Crime'], directors: [`Dir Heist ${i}`], overview: HEIST, runtime: 5400, ageDays: 5 })),
    ...[1, 2].map((i): Item => ({ id: `c-lone-${i}`, library: '', title: `Far Station ${i}`, year: 2018 + i, genres: ['Science Fiction'], directors: [`Dir Lone ${i}`], overview: LONELY, runtime: 5400, ageDays: 5 })),
    { id: 'c-bare', library: '', title: 'Untitled Reel' },
  ]
  const HIDDEN: Item[] = [
    { id: 'h-grief', library: '', title: 'Secret Grief', year: 2019, genres: ['Drama'], directors: ['Mara Linde'], overview: GRIEF, runtime: 5000, ageDays: 5 },
    { id: 'h-heist', library: '', title: 'Secret Vault', year: 2020, genres: ['Crime'], overview: HEIST, runtime: 5000, ageDays: 5 },
  ]
  const seedAll = (d: TestDb, p: string, s: string | null) => {
    const put = (list: Item[], lib: string) => {
      seedItems(d, list.map((i) => ({ ...i, library: lib })))
      for (const i of list) d.run(sql`UPDATE media_items SET runtime_seconds = ${i.runtime ?? null}, created_at = ${new Date(Date.now() - (i.ageDays ?? 10) * 86_400_000).toISOString()} WHERE id = ${i.id}`)
    }
    put(PUBLIC, p)
    if (s) put(HIDDEN, s)
  }

  beforeAll(async () => {
    ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('intel-curator'))
    alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
    pub = await createLocalLibrary(db, localNodeId, 'Public', join(testDir, 'pub'))
    secret = await createLocalLibrary(db, localNodeId, 'Secret', join(testDir, 'secret'))
    await grant(db, pub, alice.id); await grant(db, pub, bob.id)
    seedAll(db, pub, secret)
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
    for (const w of ['w-grief', 'w-heist', 'w-lone']) watch(alice.id, w)
    watch(bob.id, 'w-heist')
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  it('is off by default: no history is read and no profile is stored; the basis is the catalogue and says so', async () => {
    const r = await curate(db, scope(), alice.id)
    expect(r.consent).toBe(false)
    expect(r.basis).toBe('catalog')
    expect(r.notices).toContain('consent_off')
    expect(r.picks.length).toBeGreaterThan(0)
    for (const p of r.picks) { expect(p.reason.kind).toBe('theme'); expect((p.reason as { becauseTitles: unknown[] }).becauseTitles).toEqual([]) }
    expect(profileRow(alice.id)).toBeUndefined()
    // finished titles are not hidden: that would be using history
    const c = body(await get('/api/v1/discover/curator', alice.cookie))
    expect(c.basis).toBe('catalog')
    expect(JSON.parse((await get('/api/v1/me/preferences', alice.cookie)).body).data.curatorUsesHistory).toBe(false)
  })

  it('after opt-in: explained, history-based suggestions that exclude finished titles, with verbatim evidence', async () => {
    expect((await send('PUT', '/api/v1/discover/curator/consent', alice.cookie, { enabled: true })).statusCode).toBe(200)
    const r = await curate(db, scope(), alice.id, { limit: 6 })
    expect(r.basis).toBe('history')
    const ids = r.picks.map((p) => p.mediaItemId)
    expect(ids.every((i) => !['w-grief', 'w-heist', 'w-lone'].includes(i))).toBe(true)
    expect(ids.some((i) => i.startsWith('h-'))).toBe(false)
    for (const p of r.picks) {
      if (p.reason.kind === 'theme') {
        expect(p.truth).toBe('inferred')
        expect(p.evidence.length).toBeGreaterThan(0)
        const row = db.get<{ overview: string; title: string }>(sql`SELECT overview, title FROM media_items WHERE id = ${p.mediaItemId}`)!
        for (const e of p.evidence) expect(`${row.title} ${row.overview}`.includes(e.snippet) || row.overview.includes(e.snippet) || row.title.includes(e.snippet)).toBe(true)
        expect(p.reason.becauseTitles.length).toBeGreaterThan(0) // names a title the member actually watched
      } else expect(p.truth).toBe('fact')
    }
  })

  it('diversity: one theme cannot fill the list while other matching themes exist', async () => {
    const r = await curate(db, scope(), alice.id, { limit: 6 })
    const withGrief = r.picks.filter((p) => p.mediaItemId.startsWith('c-grief')).length
    expect(withGrief).toBeLessThanOrEqual(3)
    expect(new Set(r.picks.map((p) => p.mediaItemId.replace(/-\d+$/, ''))).size).toBeGreaterThan(1)
  })

  it('overlooked: a good match that has sat in the library, never started, is surfaced separately', async () => {
    const r = await curate(db, scope(), alice.id, { limit: 3 })
    expect(r.overlooked.map((p) => p.mediaItemId)).toContain('c-grief-5')
    expect(r.picks.map((p) => p.mediaItemId)).not.toContain('c-grief-5')
    const o = r.overlooked.find((p) => p.mediaItemId === 'c-grief-5')!
    expect(o.reason.kind).toBe('overlooked')
    expect((o.reason as { addedDaysAgo: number }).addedDaysAgo).toBeGreaterThanOrEqual(199)
  })

  it('the stored profile holds weights only: no titles, no dates, no ids of watched items', async () => {
    const row = profileRow(alice.id)!
    for (const needle of ['Seen Grief', 'Seen Vault', 'w-grief', 'w-heist', 'updated_at', '2026', '2025']) expect(row.profile_json).not.toContain(needle)
    const prof = JSON.parse(row.profile_json)
    expect(prof.themes.map((t: { id: string }) => t.id).sort()).toEqual(['grief', 'heist', 'loneliness'])
    const own = body(await get('/api/v1/discover/curator/profile', alice.cookie))
    expect(own.consent).toBe(true)
    expect(own.profile.themes.length).toBeGreaterThan(0)
    expect(JSON.stringify(own)).not.toContain('Seen ')
  })

  it('own signals only: another member’s viewing never changes my suggestions, and my profile never exists for them', async () => {
    const before = JSON.stringify(await curate(db, scope(), alice.id, { limit: 8 }))
    for (const w of ['c-grief-1', 'c-grief-2', 'c-lone-1']) watch(bob.id, w)
    expect(JSON.stringify(await curate(db, scope(), alice.id, { limit: 8 }))).toBe(before)
    expect(profileRow(bob.id)).toBeUndefined()
    const b = await curate(db, scope(), bob.id)
    expect(b.basis).toBe('catalog') // bob never opted in
    expect(profileRow(bob.id)).toBeUndefined()
  })

  it('delete-hidden oracle: suggestions equal those from a library that never held the hidden titles', async () => {
    const other = await createTestApp('intel-curator-oracle')
    try {
      const au = await createUser(other.db, other.app, 'alice')
      const p2 = await createLocalLibrary(other.db, other.localNodeId, 'Public', join(other.testDir, 'pub'))
      await grant(other.db, p2, au.id)
      seedAll(other.db, p2, null)
      writeSettings(other.db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(other.db).reconfigure()
      for (const w of ['w-grief', 'w-heist', 'w-lone']) other.db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at, revision) VALUES (${randomUUID()}, ${au.id}, ${w}, 0, 6000, 1, ${new Date().toISOString()}, 1)`)
      await send('PUT', '/api/v1/discover/curator/consent', au.cookie, { enabled: true }).catch(() => null)
      other.db.run(sql`INSERT INTO user_preferences (user_id, prefs_json, updated_at) VALUES (${au.id}, ${JSON.stringify({ curatorUsesHistory: true })}, ${new Date().toISOString()}) ON CONFLICT(user_id) DO UPDATE SET prefs_json = excluded.prefs_json`)
      const strip = (r: Awaited<ReturnType<typeof curate>>) => JSON.stringify({ p: r.picks, o: r.overlooked.map((x) => ({ ...x, reason: { ...(x.reason as object), addedDaysAgo: 0 } })) })
      const a = await curate(db, scope(), alice.id, { limit: 8 })
      const b = await curate(other.db, makeScope([p2]), au.id, { limit: 8 })
      const norm = (r: typeof a) => strip({ ...r, overlooked: r.overlooked.map((x) => x) })
      expect(norm(a).replace(/"addedDaysAgo":\d+/g, '')).toBe(norm(b).replace(/"addedDaysAgo":\d+/g, ''))
    } finally { getIntelRuntime(other.db).stop(); await other.app.close(); rmSync(other.testDir, { recursive: true, force: true }) }
  })

  it('profile validity: history removal, revocation and catalogue change rebuild it; stale influence from hidden titles cannot linger', async () => {
    const key0 = profileRow(alice.id)!.valid_key
    expect((await ensureProfile(db, scope(), alice.id))!.profile.seedCount).toBe(3)
    expect(profileRow(alice.id)!.valid_key).toBe(key0) // unchanged inputs: reused, not rebuilt
    // history removal
    db.run(sql`DELETE FROM watch_states WHERE user_id = ${alice.id} AND media_item_id = 'w-lone'`)
    const p1 = (await ensureProfile(db, scope(), alice.id))!.profile
    expect(profileRow(alice.id)!.valid_key).not.toBe(key0)
    expect(p1.seedCount).toBe(2)
    expect(p1.themes.some((t) => t.id === 'loneliness')).toBe(false)
    // viewing a hidden-library title, then losing access to it: its theme influence disappears with the scope
    await grant(db, secret, alice.id)
    const wide = makeScope([pub, secret])
    watch(alice.id, 'h-grief')
    const withHidden = (await ensureProfile(db, wide, alice.id))!
    expect(withHidden.profile.seedCount).toBe(3)
    const kWide = profileRow(alice.id)!.valid_key
    db.run(sql`DELETE FROM library_permissions WHERE library_id = ${secret} AND user_id = ${alice.id}`)
    const narrowed = (await ensureProfile(db, scope(), alice.id))!
    expect(profileRow(alice.id)!.valid_key).not.toBe(kWide)
    expect(narrowed.profile.seedCount).toBe(2)
    const picks = (await curate(db, scope(), alice.id, { limit: 20 })).picks
    expect(picks.some((p) => p.mediaItemId.startsWith('h-'))).toBe(false)
    expect(picks.some((p) => p.reason.kind === 'theme' && (p.reason as { becauseTitles: Array<{ title: string }> }).becauseTitles.some((t) => t.title === 'Secret Grief'))).toBe(false)
    watch(alice.id, 'w-lone') // restore
    db.run(sql`DELETE FROM watch_states WHERE user_id = ${alice.id} AND media_item_id = 'h-grief'`)
  })

  it('opt-out deletes the profile at once and nothing rebuilds it until consent returns; reset forgets and consent rebuilds', async () => {
    expect(profileRow(alice.id)).toBeTruthy()
    expect((await send('PUT', '/api/v1/me/preferences', alice.cookie, { curatorUsesHistory: false })).statusCode).toBe(200)
    expect(profileRow(alice.id)).toBeUndefined() // via the generic preference route, not only the curator route
    expect((await ensureProfile(db, scope(), alice.id))).toBeNull()
    const r = body(await get('/api/v1/discover/curator', alice.cookie))
    expect(r.basis).toBe('catalog')
    expect(profileRow(alice.id)).toBeUndefined()
    await send('PUT', '/api/v1/discover/curator/consent', alice.cookie, { enabled: true })
    expect((await get('/api/v1/discover/curator', alice.cookie)).statusCode).toBe(200)
    expect(profileRow(alice.id)).toBeTruthy()
    expect((await send('DELETE', '/api/v1/discover/curator/profile', alice.cookie)).statusCode).toBe(200)
    expect(profileRow(alice.id)).toBeUndefined()
    await get('/api/v1/discover/curator', alice.cookie)
    expect(profileRow(alice.id)).toBeTruthy() // consent still on: rebuilt from current history
    expect((await send('PUT', '/api/v1/discover/curator/consent', alice.cookie, { enabled: 'yes' })).statusCode).toBe(400)
  })

  it('admin diagnostics expose only an aggregate count: no taste vectors, no histories, no member ids', async () => {
    const s = JSON.parse((await get('/api/v1/admin/intelligence/status', adminCookie)).body).data
    expect(typeof s.curator.profiles).toBe('number')
    const text = JSON.stringify(s)
    for (const needle of ['themes', 'creators', 'profile_json', alice.id, 'Seen Grief']) expect(text).not.toContain(needle)
  })

  it('viewing programme: bounded by time and count, varied by genre, shortest first, only visible titles, honest when thin', async () => {
    const p = (await programme(db, scope(), alice.id, { themeId: 'grief', minutes: 200, count: 3 }))!
    expect(p.items.length).toBeGreaterThanOrEqual(2)
    expect(p.items.length).toBeLessThanOrEqual(3)
    expect(p.totalMinutes).toBeLessThanOrEqual(200)
    expect(p.items.map((i) => i.minutes)).toEqual([...p.items.map((i) => i.minutes)].sort((a, b) => a - b))
    expect(p.items.every((i) => !i.mediaItemId.startsWith('h-') && i.evidence.length > 0)).toBe(true)
    expect(p.items.some((i) => i.mediaItemId === 'w-grief')).toBe(false) // consented: finished titles are left out
    const thin = (await programme(db, scope(), alice.id, { themeId: 'heist', minutes: 60, count: 4 }))!
    expect(thin.notices).toContain('not_enough_titles')
    expect(await programme(db, scope(), alice.id, { themeId: 'not-a-theme' })).toBeNull()
    const r = await send('POST', '/api/v1/discover/curator/programme', alice.cookie, { themeId: 'grief', minutes: 600 })
    expect(r.statusCode).toBe(200)
    expect(body(r).cards.length).toBe(body(r).items.length)
    expect((await send('POST', '/api/v1/discover/curator/programme', alice.cookie, { themeId: 5 })).statusCode).toBe(400)
  })

  it('is off while Helix Intelligence is off', async () => {
    writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
    expect((await get('/api/v1/discover/curator', alice.cookie)).statusCode).toBe(404)
    expect((await send('PUT', '/api/v1/discover/curator/consent', alice.cookie, { enabled: false })).statusCode).toBe(404)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
  })
})

describe('intelligent collections', () => {
  it('rules are closed-vocabulary and bounded: unknown keys, free text, unknown themes and oversize lists are refused', () => {
    expect(validateIntelligentRules({ themes: ['grief'] })).toEqual({ themes: ['grief'] })
    for (const bad of [
      null, [], {}, { themes: [] }, { themes: ['nope'] }, { themes: ['grief'], sql: 'select 1' }, { themes: ['grief'], query: 'robots' },
      { themes: ['grief', 'heist', 'revenge', 'survival', 'identity', 'justice'] }, { themes: ['grief'], excludeThemes: ['grief'] },
      { themes: ['grief'], limit: 9999 }, { themes: ['grief'], minStrength: 0.1 }, { themes: ['grief'], genres: ['x'.repeat(200)] }, { themes: ['grief'], sort: 'random(); drop' },
      { themes: ['grief'], yearFrom: 1200 }, { themes: ['grief'], match: 'maybe' },
    ]) expect(() => validateIntelligentRules(bad), JSON.stringify(bad)).toThrow()
  })

  describe('lifecycle', () => {
    let app: TestApp, db: TestDb, localNodeId: string, adminCookie: string, testDir: string
    let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
    let libA: string, libB: string
    const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET', url: string, cookie: string, payload?: unknown) => app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) })
    const data = (r: { body: string }) => JSON.parse(r.body).data
    beforeAll(async () => {
      ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('intel-intcoll'))
      alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
      libA = await createLocalLibrary(db, localNodeId, 'A', join(testDir, 'a')); libB = await createLocalLibrary(db, localNodeId, 'B', join(testDir, 'b'))
      await grant(db, libA, alice.id); await grant(db, libA, bob.id); await grant(db, libB, bob.id)
      seedItems(db, [
        { id: 'a1', library: libA, title: 'Grief One', year: 2001, genres: ['Drama'], overview: GRIEF },
        { id: 'a2', library: libA, title: 'Grief Two', year: 2012, genres: ['Drama'], overview: GRIEF },
        { id: 'a3', library: libA, title: 'Vault', year: 2005, genres: ['Crime'], overview: HEIST },
        { id: 'b1', library: libB, title: 'Grief Three', year: 2015, genres: ['Drama'], overview: GRIEF },
      ])
      rebuildSearchIndex(db)
    })
    afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

    it('cannot be created while Helix Intelligence is off, and evaluates to nothing if it is turned off later', async () => {
      expect((await send('POST', '/api/v1/collections', alice.cookie, { name: 'x', kind: 'intelligent', rules: { themes: ['grief'] } })).statusCode).toBe(400)
      writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
      const c = await send('POST', '/api/v1/collections', alice.cookie, { name: 'Grief nights', kind: 'intelligent', rules: { themes: ['grief'], sort: 'year' } })
      expect(c.statusCode).toBe(201)
      const id = data(c).id
      expect(data(await send('GET', `/api/v1/collections/${id}`, alice.cookie)).items.length).toBe(2)
      writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
      expect(data(await send('GET', `/api/v1/collections/${id}`, alice.cookie)).items.length).toBe(0)
      writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
    })

    it('evaluates per viewer inside their libraries; household visibility and private ownership are preserved', async () => {
      const house = await send('POST', '/api/v1/collections', adminCookie, { name: 'House grief', kind: 'intelligent', visibility: 'household', rules: { themes: ['grief'], sort: 'year' } })
      expect(house.statusCode).toBe(201)
      const hid = data(house).id
      const forAlice = data(await send('GET', `/api/v1/collections/${hid}`, alice.cookie)).items.map((i: { id: string }) => i.id)
      const forBob = data(await send('GET', `/api/v1/collections/${hid}`, bob.cookie)).items.map((i: { id: string }) => i.id)
      expect(forAlice).toEqual(['a2', 'a1'])
      expect(forBob).toEqual(['b1', 'a2', 'a1'])
      // members cannot create household collections or edit the household one
      expect((await send('POST', '/api/v1/collections', alice.cookie, { name: 'n', kind: 'intelligent', visibility: 'household', rules: { themes: ['grief'] } })).statusCode).toBe(403)
      expect((await send('PATCH', `/api/v1/collections/${hid}`, alice.cookie, { rules: { themes: ['heist'] } })).statusCode).toBe(403)
      // private stays private
      const mine = data(await send('POST', '/api/v1/collections', alice.cookie, { name: 'Mine', kind: 'intelligent', rules: { themes: ['heist'] } })).id
      expect((await send('GET', `/api/v1/collections/${mine}`, bob.cookie)).statusCode).toBe(404)
      // invalid and free-form rules never reach evaluation
      expect((await send('PATCH', `/api/v1/collections/${mine}`, alice.cookie, { rules: { themes: ['heist'], sql: '1=1' } })).statusCode).toBe(400)
      expect((await send('PATCH', `/api/v1/collections/${mine}`, alice.cookie, { rules: { themes: ['grief'], excludeThemes: ['heist'], yearFrom: 2010 } })).statusCode).toBe(200)
      expect(data(await send('GET', `/api/v1/collections/${mine}`, alice.cookie)).items.map((i: { id: string }) => i.id)).toEqual(['a2'])
    })

    it('revocation applies on the next read', async () => {
      const hid = data(await send('GET', '/api/v1/collections', bob.cookie)).find((c: { name: string }) => c.name === 'House grief').id
      expect(data(await send('GET', `/api/v1/collections/${hid}`, bob.cookie)).items.length).toBe(3)
      db.run(sql`DELETE FROM library_permissions WHERE library_id = ${libB} AND user_id = ${bob.id}`)
      expect(data(await send('GET', `/api/v1/collections/${hid}`, bob.cookie)).items.map((i: { id: string }) => i.id)).toEqual(['a2', 'a1'])
    })

    it('unwatched applies to the viewer’s own history only', async () => {
      const id = data(await send('POST', '/api/v1/collections', alice.cookie, { name: 'Fresh', kind: 'intelligent', rules: { themes: ['grief'], unwatched: true, sort: 'year' } })).id
      db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at, revision) VALUES (${randomUUID()}, ${alice.id}, 'a1', 0, 100, 1, ${new Date().toISOString()}, 1)`)
      expect(data(await send('GET', `/api/v1/collections/${id}`, alice.cookie)).items.map((i: { id: string }) => i.id)).toEqual(['a2'])
      db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at, revision) VALUES (${randomUUID()}, ${bob.id}, 'a2', 0, 100, 1, ${new Date().toISOString()}, 1)`)
      expect(data(await send('GET', `/api/v1/collections/${id}`, alice.cookie)).items.map((i: { id: string }) => i.id)).toEqual(['a2'])
    })
  })
})
