import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { unifyIds } from '../services/library/unify'
import { makeScope, scopeSql } from '../services/intel/scope'
import { getIntelRuntime } from '../services/intel/runtime'
import { Gate } from '../services/intel/guard'
import { ProviderError } from '../services/intel/providers/types'
import { MAX_QUERY, planQuery } from '../services/intel/ask/planner'
import { runPlan } from '../services/intel/ask/execute'
import { endConversation, mergePlans, openTurn, saveTurn, MAX_TURNS } from '../services/intel/ask/conversation'
import { applyProposal, getPlanAssistant } from '../services/intel/ask/assistant'
import { THEMES_V1 } from '../services/intel/taxonomy'

/**
 * Ask Helix. Member-scoped, ephemeral, read-only. The query becomes a structured plan, the plan runs through a closed set of
 * scoped read operations, and the answer is built from stored facts. Off (404) while Helix Intelligence is off.
 */
const RATE_PER_MIN = 30
const ASSIST_TIMEOUT_MS = 3000

export async function askRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null }) {
  const { db, localNodeId } = opts
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)
  const gate = new Gate(2, 6)
  const hits = new Map<string, number[]>()
  const limited = (userId: string): boolean => {
    const now = Date.now()
    const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= RATE_PER_MIN) { hits.set(userId, recent); return true }
    recent.push(now); hits.set(userId, recent)
    if (hits.size > 2000) for (const k of hits.keys()) { hits.delete(k); if (hits.size <= 1000) break }
    return false
  }
  const off = (reply: { status: (n: number) => unknown }) => { if (getIntelRuntime(db).settings.enabled) return false; reply.status(404); return true }

  app.post<{ Body: { query?: unknown; conversationId?: unknown; limit?: unknown } }>('/discover/ask', { preHandler: requireAuth }, async (req, reply) => {
    if (off(reply)) return err('Ask Helix is not enabled')
    const b = req.body ?? {}
    if (typeof b.query !== 'string' || (b.conversationId !== undefined && typeof b.conversationId !== 'string') || (b.limit !== undefined && typeof b.limit !== 'number')) { reply.status(400); return err('Invalid question') }
    if (b.query.length > MAX_QUERY * 4) { reply.status(400); return err('That question is too long') }
    const user = req.user!
    if (limited(user.id)) { reply.status(429); return err('Too many questions. Try again in a minute.') }
    const turn = openTurn(user.id, b.conversationId as string | undefined)
    if (turn === 'unknown') { reply.status(404); return err('That conversation has ended') }
    if (turn === 'too_long') { reply.status(409); return err(`A conversation holds up to ${MAX_TURNS} questions. Start a new one.`) }

    // Scope is re-resolved on EVERY turn, so revoked access takes effect immediately.
    const viewable = await getViewableLibraryIds(user, db)
    const scope = makeScope(viewable)
    let fresh = planQuery(db, scope, b.query)
    let assisted = false
    const assistant = getPlanAssistant()
    if (assistant) {
      const genres = new Set(db.all<{ g: string }>(sql`SELECT DISTINCT g.genre AS g FROM media_genres g JOIN media_items mi ON mi.id = g.media_item_id WHERE ${scopeSql(scope)} ORDER BY g.genre LIMIT 200`).map((r) => r.g))
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), ASSIST_TIMEOUT_MS)
      try {
        const raw = await gate.run(() => assistant!.refine({ query: b.query as string, plan: fresh, themeIds: THEMES_V1.map((t) => t.id), genres: [...genres] }, ctl.signal), ctl.signal)
        const r = applyProposal(fresh, raw, genres)
        assisted = r.plan !== fresh && JSON.stringify(r.plan) !== JSON.stringify(fresh)
        fresh = r.plan
      } catch { /* the assistant is optional: any failure falls back to the deterministic plan */ } finally { clearTimeout(timer) }
    }
    const plan = b.conversationId ? mergePlans(turn.prev, fresh) : fresh
    let answer
    try {
      answer = await gate.run(() => runPlan(db, scope, user.id, plan, { limit: typeof b.limit === 'number' ? b.limit : 12, mode: assisted ? 'assisted' : 'basic' }))
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'busy') { reply.status(503); return err('Ask Helix is busy. Try again shortly.') }
      throw e
    }
    saveTurn(user.id, turn.id, plan, turn.turn)

    // collapse copies held by several Homes, then build real media cards
    const u = unifyIds(db, answer.matches.map((m) => m.mediaItemId), localNodeId, viewable)
    const seen = new Set<string>()
    const matches = []
    for (const m of answer.matches) { const id = u.repOf.get(m.mediaItemId) ?? m.mediaItemId; if (seen.has(id)) continue; seen.add(id); matches.push({ ...m, mediaItemId: id }) }
    const items = await buildItemCards(db, matches.map((m) => m.mediaItemId), user.id, baseUrl, localNodeId, u.alsoOn)
    return ok({ conversationId: turn.id, turn: turn.turn, ...answer, matches, items })
  })

  app.delete<{ Params: { id: string } }>('/discover/ask/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (off(reply)) return err('Ask Helix is not enabled')
    return ok({ ended: endConversation(req.user!.id, req.params.id) })
  })
}
