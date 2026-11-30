import type { FastifyRequest, FastifyReply } from 'fastify'
import { eq } from 'drizzle-orm'
import { users } from '../db/schema'
import { validateSession } from '../services/auth/sessions'
import { validateAccessToken, ACCESS_PREFIX } from '../services/auth/deviceSessions'
import type { DrizzleDB } from '../db/client'

export interface AuthUser {
  id: string
  username: string
  displayName: string
  role: 'admin' | 'user'
}

// Extend FastifyRequest to include user
declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser
    sessionId?: string
    /** Set when the request was authenticated by a native device bearer token. */
    deviceSessionId?: string
  }
}

export const COOKIE_NAME = 'helix_session'

function bearerAccessToken(request: FastifyRequest): string | null {
  const h = request.headers?.authorization
  if (typeof h !== 'string') return null
  const m = /^Bearer (\S+)$/i.exec(h)
  // Only native access tokens are honoured here. Federation credentials and cookie session tokens
  // sent as Bearer are not user sessions and fall through to "unauthenticated".
  return m && m[1].startsWith(ACCESS_PREFIX) ? m[1] : null
}

export async function getCurrentUser(
  request: FastifyRequest,
  db: DrizzleDB
): Promise<{ user: AuthUser; sessionId: string; deviceSessionId?: string } | null> {
  let userId: string
  let sessionId: string
  let deviceSessionId: string | undefined

  const bearer = bearerAccessToken(request)
  if (bearer) {
    const dev = await validateAccessToken(db, bearer)
    if (!dev) return null
    userId = dev.userId
    sessionId = dev.deviceSessionId
    deviceSessionId = dev.deviceSessionId
  } else {
    const rawToken = request.cookies?.[COOKIE_NAME]
    if (!rawToken) return null
    const result = await validateSession(db, rawToken)
    if (!result) return null
    userId = result.userId
    sessionId = result.sessionId
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)

  if (!user || user.disabled !== 0) return null
  if (!user.username) return null

  return {
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      role: user.role,
    },
    sessionId,
    deviceSessionId,
  }
}

export function makeRequireAuth(db: DrizzleDB) {
  return async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const result = await getCurrentUser(request, db)
    if (!result) {
      reply.status(401).send({ ok: false, error: 'Authentication required' })
      return
    }
    request.user = result.user
    request.sessionId = result.sessionId
    request.deviceSessionId = result.deviceSessionId
  }
}

export function makeRequireAdmin(db: DrizzleDB) {
  return async function requireAdmin(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const result = await getCurrentUser(request, db)
    if (!result) {
      reply.status(401).send({ ok: false, error: 'Authentication required' })
      return
    }
    if (result.user.role !== 'admin') {
      reply.status(403).send({ ok: false, error: 'Admin access required' })
      return
    }
    request.user = result.user
    request.sessionId = result.sessionId
    request.deviceSessionId = result.deviceSessionId
  }
}

/** The session a signed stream URL should be bound to for this authenticated request. */
export function streamBindingOf(request: FastifyRequest): { kind: 'd' | 'w'; id: string } | undefined {
  if (request.deviceSessionId) return { kind: 'd', id: request.deviceSessionId }
  if (request.sessionId) return { kind: 'w', id: request.sessionId }
  return undefined
}
