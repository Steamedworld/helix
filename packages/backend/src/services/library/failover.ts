import { existsSync } from 'fs'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { canPlayLibrary, getViewableLibraryIds } from '../../lib/permissions'
import { equivalentCopies, type UnifyRow } from './unify'
import { compareCopies, durationOf, durationsAgree, type Equivalence } from './equivalence'
import { probeRemoteItem, MAX_PROBES_PER_CALL, type SourceHealth } from '../federation/sourceHealth'

/**
 * Bounded playback failover across Homes (Wave III phase 3).
 *
 * Given the item that stopped playing and the last position the player confirmed, find an
 * authorised, healthy, demonstrably equivalent alternative and say what to do:
 *
 *   auto   switch now — only for a `verified` equivalent that is `healthy`, with a position that
 *          lies inside its runtime, and only while the loop budget allows
 *   offer  show the viewer the alternatives; the switch is theirs to make
 *   none   nothing safe to switch to
 *
 * Never writes: choosing a source does not touch watch progress. Progress is saved by normal
 * playback of whichever copy actually plays. Unauthorised copies are never read, probed, counted
 * or named: candidates are filtered by the viewer's own library permissions first.
 */

export const MAX_AUTO_SWITCHES = 2
const AUTO_WINDOW_MS = 10 * 60_000
const MAX_FAILED_IDS = 8

export interface FailoverRequest {
  positionSeconds: number
  /** Items the player already failed on in this session (bounds retry loops). */
  failedItemIds?: string[]
  /** 'interrupted' may switch automatically; 'recovery_check' only reports (never switches). */
  intent?: 'interrupted' | 'recovery_check'
  audioLanguage?: string | null
  subtitleLanguage?: string | null
}

export interface FailoverAlternative {
  mediaItemId: string
  home: string
  local: boolean
  health: SourceHealth | 'ready' | 'missing'
  equivalence: Equivalence
  resolutionHeight: number | null
  /** Where to resume on this copy, clamped inside its runtime. */
  resumeAt: number
  /** The position was confirmed to lie inside this copy's runtime. */
  resumeVerified: boolean
}

export interface FailoverPlan {
  action: 'auto' | 'offer' | 'none'
  reason: string
  alternatives: FailoverAlternative[]
  /** Copies of this title the viewer may play that were excluded as a different cut or edition. */
  excludedDifferentCut: number
  preferences: { audioLanguage: string | null; subtitleLanguage: string | null }
  autoSwitchesRemaining: number
}

const ledger = new Map<string, number[]>() // `${userId}:${titleKey}` → auto-switch timestamps
export function resetFailoverLedger(): void { ledger.clear() }

const LANG_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/
const cleanLang = (v: unknown) => (typeof v === 'string' && LANG_RE.test(v) ? v.toLowerCase() : null)

function row(db: DrizzleDB, id: string, viewable: string[] | null): UnifyRow | null {
  const scope = viewable === null ? sql`1 = 1` : viewable.length === 0 ? sql`1 = 0` : sql`mi.library_id IN (${sql.join(viewable.map((v) => sql`${v}`), sql`, `)})`
  return db.get<UnifyRow>(sql`
    SELECT mi.id, mi.kind, mi.title, mi.year, mi.external_tmdb_id AS tmdb, mi.library_id, l.node_id, n.name AS node_name
    FROM media_items mi JOIN libraries l ON l.id = mi.library_id LEFT JOIN nodes n ON n.id = l.node_id
    WHERE mi.id = ${id} AND ${scope}`) ?? null
}

/** The other copies of this exact playable thing: a film's copies, or the same numbered episode of the same series. */
function candidatesOf(db: DrizzleDB, itemId: string, viewable: string[] | null): UnifyRow[] {
  const self = row(db, itemId, viewable)
  if (!self) return []
  if (self.kind === 'movie') return equivalentCopies(db, itemId, viewable).filter((c) => c.id !== itemId)
  if (self.kind !== 'episode') return []

  const ep = db.get<{ season: number | null; episode: number | null; parent_id: string | null }>(sql`SELECT season_number AS season, episode_number AS episode, parent_id FROM media_items WHERE id = ${itemId}`)
  if (!ep || ep.season === null || ep.episode === null) return []
  // Walk up to the series.
  let cur = ep.parent_id
  let showId: string | null = null
  for (let i = 0; i < 4 && cur; i++) {
    const p = db.get<{ id: string; kind: string; parent_id: string | null }>(sql`SELECT id, kind, parent_id FROM media_items WHERE id = ${cur}`)
    if (!p) break
    if (p.kind === 'show') { showId = p.id; break }
    cur = p.parent_id
  }
  if (!showId) return []
  const others = equivalentCopies(db, showId, viewable).filter((c) => c.id !== showId)
  const out: UnifyRow[] = []
  for (const show of others) {
    const found = db.get<{ id: string }>(sql`
      WITH RECURSIVE d(id) AS (
        SELECT id FROM media_items WHERE parent_id = ${show.id}
        UNION ALL SELECT m.id FROM media_items m JOIN d ON m.parent_id = d.id
      )
      SELECT m.id FROM media_items m JOIN d ON d.id = m.id
      WHERE m.kind = 'episode' AND m.season_number = ${ep.season} AND m.episode_number = ${ep.episode} LIMIT 1`)
    if (found) { const r = row(db, found.id, viewable); if (r) out.push(r) }
  }
  return out
}

