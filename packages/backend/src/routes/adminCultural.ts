import type { FastifyInstance } from 'fastify'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok } from '../lib/response'
import { bridgeStatus, listInbox, reconcileAtStartup, type BridgeCtx } from '../services/cultural/bridge'

/**
 * Wave XI-A Cultural Bridge visibility for Helix Control (administrator only, read-only). Changes go through the
 * maintenance actions `cultural.*` (preview → approve → execute). There is no member-facing cultural route in XI-A,
 * no endpoint that accepts an upload, and nothing here contacts Aravien or any other service.
 */
export async function adminCulturalRoutes(app: FastifyInstance, opts: { db: DrizzleDB; dataDir: string }) {
  const requireAdmin = makeRequireAdmin(opts.db)
  const c = (): BridgeCtx => ({ db: opts.db, dataDir: opts.dataDir, now: () => new Date() })
  // Completes an anchor advance interrupted by a crash. Never moves the anchor backwards; never throws into start-up.
  try { reconcileAtStartup(c()) } catch { /* the status endpoint reports what is wrong; ordinary Helix keeps working */ }
  app.get('/admin/cultural/status', { preHandler: requireAdmin }, async () => ok({ bridge: bridgeStatus(c()) }))
  app.get('/admin/cultural/inbox', { preHandler: requireAdmin }, async () => ok({ entries: listInbox(c()) }))
}
