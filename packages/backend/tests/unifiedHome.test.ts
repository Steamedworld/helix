/**
 * Wave II Phase 5 — Unified Home rules (single database, synthetic Trusted Home rows).
 *
 * Equivalence is conservative, permission-bounded and never merges two items on the
 * same Home; source selection never picks an offline or unsupported Home; non-admin
 * clients never receive filesystem paths.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { eq } from 'drizzle-orm'
import { createTestApp, createUser, grant, type TestApp, type TestDb } from './helpers/fixtures'
import { nodes, libraries, mediaItems, mediaVersions, mediaFiles } from '../src/db/schema'
import { unifyIds, equivalentCopies } from '../src/services/library/unify'
import { recommend } from '../src/services/viewer/recommendations'
import { applyProviderMetadata } from '../src/services/library/metadataStore'

let app: TestApp
let db: TestDb
let localNodeId: string
let testDir: string
let alice: { id: string; cookie: string }
let remoteNode: string
let localLib: string
let remoteLib: string
const now = new Date().toISOString()

async function addLibrary(nodeId: string, name: string): Promise<string> {
  const id = crypto.randomUUID()
  await db.insert(libraries).values({ id, node_id: nodeId, name, kind: 'movies', root_path: nodeId === localNodeId ? `/srv/${name}` : `remote://${nodeId}`, scan_status: 'idle', created_at: now, updated_at: now })
  return id
}

async function addItem(libId: string, nodeId: string, title: string, year: number | null, opts: { kind?: 'movie' | 'show'; tmdb?: string; file?: boolean; height?: number } = {}): Promise<string> {
  const id = crypto.randomUUID()
  await db.insert(mediaItems).values({ id, library_id: libId, kind: opts.kind ?? 'movie', title, year, external_tmdb_id: opts.tmdb ?? null, created_at: now, updated_at: now })
  if (opts.file !== false && (opts.kind ?? 'movie') === 'movie') {
    const v = crypto.randomUUID()
    await db.insert(mediaVersions).values({ id: v, media_item_id: id, resolution_height: opts.height ?? 1080, created_at: now, updated_at: now })
    await db.insert(mediaFiles).values({ id: crypto.randomUUID(), node_id: nodeId, library_id: libId, media_item_id: id, media_version_id: v, path: `/srv/secret/${id}.mkv`, filename: `${id}.mkv`, extension: 'mkv', discovered_at: now, updated_at: now })
  }
  return id
}

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })

beforeAll(async () => {
  ;({ app, db, localNodeId, testDir } = await createTestApp('unified'))
  alice = await createUser(db, app, 'alice')
  remoteNode = crypto.randomUUID()
  await db.insert(nodes).values({ id: remoteNode, name: 'Cabin', kind: 'remote', base_url: 'http://cabin.test:3001', status: 'online', capabilities_json: JSON.stringify({ supportsRemotePlayback: true, supportsSignedPlaybackUrls: true }), created_at: now, updated_at: now })
  localLib = await addLibrary(localNodeId, 'Films')
  remoteLib = await addLibrary(remoteNode, 'Cabin Films')
  await grant(db, localLib, alice.id)
  await grant(db, remoteLib, alice.id)
})

afterAll(async () => {
  await app.close()
  rmSync(testDir, { recursive: true, force: true })
})

describe('equivalence', () => {
  it('groups same kind + title + year across Homes, local copy represents', async () => {
    const local = await addItem(localLib, localNodeId, 'Heat', 1995)
    const remote = await addItem(remoteLib, remoteNode, 'heat ', 1995)
    const u = unifyIds(db, [remote, local], localNodeId, [localLib, remoteLib])
    expect(u.ids).toEqual([local])
    expect(u.alsoOn.get(local)).toEqual(['Cabin'])
    expect(u.repOf.get(remote)).toBe(local)
  })

  it('groups by TMDB id even when titles differ', async () => {
    const local = await addItem(localLib, localNodeId, 'Seven', 1995, { tmdb: '807' })
    const remote = await addItem(remoteLib, remoteNode, 'Se7en', 1995, { tmdb: '807' })
    expect(equivalentCopies(db, remote, null).map((c) => c.id)).toEqual([remote, local])
  })

  it('does not merge a different year, a different kind, or an unknown year', async () => {
    const a = await addItem(localLib, localNodeId, 'Solaris', 1972)
    const b = await addItem(remoteLib, remoteNode, 'Solaris', 2002)
    const c = await addItem(remoteLib, remoteNode, 'Solaris', 1972, { kind: 'show' })
    const d = await addItem(localLib, localNodeId, 'Untitled', null)
    const e = await addItem(remoteLib, remoteNode, 'Untitled', null)
    expect(unifyIds(db, [a, b, c, d, e], localNodeId, null).ids).toEqual([a, b, c, d, e])
  })

  it('splits a group that would hold two copies on the same Home (ambiguous)', async () => {
    const x = await addItem(localLib, localNodeId, 'Crash', 2004)
    const y = await addItem(localLib, localNodeId, 'Crash', 2004)
    const z = await addItem(remoteLib, remoteNode, 'Crash', 2004)
    expect(unifyIds(db, [x, y, z], localNodeId, null).ids).toEqual([x, y, z])
  })

  it('never reveals a copy in a library the viewer cannot see', async () => {
    const hidden = await addLibrary(remoteNode, 'Cabin Private')
    const local = await addItem(localLib, localNodeId, 'Ran', 1985)
    await addItem(hidden, remoteNode, 'Ran', 1985)
    const u = unifyIds(db, [local], localNodeId, [localLib, remoteLib])
    expect(u.alsoOn.get(local)).toBeUndefined()
    expect(equivalentCopies(db, local, [localLib, remoteLib])).toHaveLength(1)
  })
})

describe('sources', () => {
  it('prefers this Home, then an online Trusted Home, never an offline one', async () => {
    const local = await addItem(localLib, localNodeId, 'Alien', 1979, { height: 720 })
    const remote = await addItem(remoteLib, remoteNode, 'Alien', 1979, { height: 2160 })
    let r = (await get(`/api/v1/media/${remote}/sources`, alice.cookie)).json().data
    expect(r.chosen.mediaItemId).toBe(local) // local wins even at lower resolution

    await db.update(mediaFiles).set({ missing_at: Date.now() }).where(eq(mediaFiles.media_item_id, local))
    r = (await get(`/api/v1/media/${local}/sources`, alice.cookie)).json().data
    expect(r.chosen).toMatchObject({ mediaItemId: remote, local: false, home: 'Cabin' })
    expect(r.reason).toMatch(/unavailable/)

    for (const [status, re] of [['offline', /offline/], ['error', /offline/], ['unknown', /checked/]] as const) {
      await db.update(nodes).set({ status }).where(eq(nodes.id, remoteNode))
      r = (await get(`/api/v1/media/${local}/sources`, alice.cookie)).json().data
      expect(r.chosen).toBeNull()
      expect(r.reason).toMatch(re)
    }
    await db.update(nodes).set({ status: 'online', capabilities_json: JSON.stringify({ supportsRemotePlayback: false }) }).where(eq(nodes.id, remoteNode))
    r = (await get(`/api/v1/media/${local}/sources`, alice.cookie)).json().data
    expect(r.chosen).toBeNull()
    expect(r.reason).toMatch(/remote playback/)
    await db.update(nodes).set({ capabilities_json: JSON.stringify({ supportsRemotePlayback: true, supportsSignedPlaybackUrls: true }) }).where(eq(nodes.id, remoteNode))
  })

  it('omits copies the viewer may see but not play', async () => {
    const bob = await createUser(db, app, 'bob')
    await grant(db, localLib, bob.id)
    await grant(db, remoteLib, bob.id, true, false)
    const local = await addItem(localLib, localNodeId, 'Brazil', 1985)
    await addItem(remoteLib, remoteNode, 'Brazil', 1985)
    const r = (await get(`/api/v1/media/${local}/sources`, bob.cookie)).json().data
    expect(r.copies).toHaveLength(1)
  })

  it('returns 404 for an item outside the viewer\'s libraries', async () => {
    const hidden = await addLibrary(localNodeId, 'Private')
    const item = await addItem(hidden, localNodeId, 'Secret', 2000)
    expect((await get(`/api/v1/media/${item}/sources`, alice.cookie)).statusCode).toBe(404)
  })
})

describe('recommendations and privacy', () => {
  it('never suggests another Home\'s copy of a title the member finished', async () => {
    const seen = await addItem(localLib, localNodeId, 'Arrival', 2016)
    const copy = await addItem(remoteLib, remoteNode, 'Arrival', 2016)
    const other = await addItem(remoteLib, remoteNode, 'Sicario', 2015)
    for (const id of [seen, copy, other]) await applyProviderMetadata(db, id, {}, {}, { genres: ['Thriller'], people: [{ name: 'Denis Villeneuve', role: 'director' }] })
    const put = await app.inject({ method: 'PUT', url: `/api/v1/watchstate/${seen}`, headers: { cookie: alice.cookie }, payload: { position_seconds: 100, duration_seconds: 100, completed: true } })
    expect(put.statusCode).toBe(200)
    const ids = recommend(db, { userId: alice.id, viewableLibraryIds: [localLib, remoteLib] }).map((r) => r.mediaItemId)
    expect(ids).toContain(other)
    expect(ids).not.toContain(copy)
  })

  it('strips file paths from /media/:id/files for non-admins', async () => {
    const item = await addItem(localLib, localNodeId, 'Paths', 2001)
    const res = await get(`/api/v1/media/${item}/files`, alice.cookie)
    expect(res.statusCode).toBe(200)
    expect(res.body).not.toContain('/srv/secret')
    expect(res.json().data[0].path).toBeUndefined()
  })
})