function localState(db: DrizzleDB, itemId: string): { ready: boolean; height: number | null } {
  const files = db.all<{ path: string; height: number | null }>(sql`
    SELECT f.path AS path, v.resolution_height AS height FROM media_files f JOIN media_versions v ON v.id = f.media_version_id
    WHERE f.media_item_id = ${itemId} AND f.missing_at IS NULL ORDER BY coalesce(v.resolution_height, 0) DESC`)
  const present = files.find((f) => !f.path.startsWith('remote://') && existsSync(f.path))
  return { ready: !!present, height: present?.height ?? files[0]?.height ?? null }
}

function remoteHeight(db: DrizzleDB, itemId: string): number | null {
  return db.get<{ h: number | null }>(sql`SELECT max(resolution_height) AS h FROM media_versions WHERE media_item_id = ${itemId}`)?.h ?? null
}

export async function planFailover(
  db: DrizzleDB, user: AuthUser, itemId: string, localNodeId: string, dataDir: string, req: FailoverRequest, now = Date.now(),
): Promise<FailoverPlan | null> {
  const viewable = await getViewableLibraryIds(user, db)
  const self = row(db, itemId, viewable)
  if (!self || !(await canPlayLibrary(user, self.library_id, db))) return null

  const position = Number.isFinite(req.positionSeconds) ? Math.min(Math.max(req.positionSeconds, 0), 1_000_000) : 0
  const failed = new Set((req.failedItemIds ?? []).filter((x) => typeof x === 'string').slice(0, MAX_FAILED_IDS))
  const preferences = { audioLanguage: cleanLang(req.audioLanguage), subtitleLanguage: cleanLang(req.subtitleLanguage) }
  const titleKey = [itemId, ...candidatesOf(db, itemId, viewable).map((c) => c.id)].sort()[0]
  const ledgerKey = `${user.id}:${titleKey}`
  const recent = (ledger.get(ledgerKey) ?? []).filter((t) => now - t < AUTO_WINDOW_MS)
  const autoLeft = Math.max(0, MAX_AUTO_SWITCHES - recent.length)

  // 1. Only copies this viewer may play are ever considered.
  let excludedDifferentCut = 0
  const pool: Array<{ c: UnifyRow; eq: Equivalence }> = []
  for (const c of candidatesOf(db, itemId, viewable)) {
    if (failed.has(c.id)) continue
    if (!(await canPlayLibrary(user, c.library_id, db))) continue
    const eq = compareCopies(db, itemId, c.id)
    if (eq.level === 'mismatch') { excludedDifferentCut++; continue }
    pool.push({ c, eq })
  }

  // 2. Live health, bounded. Local copies are checked on disk; remote ones asked at their source.
  const refDuration = durationOf(db, itemId)
  const remote = pool.filter((p) => p.c.node_id !== localNodeId)
    .sort((a, b) => (remoteHeight(db, b.c.id) ?? 0) - (remoteHeight(db, a.c.id) ?? 0) || a.c.id.localeCompare(b.c.id))
  const probed = new Map<string, SourceHealth>()
  await Promise.all(remote.slice(0, MAX_PROBES_PER_CALL).map(async (p) => {
    probed.set(p.c.id, (await probeRemoteItem(db, dataDir, p.c.node_id, p.c.id, now, { fresh: true })).health)
  }))

  const alternatives: FailoverAlternative[] = []
  for (const { c, eq } of pool) {
    const local = c.node_id === localNodeId
    let health: FailoverAlternative['health']
    let height: number | null
    if (local) { const s = localState(db, c.id); health = s.ready ? 'ready' : 'missing'; height = s.height }
    else { health = probed.get(c.id) ?? 'unchecked'; height = remoteHeight(db, c.id) }
    const dur = durationOf(db, c.id, refDuration)
    // Resume only inside the copy's runtime (with the same tolerance the equivalence check used).
    const resumeVerified = dur !== null && (position <= dur || durationsAgree(position, dur))
    const resumeAt = dur !== null ? Math.min(position, Math.max(0, dur - 10)) : position
    alternatives.push({
      mediaItemId: c.id, home: local ? 'This Home' : c.node_name ?? 'A Trusted Home', local, health, equivalence: eq,
      resolutionHeight: height, resumeAt, resumeVerified,
    })
  }

  const usable = (a: FailoverAlternative) => a.health === 'healthy' || a.health === 'ready'
  const rank = (a: FailoverAlternative) =>
    (a.local ? 0 : 1) * 1000 + (a.equivalence.level === 'verified' ? 0 : 1) * 100 - Math.min(99, Math.floor((a.resolutionHeight ?? 0) / 100))
  alternatives.sort((a, b) => rank(a) - rank(b) || a.mediaItemId.localeCompare(b.mediaItemId))
  const offered = alternatives.filter((a) => usable(a) || a.health === 'unchecked')
  const best = alternatives.find(usable)

  const base = { alternatives: offered, excludedDifferentCut, preferences, autoSwitchesRemaining: autoLeft }
  if (!best && offered.length === 0) {
    return { action: 'none', reason: alternatives.length === 0 ? 'No other copy of this title is available to you.' : 'The other copies of this title are not reachable right now.', ...base }
  }
  const mayAuto = req.intent !== 'recovery_check' && best && best.equivalence.level === 'verified' && best.resumeVerified && autoLeft > 0
  if (mayAuto) {
    ledger.set(ledgerKey, [...recent, now])
    return { action: 'auto', reason: `Switching to ${best.home}.`, ...base, autoSwitchesRemaining: autoLeft - 1 }
  }
  const why = !best ? 'Some copies could not be checked.'
    : req.intent === 'recovery_check' ? 'Another copy is available.'
    : autoLeft === 0 ? 'Automatic switching was used up for now. Choose a source.'
    : best.equivalence.level !== 'verified' ? 'This copy may not be the same cut, so the switch is up to you.'
    : 'Your position could not be confirmed on that copy, so the switch is up to you.'
  return { action: 'offer', reason: why, ...base }
}
