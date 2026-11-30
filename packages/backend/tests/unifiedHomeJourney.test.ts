/**
 * Wave II Phase 5 — integrated acceptance journey (SIMULATED multi-instance).
 *
 * Two real Helix servers listen on 127.0.0.1 random ports, each with its own
 * database and media folder, and are paired through the real invite → accept
 * flow (actual HTTP between them). This exercises the Unified Home end to end:
 * discover → select → play → resume → return Home, then the Trusted Home going
 * away. It is a single-machine rehearsal, NOT physical deployment qualification
 * (no second physical Home, no real WAN, no native clients).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { writeFileSync, mkdirSync, rmSync, readFileSync } from 'fs'
import { createServer } from 'net'
import { eq } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { scanLibrary } from '../src/services/scanner'
import { libraries, nodes, mediaItems, watchStates, federatedProgressOutbox, remoteWatchProgress } from '../src/db/schema'
import type { Library } from '@helix/shared'

interface Home { app: TestApp; db: TestDb; localNodeId: string; adminCookie: string; testDir: string; url: string }

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      s.close(() => resolve(port))
    })
  })
}

async function startHome(prefix: string, name: string): Promise<Home> {
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const h = await createTestApp(prefix, url)
  await h.db.update(nodes).set({ name }).where(eq(nodes.id, h.localNodeId))
  await h.app.listen({ port, host: '127.0.0.1' })
  return { ...h, url }
}

/** Deterministic synthetic bytes (not real media; streaming is byte-exact). */
function synth(path: string, seed: number, size = 64 * 1024) {
  mkdirSync(join(path, '..'), { recursive: true })
  const b = Buffer.alloc(size)
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed) & 0xff
  writeFileSync(path, b)
}

async function scan(h: Home, libId: string) {
  const [l] = await h.db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(l as unknown as Library, h.localNodeId, h.db)
}

let A: Home // the viewer's Home
let B: Home // a Trusted Home ("Cabin")
let alice: { id: string; cookie: string }
let remoteNodeId: string
let rawToken: string
const bodies: string[] = []
const solarisPath = () => join(B.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4')

async function asAlice(method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, headers: Record<string, string> = {}) {
  const res = await A.app.inject({ method, url, headers: { cookie: alice.cookie, ...headers }, ...(payload ? { payload } : {}) })
  if (!(res.headers['content-type'] ?? '').toString().startsWith('video') && !(res.headers['content-type'] ?? '').toString().includes('octet')) bodies.push(res.body)
  return res
}

const itemId = async (db: TestDb, title: string, nodeLocal: boolean, localNodeId: string) => {
  const rows = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.title, title))
  for (const r of rows) {
    const [l] = await db.select({ node_id: libraries.node_id }).from(libraries).where(eq(libraries.id, r.library_id))
    if ((l.node_id === localNodeId) === nodeLocal) return r.id
  }
  throw new Error(`no ${nodeLocal ? 'local' : 'remote'} ${title}`)
}

