/**
 * Wave II Phase 3 — living media library.
 *
 * Scanner change detection, year/edition-aware matching, progress and cancellation;
 * metadata field locks and credits; FTS search and filtered browse with permission
 * scoping; collections with household privacy. Files are synthetic placeholders
 * (stream analysis is disabled in the test environment).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { join } from 'path'
import { writeFileSync, mkdirSync, rmSync, utimesSync, appendFileSync, renameSync } from 'fs'
import { eq, sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { scanLibrary } from '../src/services/scanner'
import { mediaItems, mediaFiles, mediaVersions, libraries, nodes, users, watchStates, collections } from '../src/db/schema'
import { beginScan, endScan, resetScanState, ScanCancelledError } from '../src/services/library/scanProgress'
import { applyProviderMetadata } from '../src/services/library/metadataStore'
import { creditsToPeople } from '../src/services/metadata/providers/tmdb'
import { registerSearchProvider, unregisterSearchProvider, fuseRankings } from '../src/services/library/search'
import { toFtsQuery, rebuildSearchIndex, ensureSearchIndex, resetSearchIndexState } from '../src/services/library/searchIndex'
import type { Library } from '@helix/shared'

let app: TestApp
let db: TestDb
let localNodeId: string
let adminCookie: string
let testDir: string
let alice: { id: string; cookie: string }
let bob: { id: string; cookie: string }
let moviesLib: string
let tvLib: string
let privateLib: string
let moviesRoot: string

function touch(path: string, body = 'x') {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, body)
}

async function lib(id: string): Promise<Library> {
  const [l] = await db.select().from(libraries).where(eq(libraries.id, id))
  return l as unknown as Library
}

async function itemByTitle(title: string, year?: number) {
  const rows = await db.select().from(mediaItems).where(eq(mediaItems.title, title))
  return year === undefined ? rows : rows.filter((r) => r.year === year)
}

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) })

beforeAll(async () => {
  ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('living-library'))
  alice = await createUser(db, app, 'alice')
  bob = await createUser(db, app, 'bob')

  moviesRoot = join(testDir, 'movies')
  touch(join(moviesRoot, 'Dune (1984)', 'Dune (1984).mkv'))
  touch(join(moviesRoot, 'Dune (2021)', 'Dune (2021).mkv'))
  touch(join(moviesRoot, 'Blade Runner (1982)', 'Blade Runner (1982).mkv'))
  touch(join(moviesRoot, 'Blade Runner (1982)', 'Blade Runner (1982) - Final Cut.mkv'))
  touch(join(moviesRoot, 'Amélie (2001)', 'Amélie (2001).mp4'))
  touch(join(moviesRoot, 'Fargo (1996)', 'Fargo (1996).mkv'))
  moviesLib = await createLocalLibrary(db, localNodeId, 'Movies', moviesRoot)

  const tvRoot = join(testDir, 'tv')
  touch(join(tvRoot, 'Fargo', 'Season 1', 'Fargo - S01E01 - The Crocodile Dilemma.mkv'))
  touch(join(tvRoot, 'Fargo', 'Season 1', 'Fargo - S01E02 - The Rooster Prince.mkv'))
  touch(join(tvRoot, 'Fargo (1996).mkv')) // a film with the show's title in the same library
  tvLib = await createLocalLibrary(db, localNodeId, 'TV', tvRoot, 'tv')

  const privRoot = join(testDir, 'private')
  touch(join(privRoot, 'Secret Film (2010)', 'Secret Film (2010).mkv'))
  privateLib = await createLocalLibrary(db, localNodeId, 'Private', privRoot)

  await scanLibrary(await lib(moviesLib), localNodeId, db)
  await scanLibrary(await lib(tvLib), localNodeId, db)
  await scanLibrary(await lib(privateLib), localNodeId, db)

  // alice: movies + tv. bob: movies only. Nobody but admin sees "Private".
  await grant(db, moviesLib, alice.id)
  await grant(db, tvLib, alice.id)
  await grant(db, moviesLib, bob.id)
})

afterAll(async () => {
  await app.close()
  rmSync(testDir, { recursive: true, force: true })
})

afterEach(() => resetScanState())

// ─── Scanner ──────────────────────────────────────────────────────────────────

describe('scanner matching', () => {
  it('keeps films with the same title but different years apart', async () => {
    expect(await itemByTitle('Dune', 1984)).toHaveLength(1)
    expect(await itemByTitle('Dune', 2021)).toHaveLength(1)
  })

  it('groups editions as labelled versions of one film', async () => {
    const [br] = await itemByTitle('Blade Runner', 1982)
    const versions = await db.select().from(mediaVersions).where(eq(mediaVersions.media_item_id, br.id))
    expect(versions.map((v) => v.label).sort()).toEqual(['Final Cut', null].sort())
    expect(await itemByTitle('Blade Runner')).toHaveLength(1)
  })

  it('never merges a film into a show with the same title in one library', async () => {
    const fargo = (await itemByTitle('Fargo')).filter((r) => r.library_id === tvLib)
    expect(fargo.map((r) => r.kind).sort()).toEqual(['movie', 'show'])
  })
})

describe('scanner change detection', () => {
  it('skips unchanged files, refreshes changed ones and never deletes missing ones', async () => {
    const l = await lib(moviesLib)
    const first = await scanLibrary(l, localNodeId, db)
    expect(first).toMatchObject({ added: 0, updated: 0 })

    const target = join(moviesRoot, 'Dune (2021)', 'Dune (2021).mkv')
    const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.path, target))
    await db.update(mediaFiles).set({ probed_at: 123, probe_status: 'ok' }).where(eq(mediaFiles.id, file.id))
    appendFileSync(target, 'more bytes')
    const future = new Date(Date.now() + 60_000)
    utimesSync(target, future, future)

    const second = await scanLibrary(l, localNodeId, db)
    expect(second.updated).toBe(1)
    const [after] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, file.id))
    expect(after.probed_at).toBeNull()
    expect(after.size_bytes).toBe(1 + 'more bytes'.length)

    // Missing: marked, row and item kept; reappearing clears the mark.
    const moved = `${target}.away`
    renameSync(target, moved)
    await scanLibrary(l, localNodeId, db)
    const [missing] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, file.id))
    expect(missing.missing_at).not.toBeNull()
    renameSync(moved, target)
    await scanLibrary(l, localNodeId, db)
    const [back] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, file.id))
    expect(back.missing_at).toBeNull()
  })

  it('records a baseline for files indexed before change tracking without re-analysing them', async () => {
    const target = join(moviesRoot, 'Dune (1984)', 'Dune (1984).mkv')
    await db.update(mediaFiles).set({ mtime_ms: null, probed_at: 5 }).where(eq(mediaFiles.path, target))
    const res = await scanLibrary(await lib(moviesLib), localNodeId, db)
    expect(res.updated).toBe(0)
    const [f] = await db.select().from(mediaFiles).where(eq(mediaFiles.path, target))
    expect(f.mtime_ms).not.toBeNull()
    expect(f.probed_at).toBe(5)
  })

  it('stops at a file boundary when cancelled', async () => {
    const p = beginScan(moviesLib)
    p.cancelRequested = true
    await expect(scanLibrary(await lib(moviesLib), localNodeId, db, p)).rejects.toBeInstanceOf(ScanCancelledError)
    endScan(p, 'cancelled')
  })
})

describe('scan routes', () => {
  it('refuses a second concurrent scan and remote libraries', async () => {
    const p = beginScan(moviesLib)
    const res = await send('POST', `/api/v1/libraries/${moviesLib}/scan`, adminCookie)
    expect(res.statusCode).toBe(409)
    endScan(p, 'completed')

    const remoteNode = crypto.randomUUID()
    const now = new Date().toISOString()
    await db.insert(nodes).values({ id: remoteNode, name: 'Peer', kind: 'remote', base_url: 'http://peer:3001', status: 'online', created_at: now, updated_at: now })
    const remoteLib = crypto.randomUUID()
    await db.insert(libraries).values({ id: remoteLib, node_id: remoteNode, name: 'Remote', kind: 'movies', root_path: `remote://${remoteNode}`, scan_status: 'idle', created_at: now, updated_at: now })
    const r2 = await send('POST', `/api/v1/libraries/${remoteLib}/scan`, adminCookie)
    expect(r2.statusCode).toBe(409)
  })

  it('reports progress, then the last result; cancel needs a running scan', async () => {
    expect((await send('POST', `/api/v1/libraries/${moviesLib}/scan/cancel`, adminCookie)).statusCode).toBe(409)
    expect((await send('POST', `/api/v1/libraries/${moviesLib}/scan/cancel`, alice.cookie)).statusCode).toBe(403)
    const start = await send('POST', `/api/v1/libraries/${moviesLib}/scan`, adminCookie)
    expect(start.statusCode).toBe(200)
    let status: { scan_status: string; lastScan: { outcome: string } | null } | null = null
    for (let i = 0; i < 100; i++) {
      const s = await get(`/api/v1/libraries/${moviesLib}/scan-status`, adminCookie)
      status = s.json().data
      if (status!.lastScan) break
      await new Promise((r) => setTimeout(r, 20))
    }
    expect(status!.lastScan!.outcome).toBe('completed')
    expect(status!.scan_status).toBe('idle')
  })
})

// ─── Metadata ────────────────────────────────────────────────────────────────

describe('metadata quality and locks', () => {
  it('stores genres and credits from providers', async () => {
    const [dune] = await itemByTitle('Dune', 2021)
    await applyProviderMetadata(db, dune.id, { overview: 'Spice and sand.' }, { metadata_status: 'matched' }, {
      genres: ['Science Fiction', 'Adventure', 'science fiction'],
      people: creditsToPeople({
        cast: [{ name: 'Timothée Chalamet', character: 'Paul', order: 0 }, { name: 'Rebecca Ferguson', character: 'Jessica', order: 1 }],
        crew: [{ name: 'Denis Villeneuve', job: 'Director', department: 'Directing' }, { name: 'Grip Person', job: 'Grip', department: 'Crew' }],
      }),
    })
    const res = await get(`/api/v1/media/${dune.id}/credits`, alice.cookie)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data.genres).toEqual(['Adventure', 'Science Fiction'])
    expect(data.people.map((p: { name: string; role: string }) => `${p.role}:${p.name}`)).toEqual([
      'director:Denis Villeneuve', 'cast:Timothée Chalamet', 'cast:Rebecca Ferguson',
    ])
    expect(data.lockedFields).toBeUndefined() // admin-only
  })

  it('locks hand-edited fields against provider updates until unlocked', async () => {
    const [br] = await itemByTitle('Blade Runner', 1982)
    const edit = await send('PATCH', `/api/v1/media/${br.id}/metadata`, adminCookie, { title: 'Blade Runner', overview: 'My notes', genres: ['Neo-noir'] })
    expect(edit.statusCode).toBe(200)
    expect(edit.json().data.lockedFields).toEqual(['genres', 'overview', 'title'])

    await applyProviderMetadata(db, br.id, { title: 'Provider Title', overview: 'Provider overview', year: 1982 }, { metadata_status: 'matched' }, { genres: ['Thriller'] })
    let [row] = await db.select().from(mediaItems).where(eq(mediaItems.id, br.id))
    expect(row.title).toBe('Blade Runner')
    expect(row.overview).toBe('My notes')
    expect((await get(`/api/v1/media/${br.id}/credits`, adminCookie)).json().data.genres).toEqual(['Neo-noir'])

    await send('PATCH', `/api/v1/media/${br.id}/metadata`, adminCookie, { unlock: ['overview'] })
    await applyProviderMetadata(db, br.id, { overview: 'Provider overview' }, {})
    ;[row] = await db.select().from(mediaItems).where(eq(mediaItems.id, br.id))
    expect(row.overview).toBe('Provider overview')
  })

  it('validates edits and restricts them to admins', async () => {
    const [br] = await itemByTitle('Blade Runner', 1982)
    expect((await send('PATCH', `/api/v1/media/${br.id}/metadata`, alice.cookie, { title: 'x' })).statusCode).toBe(403)
    expect((await send('PATCH', `/api/v1/media/${br.id}/metadata`, adminCookie, { poster_path: '/etc/passwd' })).statusCode).toBe(400)
    expect((await send('PATCH', `/api/v1/media/${br.id}/metadata`, adminCookie, { year: 'soon' })).statusCode).toBe(400)
    expect((await send('PATCH', `/api/v1/media/${br.id}/metadata`, adminCookie, { title: '  ' })).statusCode).toBe(400)
    expect((await send('PATCH', '/api/v1/media/nope/metadata', adminCookie, { title: 'x' })).statusCode).toBe(404)
  })

  it('hides credits of items in libraries the viewer cannot see', async () => {
    const [secret] = await itemByTitle('Secret Film', 2010)
    expect((await get(`/api/v1/media/${secret.id}/credits`, alice.cookie)).statusCode).toBe(404)
  })
})

// ─── Search ──────────────────────────────────────────────────────────────────

type Card = { id: string; title: string; kind: string; year: number | null; genres: string[]; available: boolean }
const search = async (cookie: string, qs: string) => {
  const res = await get(`/api/v1/search?${qs}`, cookie)
  expect(res.statusCode).toBe(200)
  return res.json().data as { items: Card[]; total: number; providers: string[] }
}

describe('search and browse', () => {
  it('finds by title prefix, diacritic-insensitively, and by person', async () => {
    expect((await search(alice.cookie, 'q=dune')).items.map((i) => i.year).sort()).toEqual([1984, 2021])
    expect((await search(alice.cookie, 'q=blad')).items[0].title).toBe('Blade Runner')
    expect((await search(alice.cookie, 'q=amelie')).items[0].title).toBe('Amélie')
    expect((await search(alice.cookie, 'q=villeneuve')).items.map((i) => i.title)).toEqual(['Dune'])
  })

  it('treats search operators as text', async () => {
    expect(toFtsQuery('"dune" OR * NEAR(')).toBe('"dune"* "or"* "near"*')
    const res = await search(alice.cookie, `q=${encodeURIComponent('dune" OR title:*')}`)
    expect(res.total).toBeGreaterThanOrEqual(0)
  })

  it('lifts episode matches to their show, and returns episodes when asked', async () => {
    const shows = await search(alice.cookie, 'q=crocodile')
    expect(shows.items.map((i) => `${i.kind}:${i.title}`)).toEqual(['show:Fargo'])
    const eps = await search(alice.cookie, 'q=crocodile&kind=episode')
    expect(eps.items.map((i) => i.kind)).toEqual(['episode'])
  })

  it('filters by genre, year and kind when browsing', async () => {
    const sf = await search(alice.cookie, 'genre=science%20fiction')
    expect(sf.items.map((i) => i.title)).toEqual(['Dune'])
    const eighties = await search(alice.cookie, 'year_from=1980&year_to=1989&sort=year')
    expect(eighties.items.map((i) => `${i.title} ${i.year}`)).toEqual(['Dune 1984', 'Blade Runner 1982'])
    const showsOnly = await search(alice.cookie, 'kind=show')
    expect(showsOnly.items.map((i) => i.title)).toEqual(['Fargo'])
  })

  it('never returns items outside the viewer\'s libraries', async () => {
    expect((await search(alice.cookie, 'q=secret')).total).toBe(0)
    expect((await search(adminCookie, 'q=secret')).total).toBe(1)
    expect((await search(bob.cookie, 'q=fargo')).items.map((i) => i.kind)).toEqual(['movie'])
    expect((await search(bob.cookie, `library_id=${privateLib}`)).total).toBe(0)
    const genres = (await get('/api/v1/genres', bob.cookie)).json().data
    expect(genres.map((g: { genre: string }) => g.genre)).toContain('Adventure')
  })

  it('filters unwatched for this viewer only', async () => {
    const [d84] = await itemByTitle('Dune', 1984)
    await db.insert(watchStates).values({ id: crypto.randomUUID(), user_id: alice.id, media_item_id: d84.id, position_seconds: 100, duration_seconds: 100, completed: true, updated_at: new Date().toISOString() })
    expect((await search(alice.cookie, 'q=dune&unwatched=true')).items.map((i) => i.year)).toEqual([2021])
    expect((await search(bob.cookie, 'q=dune&unwatched=true')).total).toBe(2)
  })

  it('rejects malformed parameters', async () => {
    for (const qs of ['kind=bogus', 'sort=random', 'year_from=abc', 'limit=1000']) {
      expect((await get(`/api/v1/search?${qs}`, alice.cookie)).statusCode).toBe(400)
    }
  })

  it('serialises cards without filesystem paths', async () => {
    const res = await get('/api/v1/search?q=dune', alice.cookie)
    expect(res.body).not.toContain(testDir)
    expect(res.body).not.toContain('root_path')
  })

  it('merges extension providers by rank fusion and still enforces permissions', async () => {
    const [secret] = await itemByTitle('Secret Film', 2010)
    const [amelie] = await itemByTitle('Amélie', 2001)
    registerSearchProvider({
      id: 'test-semantic',
      search: async () => [{ mediaItemId: secret.id, score: 1 }, { mediaItemId: amelie.id, score: 0.9 }],
    })
    try {
      const res = await search(alice.cookie, 'q=romance')
      expect(res.providers).toEqual(['lexical', 'test-semantic'])
      expect(res.items.map((i) => i.title)).toEqual(['Amélie'])
    } finally {
      unregisterSearchProvider('test-semantic')
    }
    expect(fuseRankings([[{ mediaItemId: 'a', score: 1 }, { mediaItemId: 'b', score: 0 }], [{ mediaItemId: 'b', score: 1 }]])[0].mediaItemId).toBe('b')
  })

  it('rebuilds the derived index when it drifts', async () => {
    db.run(sql`DELETE FROM media_search`)
    ensureSearchIndex(db)
    expect((await search(alice.cookie, 'q=dune')).total).toBe(2)
    expect(rebuildSearchIndex(db)).toBeGreaterThan(5)
  })

  it('falls back to substring search when FTS is unavailable', async () => {
    resetSearchIndexState()
    db.run(sql`ALTER TABLE media_search RENAME TO media_search_off`)
    try {
      expect((await search(alice.cookie, 'q=une')).items.map((i) => i.title)).toEqual(['Dune', 'Dune'])
    } finally {
      db.run(sql`ALTER TABLE media_search_off RENAME TO media_search`)
      resetSearchIndexState()
    }
  })
})

// ─── Collections ─────────────────────────────────────────────────────────────

describe('collections', () => {
  it('keeps private collections private, even from admins', async () => {
    const created = await send('POST', '/api/v1/collections', alice.cookie, { name: 'Sand', description: 'Desert films' })
    expect(created.statusCode).toBe(201)
    const id = created.json().data.id
    const [dune] = await itemByTitle('Dune', 2021)
    expect((await send('POST', `/api/v1/collections/${id}/items`, alice.cookie, { media_item_id: dune.id })).statusCode).toBe(200)

    const mine = (await get(`/api/v1/collections/${id}`, alice.cookie)).json().data
    expect(mine.items.map((i: Card) => i.id)).toEqual([dune.id])
    expect(mine.editable).toBe(true)
    expect((await get(`/api/v1/collections/${id}`, bob.cookie)).statusCode).toBe(404)
    expect((await get(`/api/v1/collections/${id}`, adminCookie)).statusCode).toBe(404)
    expect((await send('DELETE', `/api/v1/collections/${id}`, adminCookie)).statusCode).toBe(404)
    expect((await get('/api/v1/collections', bob.cookie)).json().data.map((c: { id: string }) => c.id)).not.toContain(id)
  })

  it('household collections are admin-curated and filtered per viewer', async () => {
    expect((await send('POST', '/api/v1/collections', alice.cookie, { name: 'House', visibility: 'household' })).statusCode).toBe(403)
    const created = await send('POST', '/api/v1/collections', adminCookie, { name: 'Family picks', visibility: 'household' })
    const id = created.json().data.id
    const [fargoShow] = (await itemByTitle('Fargo')).filter((r) => r.kind === 'show')
    const [amelie] = await itemByTitle('Amélie', 2001)
    await send('POST', `/api/v1/collections/${id}/items`, adminCookie, { media_item_id: fargoShow.id })
    await send('POST', `/api/v1/collections/${id}/items`, adminCookie, { media_item_id: amelie.id })

    const asAlice = (await get(`/api/v1/collections/${id}`, alice.cookie)).json().data
    expect(asAlice.items.map((i: Card) => i.title)).toEqual(['Fargo', 'Amélie'])
    expect(asAlice.editable).toBe(false)
    const asBob = (await get(`/api/v1/collections/${id}`, bob.cookie)).json().data
    expect(asBob.items.map((i: Card) => i.title)).toEqual(['Amélie'])
    expect(asBob.itemCount).toBe(1)
    expect((await send('POST', `/api/v1/collections/${id}/items`, bob.cookie, { media_item_id: amelie.id })).statusCode).toBe(403)

    await send('PUT', `/api/v1/collections/${id}/order`, adminCookie, { order: [amelie.id, fargoShow.id] })
    expect((await get(`/api/v1/collections/${id}`, alice.cookie)).json().data.items.map((i: Card) => i.title)).toEqual(['Amélie', 'Fargo'])
  })

  it('cannot add media the user cannot see', async () => {
    const id = (await send('POST', '/api/v1/collections', bob.cookie, { name: 'Peek' })).json().data.id
    const [secret] = await itemByTitle('Secret Film', 2010)
    expect((await send('POST', `/api/v1/collections/${id}/items`, bob.cookie, { media_item_id: secret.id })).statusCode).toBe(404)
  })

  it('smart collections evaluate validated rules per viewer', async () => {
    expect((await send('POST', '/api/v1/collections', alice.cookie, { name: 'Bad', kind: 'smart', rules: { sql: 'DROP' } })).statusCode).toBe(400)
    expect((await send('POST', '/api/v1/collections', alice.cookie, { name: 'Bad', kind: 'smart', rules: { yearFrom: 'old' } })).statusCode).toBe(400)
    const res = await send('POST', '/api/v1/collections', alice.cookie, { name: '80s', kind: 'smart', rules: { yearFrom: 1980, yearTo: 1989, sort: 'year' } })
    expect(res.statusCode).toBe(201)
    const id = res.json().data.id
    const detail = (await get(`/api/v1/collections/${id}`, alice.cookie)).json().data
    expect(detail.items.map((i: Card) => i.year)).toEqual([1984, 1982])
    expect((await send('POST', `/api/v1/collections/${id}/items`, alice.cookie, { media_item_id: detail.items[0].id })).statusCode).toBe(400)
  })

  it('reports membership for the add-to-collection menu', async () => {
    const [dune] = await itemByTitle('Dune', 2021)
    const list = (await get(`/api/v1/media/${dune.id}/collections`, alice.cookie)).json().data
    expect(list.find((c: { name: string }) => c.name === 'Sand').contains).toBe(true)
    expect(list.some((c: { name: string }) => c.name === '80s')).toBe(false) // smart: not addable
  })

  it('removes a user\'s private collections with the user', async () => {
    const before = await db.select().from(collections).where(eq(collections.owner_user_id, bob.id))
    expect(before.length).toBeGreaterThan(0)
    await db.delete(users).where(eq(users.id, bob.id))
    expect(await db.select().from(collections).where(eq(collections.owner_user_id, bob.id))).toHaveLength(0)
  })
})
