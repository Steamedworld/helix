/**
 * Trusted Home lifecycle reliability — Wave II Phase 1 regressions
 *
 * Each test pins a confirmed defect repaired in this phase:
 *   1. Jobs left 'in_progress' by a terminated process are recovered on worker start.
 *   2. Periodic recovery never steals a fresh in-flight attempt.
 *   3. A newer progress write during an in-flight push is not lost (no false 'synced').
 *   4. Per-user identity opt-out after enqueue withholds the hash at transmission.
 *   5. Per-user identity still enabled → hash transmitted (control).
 *   6. Terminal HTTP responses abandon immediately; transient ones stay retryable.
 *   7. Viewer read: identity enabled but secret unavailable → no aggregate fallback.
 *   8. Source node-aggregate read never returns per-user rows.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'path'
import { mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { eq } from 'drizzle-orm'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { bootstrap } from '../src/bootstrap'
import { buildServer } from '../src/server'
import { setupAuth } from './helpers/auth'
import { nodes, libraries, mediaItems, mediaVersions, federatedProgressOutbox, remoteWatchProgress } from '../src/db/schema'
import { encryptApiKey } from '../src/services/integrations/encryption'
import { enqueueProgressPush } from '../src/services/federation/progressOutbox'
import {
  createProgressOutboxWorker,
  recoverInterruptedProgressJobs,
  isTerminalPushStatus,
  IN_PROGRESS_STALE_MS,
} from '../src/services/federation/progressOutboxWorker'

process.env.TRUSTED_HOME_PLAYBACK_REFRESH_SECRET = 'test-lifecycle-refresh-secret'
process.env.TRUSTED_HOME_PLAYBACK_PROXY_ENABLED = 'true'

type TestDb = ReturnType<typeof createDb>

function createTestDb(testDir: string) {
  mkdirSync(testDir, { recursive: true })
  const db = createDb(join(testDir, 'test.db'))
  runMigrations(db, join(__dirname, '../drizzle'))
  return db
}

function workerCfg(testDir: string) {
  return { intervalMs: 9999999, maxAttempts: 3, requestTimeoutMs: 5000, dataDir: testDir }
}

async function insertNode(db: TestDb, testDir: string, opts: { userIdentity?: boolean } = {}) {
  const now = new Date().toISOString()
  const nodeId = crypto.randomUUID()
  await db.insert(nodes).values({
    id: nodeId, name: 'Source', kind: 'remote', base_url: 'http://source:3001', status: 'online',
    api_token_encrypted: encryptApiKey('test-token', testDir),
    progress_sync_enabled: 1, allow_progress_push: 1,
    allow_progress_user_identity: opts.userIdentity ? 1 : 0,
    created_at: now, updated_at: now,
  })
  return nodeId
}

async function insertJob(db: TestDb, nodeId: string, opts: {
  status?: 'pending' | 'in_progress' | 'failed'
  updatedAt?: string
  hash?: string | null
  localUpdatedAt?: string
} = {}) {
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  await db.insert(federatedProgressOutbox).values({
    id, node_id: nodeId, media_id: crypto.randomUUID(), client_event_id: 'lifecycle-event',
    position_seconds: 100, duration_seconds: 1000, watched: 0,
    local_updated_at: opts.localUpdatedAt ?? new Date(Date.now() - 5000).toISOString(),
    attempt_count: 0, max_attempts: 3, status: opts.status ?? 'pending',
    viewer_identity_hash: opts.hash ?? null,
    next_attempt_at: new Date(Date.now() - 60000).toISOString(),
    created_at: now, updated_at: opts.updatedAt ?? now,
  })
  return id
}

async function getJob(db: TestDb, id: string) {
  const [job] = await db.select().from(federatedProgressOutbox).where(eq(federatedProgressOutbox.id, id))
  return job
}

async function runOneTick(db: TestDb, testDir: string) {
  const worker = createProgressOutboxWorker(db, workerCfg(testDir))
  worker.start()
  await new Promise((r) => setTimeout(r, 200))
  await worker.stop()
}

describe('Trusted Home lifecycle — outbox worker', () => {
  let testDir: string
  let db: TestDb

  beforeEach(() => {
    testDir = join(tmpdir(), `helix-lifecycle-${crypto.randomUUID()}`)
    db = createTestDb(testDir)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    rmSync(testDir, { recursive: true, force: true })
  })

  it('recovers a job left in_progress by a terminated process and transmits it on start', async () => {
    const nodeId = await insertNode(db, testDir)
    const jobId = await insertJob(db, nodeId, { status: 'in_progress' })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)

    await runOneTick(db, testDir)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const job = await getJob(db, jobId)
    expect(job.status).toBe('synced')
  })

  it('periodic recovery leaves a fresh in-flight attempt alone and recovers a stale one', async () => {
    const nodeId = await insertNode(db, testDir)
    const fresh = await insertJob(db, nodeId, { status: 'in_progress' })
    const stale = await insertJob(db, nodeId, {
      status: 'in_progress',
      updatedAt: new Date(Date.now() - IN_PROGRESS_STALE_MS - 60000).toISOString(),
    })
    // client_event_id is part of a unique index — give the second row its own media id (done in insertJob)
    const recovered = await recoverInterruptedProgressJobs(db, IN_PROGRESS_STALE_MS)
    expect(recovered).toBe(1)
    expect((await getJob(db, fresh)).status).toBe('in_progress')
    const staleJob = await getJob(db, stale)
    expect(staleJob.status).toBe('pending')
    expect(staleJob.last_error_code).toBe('interrupted')
  })

  it('does not mark a job synced when newer progress arrived during the in-flight push', async () => {
    const nodeId = await insertNode(db, testDir)
    const jobId = await insertJob(db, nodeId)
    const before = await getJob(db, jobId)
    const bodies: string[] = []
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: { body: string }) => {
      bodies.push(init.body)
      if (bodies.length === 1) {
        // A newer local write lands while the first attempt is in flight.
        await enqueueProgressPush(db, {
          nodeId, mediaId: before.media_id, clientEventId: before.client_event_id,
          positionSeconds: 900, durationSeconds: 1000, watched: false,
          localUpdatedAt: new Date().toISOString(),
        })
      }
      return { ok: true, status: 200 }
    })
    vi.stubGlobal('fetch', fetchMock)

    await runOneTick(db, testDir)
    let job = await getJob(db, jobId)
    expect(job.status).toBe('pending')
    expect(job.position_seconds).toBe(900)
    expect(job.attempt_count).toBe(0)

    // Next tick transmits the newer payload and only then reports synced.
    await runOneTick(db, testDir)
    job = await getJob(db, jobId)
    expect(job.status).toBe('synced')
    expect(JSON.parse(bodies[bodies.length - 1]).positionSeconds).toBe(900)
  })

  it('withholds the per-user identity hash when identity was disabled after enqueue', async () => {
    const nodeId = await insertNode(db, testDir, { userIdentity: true })
    const jobId = await insertJob(db, nodeId, { hash: 'a'.repeat(32) })
    await db.update(nodes).set({ allow_progress_user_identity: 0 }).where(eq(nodes.id, nodeId))
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)

    await runOneTick(db, testDir)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.viewerIdentity).toBeUndefined()
    expect(JSON.stringify(sent)).not.toContain('a'.repeat(32))
    expect((await getJob(db, jobId)).status).toBe('synced')
  })

  it('transmits the per-user identity hash while identity remains enabled (control)', async () => {
    const nodeId = await insertNode(db, testDir, { userIdentity: true })
    await insertJob(db, nodeId, { hash: 'b'.repeat(32) })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)

    await runOneTick(db, testDir)

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.viewerIdentity).toEqual({ kind: 'user', version: 'v1', hash: 'b'.repeat(32) })
  })

  it('abandons immediately on a terminal response and keeps transient failures retryable', async () => {
    expect(isTerminalPushStatus(400)).toBe(true)
    expect(isTerminalPushStatus(404)).toBe(true)
    expect(isTerminalPushStatus(401)).toBe(false)
    expect(isTerminalPushStatus(503)).toBe(false)
    expect(isTerminalPushStatus(undefined)).toBe(false)

    const nodeId = await insertNode(db, testDir)
    const terminal = await insertJob(db, nodeId)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400 }))
    await runOneTick(db, testDir)
    const t = await getJob(db, terminal)
    expect(t.status).toBe('abandoned')
    expect(t.attempt_count).toBe(1)

    const nodeId2 = await insertNode(db, testDir)
    const transient = await insertJob(db, nodeId2)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))
    await runOneTick(db, testDir)
    const r = await getJob(db, transient)
    expect(r.status).toBe('failed')
    expect(r.attempt_count).toBe(1)
  })
})

describe('Trusted Home lifecycle — progress identity separation', () => {
  let testDir: string
  let db: TestDb
  let app: ReturnType<typeof buildServer>
  let localNodeId: string
  let adminCookie: string

  beforeEach(async () => {
    testDir = join(tmpdir(), `helix-lifecycle-http-${crypto.randomUUID()}`)
    db = createTestDb(testDir)
    localNodeId = await bootstrap(db, testDir)
    app = buildServer(db, localNodeId, undefined, testDir)
    await app.ready()
    adminCookie = await setupAuth(app)
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    await app.close()
    rmSync(testDir, { recursive: true, force: true })
  })

  it('viewer read with identity enabled but no secret returns unavailable without any aggregate read', async () => {
    const now = new Date().toISOString()
    const nodeId = await insertNode(db, testDir, { userIdentity: true })
    const libId = crypto.randomUUID()
    await db.insert(libraries).values({ id: libId, node_id: nodeId, name: 'Remote', kind: 'movies', root_path: `remote://${nodeId}`, created_at: now, updated_at: now })
    const itemId = crypto.randomUUID()
    await db.insert(mediaItems).values({ id: itemId, library_id: libId, kind: 'movie', title: 'Remote Film', created_at: now, updated_at: now })

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ ok: true, data: { remoteProgress: { available: true, positionSeconds: 1234 } } }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const saved = {
      env: process.env.NODE_ENV,
      vis: process.env.TRUSTED_HOME_VIEWER_IDENTITY_SECRET,
      mts: process.env.MEDIA_TOKEN_SECRET,
    }
    process.env.NODE_ENV = 'production'
    delete process.env.TRUSTED_HOME_VIEWER_IDENTITY_SECRET
    delete process.env.MEDIA_TOKEN_SECRET
    let res
    try {
      res = await app.inject({ method: 'GET', url: `/api/v1/nodes/${nodeId}/media/${itemId}/remote-progress`, headers: { Cookie: adminCookie } })
    } finally {
      process.env.NODE_ENV = saved.env
      if (saved.vis !== undefined) process.env.TRUSTED_HOME_VIEWER_IDENTITY_SECRET = saved.vis
      if (saved.mts !== undefined) process.env.MEDIA_TOKEN_SECRET = saved.mts
    }

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.data.available).toBe(false)
    expect(body.data.error).toBe('identity_unavailable')
    expect(body.data.positionSeconds).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('source node-aggregate read never returns a per-user row', async () => {
    const tokenRes = await app.inject({ method: 'POST', url: '/api/v1/federation/token', headers: { Cookie: adminCookie } })
    const token = JSON.parse(tokenRes.body).data.token
    const now = new Date().toISOString()
    const callerId = crypto.randomUUID()
    await db.insert(nodes).values({
      id: callerId, name: 'Viewer', kind: 'remote', base_url: 'http://viewer:3001', status: 'online',
      progress_sync_enabled: 1, allow_progress_receive: 1, allow_progress_push: 1, allow_progress_user_identity: 1,
      created_at: now, updated_at: now,
    })
    const libId = crypto.randomUUID()
    await db.insert(libraries).values({ id: libId, node_id: localNodeId, name: 'Movies', kind: 'movies', root_path: '/m', created_at: now, updated_at: now })
    const itemId = crypto.randomUUID()
    await db.insert(mediaItems).values({ id: itemId, library_id: libId, kind: 'movie', title: 'Film', created_at: now, updated_at: now })
    await db.insert(mediaVersions).values({ id: crypto.randomUUID(), media_item_id: itemId, duration_seconds: 7200, created_at: now, updated_at: now })
    await db.insert(remoteWatchProgress).values({
      id: crypto.randomUUID(), source_node_id: callerId, remote_viewer_hash: 'c'.repeat(32), media_item_id: itemId,
      position_seconds: 4321, duration_seconds: 7200, watched: 0, updated_at: now, viewer_identity_kind: 'user', created_at: now,
    })

    const read = () => app.inject({
      method: 'GET', url: `/api/v1/federation/media/${itemId}/remote-progress`,
      headers: { Authorization: `Bearer ${token}`, 'X-Caller-Node-Id': callerId },
    })
    let body = JSON.parse((await read()).body)
    expect(body.data.remoteProgress.available).toBe(false)

    await db.insert(remoteWatchProgress).values({
      id: crypto.randomUUID(), source_node_id: callerId, remote_viewer_hash: 'd'.repeat(32), media_item_id: itemId,
      position_seconds: 100, duration_seconds: 7200, watched: 0, updated_at: new Date(Date.now() - 60000).toISOString(),
      viewer_identity_kind: 'node', created_at: now,
    })
    body = JSON.parse((await read()).body)
    expect(body.data.remoteProgress.available).toBe(true)
    expect(body.data.remoteProgress.positionSeconds).toBe(100)
  })
})