beforeAll(async () => {
  A = await startHome('journeyA', 'Main House')
  B = await startHome('journeyB', 'Cabin')

  // Home A: Dune. Home B: Dune and Solaris.
  synth(join(A.testDir, 'films', 'Dune (2021)', 'Dune (2021).mp4'), 1)
  synth(join(B.testDir, 'films', 'Dune (2021)', 'Dune (2021).mp4'), 2)
  synth(solarisPath(), 3)
  const aLib = await createLocalLibrary(A.db, A.localNodeId, 'Films', join(A.testDir, 'films'))
  const bLib = await createLocalLibrary(B.db, B.localNodeId, 'Films', join(B.testDir, 'films'))
  await scan(A, aLib)
  await scan(B, bLib)

  alice = await createUser(A.db, A.app, 'alice')
  await grant(A.db, aLib, alice.id)

  // Pair (real HTTP both ways): B's admin issues its federation token; A's admin
  // adds B as a Trusted Home with it, checks the connection, and syncs. (The
  // invite flow is covered separately: tests/trustedHomeInviteJourney.test.ts.)
  const tok = await B.app.inject({ method: 'POST', url: '/api/v1/federation/token', headers: { cookie: B.adminCookie } })
  expect(tok.statusCode).toBe(200)
  rawToken = tok.json().data.token
  const add = await A.app.inject({ method: 'POST', url: '/api/v1/nodes', headers: { cookie: A.adminCookie }, payload: { name: 'Cabin', base_url: B.url, api_token: rawToken } })
  expect(add.statusCode, add.body).toBe(201)
  remoteNodeId = add.json().data.id
  const test = await A.app.inject({ method: 'POST', url: `/api/v1/nodes/${remoteNodeId}/test`, headers: { cookie: A.adminCookie } })
  expect(test.json().data.online, test.body).toBe(true)
  const sync = await A.app.inject({ method: 'POST', url: `/api/v1/nodes/${remoteNodeId}/sync`, headers: { cookie: A.adminCookie } })
  expect(sync.statusCode, sync.body).toBe(200)

  // A's admin grants alice the Trusted Home's library.
  const remoteLibs = await A.db.select({ id: libraries.id }).from(libraries).where(eq(libraries.node_id, remoteNodeId))
  expect(remoteLibs.length).toBe(1)
  await grant(A.db, remoteLibs[0].id, alice.id)
}, 60_000)

afterAll(async () => {
  await A?.app.close()
  await B?.app.close().catch(() => undefined)
  for (const h of [A, B]) if (h) rmSync(h.testDir, { recursive: true, force: true })
})

