import type { FastifyInstance } from 'fastify'
import { createReadStream, statSync } from 'fs'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { downloadArtifacts, downloadLeases, mediaFiles } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { parseRange } from './stream'
import {
  authorizeDownload, estimateDownloads, mayDownload, leaseProblem, renewLease, leaseView, qualityCapabilities, acquireTransferSlot,
  LEASE_TTL_MS, LEASE_MAX_MS, MAX_CONCURRENT_TRANSFERS_PER_DEVICE, type LeaseDenied,
} from '../services/downloads'
import { Throttle } from '../lib/throttle'
import { artifactFilePath, startArtifactHousekeeping, touchArtifact } from '../services/downloadArtifacts'

const STATUS: Record<LeaseDenied, number> = {
  not_found: 404, lease_not_found: 404, download_not_permitted: 403, federated_download_disabled: 403,
  file_unavailable: 404, quality_unavailable: 400, too_many_leases: 429, lease_expired: 410, lease_revoked: 403,
  artifact_storage_full: 507, artifact_unsupported_source: 422, artifact_encoder_unavailable: 503, artifact_failed: 502,
}
const MESSAGE: Record<LeaseDenied, string> = {
  not_found: 'Media item not found', lease_not_found: 'Download not found',
  download_not_permitted: 'Downloading is not permitted for this library. Ask the Home owner.',
  federated_download_disabled: 'Downloads from a Trusted Home are disabled.',
  file_unavailable: 'The media file is not available on this Home.', quality_unavailable: 'That download quality is not available.',
  too_many_leases: 'This device holds too many downloads. Remove some first.',
  lease_expired: 'This download authorization expired. Reconnect to renew it.',
  lease_revoked: 'This download is no longer authorized.',
  artifact_storage_full: 'This Home has no room to prepare that copy. Try a smaller quality or ask the Home owner.',
  artifact_unsupported_source: 'This title cannot be prepared in that quality.',
  artifact_encoder_unavailable: 'This Home cannot prepare optimized copies (no video converter).',
  artifact_failed: 'Preparing that copy failed. Try again, or choose another quality.',
}

