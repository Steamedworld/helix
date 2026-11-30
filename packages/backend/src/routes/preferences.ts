import type { FastifyInstance } from 'fastify'
import type { DrizzleDB } from '../db/client'
import { ok, err } from '../lib/response'
import { makeRequireAuth } from '../middleware/auth'
import { getPreferences, updatePreferences, PreferenceValidationError } from '../services/viewer/preferences'

/** GET/PUT /me/preferences — always scoped to the authenticated viewer. */
export async function preferenceRoutes(app: FastifyInstance, opts: { db: DrizzleDB }) {
  const { db } = opts
  const requireAuth = makeRequireAuth(db)

  app.get('/me/preferences', { preHandler: requireAuth }, async (req) => {
    return ok(await getPreferences(db, req.user!.id))
  })

  app.put<{ Body: Record<string, unknown> }>('/me/preferences', { preHandler: requireAuth }, async (req, reply) => {
    try {
      return ok(await updatePreferences(db, req.user!.id, req.body ?? {}))
    } catch (e) {
      if (e instanceof PreferenceValidationError) {
        reply.status(400)
        return err(e.message)
      }
      throw e
    }
  })
}