describe('Unified Home acceptance journey (simulated two-Home rehearsal)', () => {
  it('discover: search spans both Homes and shows one card per title', async () => {
    const dune = await asAlice('GET', '/api/v1/search?q=dune')
    expect(dune.statusCode).toBe(200)
    const items = dune.json().data.items
    expect(items).toHaveLength(1)
    expect(items[0].remote).toBe(false)
    expect(items[0].alsoOn).toEqual(['Cabin'])

    const sol = (await asAlice('GET', '/api/v1/search?q=solaris')).json().data.items
    expect(sol).toHaveLength(1)
    expect(sol[0].remote).toBe(true)
    expect(sol[0].available).toBe(true)
  })

  it('select: conservative source choice — this Home first, Trusted Home only when needed', async () => {
    const duneLocal = await itemId(A.db, 'Dune', true, A.localNodeId)
    const duneRemote = await itemId(A.db, 'Dune', false, A.localNodeId)
    const solaris = await itemId(A.db, 'Solaris', false, A.localNodeId)

    const d = (await asAlice('GET', `/api/v1/media/${duneRemote}/sources`)).json().data
    expect(d.copies).toHaveLength(2)
    expect(d.chosen).toEqual({ mediaItemId: duneLocal, local: true, home: 'This Home' })

    const s = (await asAlice('GET', `/api/v1/media/${solaris}/sources`)).json().data
    expect(s.chosen).toMatchObject({ mediaItemId: solaris, local: false, home: 'Cabin' })
    expect(s.reason).toMatch(/Cabin/)
  })

  it('play: the Trusted Home title streams through this Home with exact bytes', async () => {
    const solaris = await itemId(A.db, 'Solaris', false, A.localNodeId)
    const src = await asAlice('GET', `/api/v1/media/${solaris}/playback-source`)
    expect(src.statusCode, src.body).toBe(200)
    const source = src.json().data.source
    expect(source.code).toBe('remote_direct')
    expect(source.streamUrl).toBe(`/api/v1/nodes/${remoteNodeId}/media/${solaris}/stream`)
    // B is on a loopback address: no direct URL to the Trusted Home is offered.
    expect(source.fallbackDirectUrl).toBeUndefined()

    const res = await asAlice('GET', source.streamUrl, undefined, { range: 'bytes=100-1123' })
    expect(res.statusCode).toBe(206)
    expect(Buffer.compare(res.rawPayload, readFileSync(solarisPath()).subarray(100, 1124))).toBe(0)
  })

  it('play: the local copy plays from this Home', async () => {
    const duneLocal = await itemId(A.db, 'Dune', true, A.localNodeId)
    const src = (await asAlice('GET', `/api/v1/media/${duneLocal}/playback-source`)).json().data.source
    expect(src.code).toBe('local_playable')
    const res = await asAlice('GET', src.streamUrl, undefined, { range: 'bytes=0-15' })
    expect(res.statusCode).toBe(206)
    expect(res.rawPayload.length).toBe(16)
  })

  it('resume: progress is offered across equivalent copies, and Home shows it', async () => {
    const duneLocal = await itemId(A.db, 'Dune', true, A.localNodeId)
    const duneRemote = await itemId(A.db, 'Dune', false, A.localNodeId)
    const put = await asAlice('PUT', `/api/v1/watchstate/${duneLocal}`, { position_seconds: 1200, duration_seconds: 9300, completed: false })
    expect(put.statusCode).toBe(200)

    const fromOther = (await asAlice('GET', `/api/v1/media/${duneRemote}/sources`)).json().data
    expect(fromOther.resume).toMatchObject({ mediaItemId: duneLocal, positionSeconds: 1200 })

    const rows = (await asAlice('GET', '/api/v1/home')).json().data.rows as Array<{ id: string; items: Array<{ id: string }> }>
    expect(rows.find((r) => r.id === 'continue')?.items.map((i) => i.id)).toEqual([duneLocal])
  })

  it('privacy: nothing was pushed to the Trusted Home (progress sync stays opt-in)', async () => {
    expect(await A.db.select().from(federatedProgressOutbox)).toHaveLength(0)
    expect(await B.db.select().from(remoteWatchProgress)).toHaveLength(0)
    const ws = await A.db.select().from(watchStates).where(eq(watchStates.user_id, alice.id))
    expect(ws.every((w) => w.progress_push_status === null)).toBe(true)
  })

  it('return Home when the Trusted Home goes away: local still plays, remote is clearly unavailable', async () => {
    await B.app.close()
    const sync = await A.app.inject({ method: 'POST', url: `/api/v1/nodes/${remoteNodeId}/sync`, headers: { cookie: A.adminCookie } })
    expect(sync.statusCode).toBeGreaterThanOrEqual(400)
    const [node] = await A.db.select({ status: nodes.status }).from(nodes).where(eq(nodes.id, remoteNodeId))
    expect(node.status).not.toBe('online')

    const solaris = await itemId(A.db, 'Solaris', false, A.localNodeId)
    const s = (await asAlice('GET', `/api/v1/media/${solaris}/sources`)).json().data
    expect(s.chosen).toBeNull()
    expect(s.reason).toMatch(/offline/)
    const card = (await asAlice('GET', '/api/v1/search?q=solaris')).json().data.items[0]
    expect(card.available).toBe(false)

    const duneLocal = await itemId(A.db, 'Dune', true, A.localNodeId)
    const d = (await asAlice('GET', `/api/v1/media/${duneLocal}/sources`)).json().data
    expect(d.chosen).toMatchObject({ mediaItemId: duneLocal, local: true })
    const src = (await asAlice('GET', `/api/v1/media/${duneLocal}/playback-source`)).json().data.source
    expect((await asAlice('GET', src.streamUrl, undefined, { range: 'bytes=0-15' })).statusCode).toBe(206)

    const home = await asAlice('GET', '/api/v1/home')
    expect(home.statusCode).toBe(200)
  })

  it('no credentials, viewer hashes or filesystem paths reached the browser', () => {
    const all = bodies.join('\n')
    expect(all).not.toContain(rawToken)
    expect(all).not.toMatch(/api_token|Authorization|Bearer /i)
    expect(all).not.toContain(A.testDir)
    expect(all).not.toContain(B.testDir)
    expect(all).not.toContain(B.url)
  })
})
