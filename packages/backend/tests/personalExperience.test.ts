/**
 * Wave II Phase 4 — personal experience with two synthetic household members.
 *
 * Personal Home rows, watchlist, history, deterministic local recommendations and
 * preferences — and that none of them leak between members or past library
 * permissions.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { writeFileSync, mkdirSync, rmSync } from 'fs'
import { eq, and } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { scanLibrary } from '../src/services/scanner'
import { mediaItems, libraries, libraryPermissions, watchStates } from '../src/db/schema'
import { applyProviderMetadata, type PersonCredit } from '../src/services/library/metadataStore'
import { recommend } from '../src/services/viewer/recommendations'
import type { Library } from '@helix/shared'

let app: TestApp
let db: TestDb
let localNodeId: string
let adminCookie: string
let testDir: string
let alice: { id: string; cookie: string }
let bob: { id: string; cookie: string }
let moviesLib: string
let kidsLib: string
const id: Record<string, string> = {}

const CATALOG: Array<[string, number, string[], PersonCredit[]]> = [
  ['Dune', 2021, ['Science Fiction', 'Adventure'], [{ name: 'Denis Villeneuve', role: 'director' }, { name: 'Timothée Chalamet', role: 'cast' }]],
  ['Arrival', 2016, ['Science Fiction', 'Drama'], [{ name: 'Denis Villeneuve', role: 'director' }, { name: 'Amy Adams', role: 'cast' }]],
  ['Blade Runner 2049', 2017, ['Science Fiction'], [{ name: 'Denis Villeneuve', role: 'director' }, { name: 'Ryan Gosling', role: 'cast' }]],
  ['Amélie', 2001, ['Romance', 'Comedy'], [{ name: 'Jean-Pierre Jeunet', role: 'director' }, { name: 'Audrey Tautou', role: 'cast' }]],
  ['Delicatessen', 1991, ['Comedy'], [{ name: 'Jean-Pierre Jeunet', role: 'director' }]],
  ['La La Land', 2016, ['Romance', 'Music'], [{ name: 'Damien Chazelle', role: 'director' }, { name: 'Ryan Gosling', role: 'cast' }]],
]

function touch(path: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'x')
}

async function lib(libId: string): Promise<Library> {
  const [l] = await db.select().from(libraries).where(eq(libraries.id, libId))
  return l as unknown as Library
}

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'PUT' | 'DELETE' | 'POST', url: string, cookie: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })

async function watch(cookie: string, itemId: string, position: number, duration = 100, completed = false) {
  const res = await send('PUT', `/api/v1/watchstate/${itemId}`, cookie, { position_seconds: position, duration_seconds: duration, completed })
  expect(res.statusCode).toBe(200)
}

type Row = { id: string; kind: string; title: string; items: Array<{ id: string; title: string }>; reasons?: Record<string, string> }
async function home(cookie: string): Promise<Row[]> {
  const res = await get('/api/v1/home', cookie)
  expect(res.statusCode).toBe(200)
  return res.json().data.rows
}
const titles = (row: Row | undefined) => row?.items.map((i) => i.title) ?? []

beforeAll(async () => {
  ;({ app, db, localNodeId, adminCookie, testDir } = await createTestApp('personal'))
  alice = await createUser(db, app, 'alice')
  bob = await createUser(db, app, 'bob')

  const moviesRoot = join(testDir, 'movies')
  for (const [title, year] of CATALOG) touch(join(moviesRoot, `${title} (${year})`, `${title} (${year}).mkv`))
  moviesLib = await createLocalLibrary(db, localNodeId, 'Movies', moviesRoot)
  const kidsRoot = join(testDir, 'kids')
  touch(join(kidsRoot, 'Paddington (2014)', 'Paddington (2014).mkv'))
  kidsLib = await createLocalLibrary(db, localNodeId, 'Kids', kidsRoot)
  const tvRoot = join(testDir, 'tv')
  for (const n of [1, 2, 3]) touch(join(tvRoot, 'Fargo', 'Season 1', `Fargo - S01E0${n} - Part ${n}.mkv`))
  const tvLib = await createLocalLibrary(db, localNodeId, 'TV', tvRoot, 'tv')

  for (const l of [moviesLib, kidsLib, tvLib]) await scanLibrary(await lib(l), localNodeId, db)

  for (const [title, year, genres, people] of CATALOG) {
    const [row] = await db.select().from(mediaItems).where(and(eq(mediaItems.title, title), eq(mediaItems.year, year)))
    id[title] = row.id
    await applyProviderMetadata(db, row.id, {}, {}, { genres, people })
  }
  const [pad] = await db.select().from(mediaItems).where(eq(mediaItems.title, 'Paddington'))
  id.Paddington = pad.id
  await applyProviderMetadata(db, pad.id, {}, {}, { genres: ['Family', 'Comedy'], people: [{ name: 'Paul King', role: 'director' }] })
  for (const n of [1, 2, 3]) {
    const [ep] = await db.select().from(mediaItems).where(and(eq(mediaItems.kind, 'episode'), eq(mediaItems.episode_number, n)))
    id[`E${n}`] = ep.id
  }

  // alice: movies, kids, tv. bob: movies, tv (no kids).
  for (const l of [moviesLib, kidsLib, tvLib]) await grant(db, l, alice.id)
  for (const l of [moviesLib, tvLib]) await grant(db, l, bob.id)
})

afterAll(async () => {
  await app.close()
  rmSync(testDir, { recursive: true, force: true })
})

describe('cold start', () => {
  it('a member with no activity gets catalog rows and no recommendations', async () => {
    const rows = await home(bob.cookie)
    expect(rows.map((r) => r.kind)).toEqual(['recently_added'])
    expect(titles(rows[0])).not.toContain('Paddington')
    const recs = (await get('/api/v1/me/recommendations', bob.cookie)).json().data
    expect(recs.items).toEqual([])
  })
})

describe('recommendations', () => {
  it('are explained, deterministic and built from the member’s own viewing', async () => {
    await watch(alice.cookie, id.Dune, 100, 100, true)
    const first = (await get('/api/v1/me/recommendations', alice.cookie)).json().data
    expect(first.items.slice(0, 2).map((i: { title: string }) => i.title)).toEqual(['Blade Runner 2049', 'Arrival'])
    expect(first.reasons[id.Arrival]).toBe('Because you watched Dune')
    expect(first.items.map((i: { title: string }) => i.title)).not.toContain('Dune') // finished
    const again = (await get('/api/v1/me/recommendations', alice.cookie)).json().data
    expect(again).toEqual(first)

    const rows = await home(alice.cookie)
    const because = rows.find((r) => r.id === `because:${id.Dune}`)
    expect(because?.title).toBe('Because you watched Dune')
    expect(titles(because).slice(0, 2)).toEqual(['Blade Runner 2049', 'Arrival'])
  })

  it('one member’s viewing never changes another member’s suggestions', async () => {
    const viewable = [moviesLib, kidsLib]
    const before = recommend(db, { userId: alice.id, viewableLibraryIds: viewable })
    await watch(bob.cookie, id['Amélie'], 100, 100, true)
    await watch(bob.cookie, id['La La Land'], 95, 100, false)
    const after = recommend(db, { userId: alice.id, viewableLibraryIds: viewable })
    expect(after).toEqual(before)

    const bobRecs = (await get('/api/v1/me/recommendations', bob.cookie)).json().data
    expect(bobRecs.items[0].title).toBe('Delicatessen')
    expect(bobRecs.reasons[id.Delicatessen]).toBe('Because you watched Amélie')
  })

  it('never suggests titles outside the member’s libraries', async () => {
    // bob likes comedy; Paddington is a comedy in a library bob cannot see.
    const bobRecs = (await get('/api/v1/me/recommendations?limit=50', bob.cookie)).json().data
    expect(bobRecs.items.map((i: { title: string }) => i.title)).not.toContain('Paddington')
    await watch(alice.cookie, id.Delicatessen, 100, 100, true)
    const aliceRecs = (await get('/api/v1/me/recommendations?limit=50', alice.cookie)).json().data
    expect(aliceRecs.items.map((i: { title: string }) => i.title)).toContain('Paddington')
  })

  it('ignores barely-started titles as taste signals', async () => {
    const fresh = await createUser(db, app, 'carol')
    await grant(db, moviesLib, fresh.id)
    await watch(fresh.cookie, id.Dune, 5, 100, false)
    expect((await get('/api/v1/me/recommendations', fresh.cookie)).json().data.items).toEqual([])
  })
})

describe('watchlist', () => {
  it('is personal, permission-checked and drops finished films', async () => {
    expect((await send('PUT', `/api/v1/me/watchlist/${id.Arrival}`, alice.cookie)).statusCode).toBe(200)
    expect((await send('PUT', `/api/v1/me/watchlist/${id.Arrival}`, alice.cookie)).statusCode).toBe(200) // idempotent
    expect((await get(`/api/v1/me/watchlist/${id.Arrival}`, alice.cookie)).json().data.onWatchlist).toBe(true)
    expect((await get(`/api/v1/me/watchlist/${id.Arrival}`, bob.cookie)).json().data.onWatchlist).toBe(false)

    const mine = (await get('/api/v1/me/watchlist', alice.cookie)).json().data
    expect(mine.items.map((i: { title: string }) => i.title)).toEqual(['Arrival'])
    expect((await get(`/api/v1/me/watchlist?user_id=${alice.id}`, bob.cookie)).json().data.items).toEqual([])
    expect((await send('PUT', `/api/v1/me/watchlist/${id.Paddington}`, bob.cookie)).statusCode).toBe(404)

    // On the watchlist ⇒ shown in its own row, not as a recommendation.
    const rows = await home(alice.cookie)
    expect(titles(rows.find((r) => r.kind === 'watchlist'))).toEqual(['Arrival'])
    expect(titles(rows.find((r) => r.kind === 'recommended'))).not.toContain('Arrival')

    await watch(alice.cookie, id.Arrival, 100, 100, true)
    expect((await get('/api/v1/me/watchlist', alice.cookie)).json().data.items).toEqual([])
    await send('DELETE', `/api/v1/me/watchlist/${id.Arrival}`, alice.cookie)
  })

  it('hides entries when library access is revoked and restores them with access', async () => {
    await send('PUT', `/api/v1/me/watchlist/${id.Paddington}`, alice.cookie)
    await db.delete(libraryPermissions).where(and(eq(libraryPermissions.user_id, alice.id), eq(libraryPermissions.library_id, kidsLib)))
    expect((await get('/api/v1/me/watchlist', alice.cookie)).json().data.items).toEqual([])
    expect(JSON.stringify(await home(alice.cookie))).not.toContain('Paddington')
    await grant(db, kidsLib, alice.id)
    expect((await get('/api/v1/me/watchlist', alice.cookie)).json().data.items.map((i: { title: string }) => i.title)).toEqual(['Paddington'])
  })
})

describe('history', () => {
  it('shows only the member’s own viewing and removal is scoped to them', async () => {
    const aliceHist = (await get('/api/v1/me/history', alice.cookie)).json().data
    expect(aliceHist.items.map((i: { title: string }) => i.title)).toEqual(expect.arrayContaining(['Dune', 'Arrival', 'Delicatessen']))
    expect(aliceHist.items.map((i: { title: string }) => i.title)).not.toContain('Amélie')

    await watch(bob.cookie, id.Dune, 50, 100, false)
    expect((await send('DELETE', `/api/v1/me/history/${id['La La Land']}`, alice.cookie)).statusCode).toBe(404)
    expect((await send('DELETE', `/api/v1/me/history/${id.Dune}`, alice.cookie)).statusCode).toBe(200)
    const [bobDune] = await db.select().from(watchStates).where(and(eq(watchStates.user_id, bob.id), eq(watchStates.media_item_id, id.Dune)))
    expect(bobDune.position_seconds).toBe(50)
    expect((await get('/api/v1/me/history', alice.cookie)).json().data.items.map((i: { title: string }) => i.title)).not.toContain('Dune')
  })

  it('opening a title or asking how to play it records nothing', async () => {
    const before = (await get('/api/v1/me/history', bob.cookie)).json().data.total
    await get(`/api/v1/media/${id.Arrival}`, bob.cookie)
    await send('POST', `/api/v1/media/${id.Arrival}/playback-decision`, bob.cookie, {})
    expect((await get('/api/v1/me/history', bob.cookie)).json().data.total).toBe(before)
  })
})

describe('continue watching and next up', () => {
  it('offers the next episode after a finished one, and moves it to Continue once started', async () => {
    await watch(alice.cookie, id.E1, 100, 100, true)
    let rows = await home(alice.cookie)
    expect(rows.find((r) => r.kind === 'next_up')?.items.map((i) => i.id)).toEqual([id.E2])

    await watch(alice.cookie, id.E2, 40, 100, false)
    rows = await home(alice.cookie)
    expect(rows[0].kind).toBe('continue')
    expect(rows[0].items.map((i) => i.id)).toContain(id.E2)
    expect(rows.find((r) => r.kind === 'next_up')).toBeUndefined()
  })
})

describe('preferences', () => {
  it('hide rows and switch recommendations off for that member only', async () => {
    const put = (cookie: string, body: object) => send('PUT', '/api/v1/me/preferences', cookie, body)
    expect((await put(alice.cookie, { homeHiddenRows: ['recently_added', 'bogus'] })).statusCode).toBe(400)
    expect((await put(alice.cookie, { autoplayNext: 'yes' })).statusCode).toBe(400)
    const ok = await put(alice.cookie, { homeHiddenRows: ['recently_added'], recommendationsEnabled: false, autoplayNext: false })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().data).toMatchObject({ autoplayNext: false, recommendationsEnabled: false, homeHiddenRows: ['recently_added'] })

    const rows = await home(alice.cookie)
    expect(rows.some((r) => ['recently_added', 'recommended', 'because'].includes(r.kind))).toBe(false)
    expect((await get('/api/v1/me/recommendations', alice.cookie)).json().data.enabled).toBe(false)

    const bobPrefs = (await get('/api/v1/me/preferences', bob.cookie)).json().data
    expect(bobPrefs).toMatchObject({ autoplayNext: true, recommendationsEnabled: true, homeHiddenRows: [] })
    expect((await home(bob.cookie)).some((r) => r.kind === 'recently_added')).toBe(true)
  })

  it('household collections appear on every member’s Home, filtered per member', async () => {
    const c = (await send('POST', '/api/v1/collections', adminCookie, { name: 'Friday night', visibility: 'household' })).json().data
    await send('POST', `/api/v1/collections/${c.id}/items`, adminCookie, { media_item_id: id.Paddington })
    await send('POST', `/api/v1/collections/${c.id}/items`, adminCookie, { media_item_id: id.Delicatessen })
    const bobRow = (await home(bob.cookie)).find((r) => r.id === `collection:${c.id}`)
    expect(titles(bobRow)).toEqual(['Delicatessen'])
  })

  it('cards on Home carry no filesystem paths', async () => {
    const res = await get('/api/v1/home', bob.cookie)
    expect(res.body).not.toContain(testDir)
  })
})