/** Native-device-only offline download authorization (Wave V Phase 3). See services/downloads.ts. */
export async function downloadRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; dataDir?: string }) {
  const { db, localNodeId } = opts
  const dataDir = opts.dataDir ?? './data'
  const stopHousekeeping = startArtifactHousekeeping(db, dataDir)
  app.addHook('onClose', async () => { stopHousekeeping() })
  const requireAuth = makeRequireAuth(db)
  const authorizeByDevice = new Throttle(60, 10 * 60 * 1000)
  const deny = (reply: import('fastify').FastifyReply, code: LeaseDenied) => { reply.status(STATUS[code]); return { ...err(MESSAGE[code]), code } }
  const nativeOnly = async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    await requireAuth(req, reply)
    if (reply.sent) return
    if (!req.deviceSessionId) { reply.status(403).send({ ...err('Downloads are available to signed-in apps and devices only.'), code: 'native_device_required' }) }
  }

  app.get('/capabilities', { preHandler: nativeOnly }, async () => ok({
    enabled: true, qualities: await qualityCapabilities(), leaseDays: Math.round(LEASE_TTL_MS / 86_400_000), maxLeaseDays: Math.round(LEASE_MAX_MS / 86_400_000),
    maxConcurrentTransfers: MAX_CONCURRENT_TRANSFERS_PER_DEVICE, federatedDownloads: false,
    notice: 'A disconnected device cannot learn about revocation. Already-copied media is not remotely deleted; it becomes unplayable in Helix when its authorization expires or the app next syncs.',
  }))

  app.post<{ Body: { mediaItemId?: unknown; quality?: unknown } }>('/authorize', { preHandler: nativeOnly }, async (req, reply) => {
    if (!authorizeByDevice.hit(req.deviceSessionId!)) { reply.status(429).header('Retry-After', '600'); return err('Too many download requests. Try again later.') }
    const mediaItemId = typeof req.body?.mediaItemId === 'string' ? req.body.mediaItemId : ''
    const quality = typeof req.body?.quality === 'string' ? req.body.quality : 'original'
    if (!/^[0-9a-f-]{36}$/.test(mediaItemId)) { reply.status(400); return err('mediaItemId is required') }
    const r = await authorizeDownload(db, localNodeId, { userId: req.user!.id, deviceSessionId: req.deviceSessionId!, mediaItemId, quality }, dataDir)
    if (r.ok === 'preparing') {
      reply.status(202).header('Retry-After', '10')
      return ok({ state: 'preparing', artifactId: r.artifact.id, quality, retryAfterSeconds: 10 })
    }
    if (!r.ok) return deny(reply, r.code)
    return ok({ ...leaseView(r.lease), fileUrl: `/api/v1/downloads/${r.lease.id}/file`, mimeType: undefined })
  })

  // Sizes the user can expect for one title, per quality (never reveals titles the user cannot see).
  app.get<{ Querystring: { mediaItemId?: string } }>('/estimate', { preHandler: nativeOnly }, async (req, reply) => {
    const id = typeof req.query?.mediaItemId === 'string' ? req.query.mediaItemId : ''
    if (!/^[0-9a-f-]{36}$/.test(id)) { reply.status(400); return err('mediaItemId is required') }
    const e = await estimateDownloads(db, localNodeId, req.user!.id, id)
    if (!e) return deny(reply, 'not_found')
    return ok(e)
  })

  // Progress of a preparing optimized copy. Only a user who may download that library can ask.
  app.get<{ Params: { id: string } }>('/artifacts/:id', { preHandler: nativeOnly }, async (req, reply) => {
    const [a] = await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.id, req.params.id)).limit(1)
    if (!a || !(await mayDownload(db, req.user!.id, a.library_id))) return deny(reply, 'not_found')
    return ok({ artifactId: a.id, quality: a.tier, state: a.status, errorCode: a.status === 'failed' ? a.error_code : null, sizeBytes: a.size_bytes })
  })

  app.get('/', { preHandler: nativeOnly }, async (req) => {
    const rows = await db.select().from(downloadLeases)
      .where(and(eq(downloadLeases.device_session_id, req.deviceSessionId!), isNull(downloadLeases.revoked_at)))
      .orderBy(desc(downloadLeases.issued_at)).limit(500)
    return ok(rows.map((l) => leaseView(l)))
  })

  async function ownLease(req: import('fastify').FastifyRequest<{ Params: { id: string } }>) {
    const [l] = await db.select().from(downloadLeases).where(eq(downloadLeases.id, req.params.id)).limit(1)
    return l && l.device_session_id === req.deviceSessionId && l.user_id === req.user!.id ? l : null
  }

  // Renewal: only while the user still holds download permission and the device session is live.
  app.post<{ Params: { id: string } }>('/:id/renew', { preHandler: nativeOnly }, async (req, reply) => {
    const l = await ownLease(req); if (!l) return deny(reply, 'lease_not_found')
    // Renewal tolerates an elapsed soft expiry (late reconnect) but not revocation / lost permission.
    const p = await leaseProblem(db, { ...l, expires_at: Number.MAX_SAFE_INTEGER }, req.deviceSessionId!, req.user!.id)
    if (p) return deny(reply, p)
    const r = await renewLease(db, l)
    if (!r.ok) return deny(reply, r.code)
    const [fresh] = await db.select().from(downloadLeases).where(eq(downloadLeases.id, l.id)).limit(1)
    return ok(leaseView(fresh))
  })

  // Release: the user deletes the download; the lease ends so it cannot be used again.
  app.delete<{ Params: { id: string } }>('/:id', { preHandler: nativeOnly }, async (req, reply) => {
    const l = await ownLease(req); if (!l) return deny(reply, 'lease_not_found')
    if (l.revoked_at === null) await db.update(downloadLeases).set({ revoked_at: Date.now(), revoked_reason: 'released' }).where(eq(downloadLeases.id, l.id))
    return ok({ released: true })
  })

  // The bytes. Range-capable so downloads pause/resume. Authenticated by the device's own access token.
  app.get<{ Params: { id: string } }>('/:id/file', { preHandler: nativeOnly }, async (req, reply) => {
    const l = await ownLease(req); if (!l) return deny(reply, 'lease_not_found')
    const p = await leaseProblem(db, l, req.deviceSessionId!, req.user!.id)
    if (p) return deny(reply, p)
    const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, l.media_file_id)).limit(1)
    if (!file || file.missing_at !== null || file.node_id !== localNodeId) return deny(reply, 'file_unavailable')
    // Optimized leases serve the finished artifact the lease was bound to; the path is derived, never client-supplied.
    let servePath = file.path
    if (l.artifact_id) {
      const [art] = await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.id, l.artifact_id)).limit(1)
      const f = art ? artifactFilePath(dataDir, art.id) : null
      if (!art || art.status !== 'ready' || !f || art.sha256 !== l.sha256) return deny(reply, 'file_unavailable')
      servePath = f
      await touchArtifact(db, art.id)
    }
    let size: number
    try { size = statSync(servePath).size } catch { return deny(reply, 'file_unavailable') }
    // The copy was authorised at this size; a file replaced since must be re-authorised so the digest stays true.
    if (size !== l.size_bytes) return deny(reply, 'file_unavailable')
    const release = acquireTransferSlot(req.deviceSessionId!)
    if (!release) { reply.status(429).header('Retry-After', '15'); return { ...err('Too many simultaneous downloads. Try again shortly.'), code: 'busy' } }
    reply.header('Accept-Ranges', 'bytes').header('Content-Type', 'application/octet-stream').header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff').header('Digest', `sha-256=${Buffer.from(l.sha256, 'hex').toString('base64')}`)
    let start = 0, end = size - 1
    const range = req.headers.range
    if (range) {
      const r = parseRange(range, size)
      if (!r) { release(); reply.header('Content-Range', `bytes */${size}`).header('Content-Type', 'application/json').status(416); return err('Range not satisfiable') }
      start = r.start; end = r.end
      reply.status(206).header('Content-Range', `bytes ${start}-${end}/${size}`)
    }
    reply.header('Content-Length', String(end - start + 1))
    await db.update(downloadLeases).set({ last_download_at: Date.now() }).where(eq(downloadLeases.id, l.id))
    const stream = createReadStream(servePath, { start, end })
    stream.on('close', release)
    reply.raw.on('close', release)
    return reply.send(stream)
  })
}
