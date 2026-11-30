import type { FastifyInstance, FastifyReply } from 'fastify'
import { createReadStream, statSync } from 'fs'
import { existsSync } from 'fs'
import { and, eq } from 'drizzle-orm'
import { mediaFiles, mediaItems, nodes, users } from '../db/schema'
import { canAccessLibrary } from '../services/federation/sharing'
import { trackPeerStream } from '../services/federation/activeStreams'
import { err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { verifyStreamToken } from '../lib/signedTokens'
import { isStreamBindingLive } from '../services/auth/deviceSessions'
import { getCurrentUser } from '../middleware/auth'
import { canPlayLibrary, getLibraryIdForMediaItem } from '../lib/permissions'

const MIME_MAP: Record<string, string> = {
  '.mkv': 'video/x-matroska',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

interface RangeResult {
  start: number
  end: number
}

export function parseRange(
  rangeHeader: string,
  fileSize: number
): RangeResult | null {
  // Range: bytes=start-end  or  bytes=-suffix
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/)
  if (!match) return null

  const rawStart = match[1]
  const rawEnd = match[2]

  if (rawStart === '' && rawEnd === '') return null

  let start: number
  let end: number

  if (rawStart === '') {
    // suffix-length: bytes=-500 means last 500 bytes
    const suffix = parseInt(rawEnd, 10)
    if (suffix <= 0 || isNaN(suffix)) return null
    start = Math.max(0, fileSize - suffix)
    end = fileSize - 1
  } else {
    start = parseInt(rawStart, 10)
    end = rawEnd !== '' ? parseInt(rawEnd, 10) : fileSize - 1
  }

  if (isNaN(start) || isNaN(end)) return null
  if (start > end) return null
  if (start >= fileSize) return null

  // Clamp end to fileSize - 1
  end = Math.min(end, fileSize - 1)

  return { start, end }
}

function sendError(reply: FastifyReply, status: number, message: string) {
  reply.header('Content-Type', 'application/json')
  return reply.status(status).send(JSON.stringify(err(message)))
}

/** `federation-caller:<local>:<peer>` → peer id; legacy `federation-caller:<local>` → undefined. */
function scopedPeerOfToken(userId: string, localNodeId: string): string | undefined {
  const prefix = `federation-caller:${localNodeId}:`
  return userId.startsWith(prefix) ? userId.slice(prefix.length) : undefined
}

function peerStillMayPlay(db: DrizzleDB, localNodeId: string, peerId: string, fileId: string): boolean {
  const [peer] = db.select({ revoked: nodes.relationship_revoked_at, hash: nodes.federation_token_hash })
    .from(nodes).where(and(eq(nodes.id, peerId), eq(nodes.pairing_origin, 'inbound_invite'))).limit(1).all()
  if (!peer || peer.revoked !== null || !peer.hash) return false
  const [file] = db.select({ library_id: mediaFiles.library_id }).from(mediaFiles).where(eq(mediaFiles.id, fileId)).limit(1).all()
  if (!file) return false
  return canAccessLibrary(db, localNodeId, { kind: 'peer', nodeId: peerId }, file.library_id, 'play')
}

export async function streamRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string }
) {
  const { db, localNodeId } = opts

  // GET /media-files/:id/stream
  // Access: valid signed token (query ?token=) OR valid session cookie with canPlay
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    '/media-files/:id/stream',
    async (req, reply) => {
      const fileId = req.params.id
      const token = req.query.token

      let authorizedUserId: string | null = null

      if (token) {
        const verified = verifyStreamToken(token)
        if (!verified) {
          return sendError(reply, 401, 'Invalid or expired stream token')
        }
        if (verified.fileId !== fileId) {
          return sendError(reply, 403, 'Token does not match requested file')
        }
        authorizedUserId = verified.userId

        // Bound to the issuing session: revoked device / logged-out web session => no new requests.
        if (verified.binding && !(await isStreamBindingLive(db, verified.binding))) {
          return sendError(reply, 401, 'Invalid or expired stream token')
        }

        // A token issued to a scoped Trusted Home carries its relationship. Re-check it on every
        // request, so a revoked relationship or a withdrawn grant denies new requests at once.
        const peerId = scopedPeerOfToken(verified.userId, localNodeId)
        if (peerId !== undefined && !peerStillMayPlay(db, localNodeId, peerId, fileId)) {
          return sendError(reply, 404, 'Media file not found')
        }

        // A local user's token is also re-checked against their current account and library permission.
        if (peerId === undefined && !verified.userId.startsWith('federation-caller:')) {
          const [u] = await db.select().from(users).where(eq(users.id, verified.userId)).limit(1)
          const [f] = await db.select({ library_id: mediaFiles.library_id }).from(mediaFiles).where(eq(mediaFiles.id, fileId)).limit(1)
          if (!u || u.disabled !== 0 || !f) return sendError(reply, 401, 'Invalid or expired stream token')
          const au = { id: u.id, username: u.username ?? '', displayName: u.display_name, role: u.role }
          if (!(await canPlayLibrary(au, f.library_id, db))) return sendError(reply, 403, 'Playback not permitted for this library')
        }
      } else {
        // Fall back to session cookie auth
        const authResult = await getCurrentUser(req, db)
        if (!authResult) {
          return sendError(reply, 401, 'Authentication required')
        }
        const user = authResult.user
        // Look up the library for this file to check canPlay
        const [file] = await db
          .select({ library_id: mediaFiles.library_id })
          .from(mediaFiles)
          .where(eq(mediaFiles.id, fileId))
        if (!file) {
          return sendError(reply, 404, 'Media file not found')
        }
        const allowed = await canPlayLibrary(user, file.library_id, db)
        if (!allowed) {
          return sendError(reply, 403, 'Playback not permitted for this library')
        }
        authorizedUserId = user.id
      }

      // Look up file
      const [file] = await db
        .select()
        .from(mediaFiles)
        .where(eq(mediaFiles.id, fileId))

      if (!file) {
        return sendError(reply, 404, 'Media file not found')
      }

      // Confirm belongs to local node
      if (file.node_id !== localNodeId) {
        return sendError(reply, 403, 'File is not on the local node')
      }

      // Confirm file exists on disk
      if (!existsSync(file.path)) {
        return sendError(reply, 404, 'File not found on disk')
      }

      // Get file size
      let fileSize: number
      try {
        const stat = statSync(file.path)
        fileSize = stat.size
      } catch {
        return sendError(reply, 500, 'Failed to stat file')
      }

      const mimeType = MIME_MAP[file.extension.toLowerCase()] ?? 'application/octet-stream'
      const rangeHeader = req.headers.range

      reply.header('Accept-Ranges', 'bytes')
      reply.header('Content-Type', mimeType)

      // A transfer to a scoped Trusted Home can be ended if its grant or relationship is withdrawn.
      const trackIfScoped = (stream: import('fs').ReadStream) => {
        const peerId = authorizedUserId ? scopedPeerOfToken(authorizedUserId, localNodeId) : undefined
        if (peerId === undefined) return
        const untrack = trackPeerStream(peerId, file.library_id, () => stream.destroy())
        stream.on('close', untrack)
      }

      if (rangeHeader) {
        const range = parseRange(rangeHeader, fileSize)

        if (!range) {
          reply.header('Content-Range', `bytes */${fileSize}`)
          return sendError(reply, 416, 'Range not satisfiable')
        }

        const { start, end } = range
        const chunkSize = end - start + 1

        reply.status(206)
        reply.header('Content-Range', `bytes ${start}-${end}/${fileSize}`)
        reply.header('Content-Length', String(chunkSize))

        const stream = createReadStream(file.path, { start, end })
        trackIfScoped(stream)
        return reply.send(stream)
      }

      // Full file
      reply.status(200)
      reply.header('Content-Length', String(fileSize))
      const stream = createReadStream(file.path)
      trackIfScoped(stream)
      return reply.send(stream)
    }
  )
}
