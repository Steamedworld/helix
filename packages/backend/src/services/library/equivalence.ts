import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'

/**
 * Is another copy *demonstrably the same cut* of a title?
 *
 * Unification (unify.ts) groups copies by TMDB id or title+year, which is enough to *show* them
 * together. Switching a playing session to another copy needs more: a different cut, edition or
 * runtime would put the viewer at the wrong moment of the film. So:
 *
 *   verified  both copies report a duration and some pair of their versions agree within
 *             max(45 s, 2 %), and neither copy names an edition the other does not
 *   probable  the evidence does not contradict (e.g. a duration is unknown) — offered, never automatic
 *   mismatch  a differing edition (Director's Cut, Extended, …) or no pair of durations agree
 *
 * A different episode is never equivalent: episodes match only on season and episode number
 * (see failover.ts), and the same duration rule applies.
 */

export type EquivalenceLevel = 'verified' | 'probable' | 'mismatch'
export interface Equivalence { level: EquivalenceLevel; reason: 'same_cut' | 'duration_unknown' | 'different_cut' | 'different_edition' }

const EDITION_PATTERNS: Array<[string, RegExp]> = [
  ['directors_cut', /director'?s?[ ._-]*cut/i],
  ['extended', /\bextended\b/i],
  ['theatrical', /\btheatrical\b/i],
  ['unrated', /\bunrated\b/i],
  ['uncut', /\buncut\b/i],
  ['remastered', /\bremaster(ed)?\b/i],
  ['imax', /\bimax\b/i],
  ['final_cut', /\bfinal[ ._-]*cut\b/i],
  ['special_edition', /\bspecial[ ._-]*edition\b/i],
  ['redux', /\bredux\b/i],
]

export function editionsOf(...texts: Array<string | null | undefined>): Set<string> {
  const out = new Set<string>()
  const hay = texts.filter(Boolean).join(' ')
  for (const [name, re] of EDITION_PATTERNS) if (re.test(hay)) out.add(name)
  return out
}

interface CopyFacts { durations: number[]; editions: Set<string> }

function factsOf(db: DrizzleDB, itemId: string): CopyFacts {
  const rows = db.all<{ duration: number | null; label: string | null; filename: string | null }>(sql`
    SELECT v.duration_seconds AS duration, v.label AS label, f.filename AS filename
    FROM media_versions v LEFT JOIN media_files f ON f.media_version_id = v.id
    WHERE v.media_item_id = ${itemId}
  `)
  const title = db.get<{ title: string; episode_title: string | null }>(sql`SELECT title, episode_title FROM media_items WHERE id = ${itemId}`)
  const durations = [...new Set(rows.map((r) => r.duration).filter((d): d is number => typeof d === 'number' && d > 0))]
  return { durations, editions: editionsOf(title?.title, ...rows.map((r) => r.label), ...rows.map((r) => r.filename)) }
}

export function durationsAgree(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(45, 0.02 * Math.max(a, b))
}

export function compareCopies(db: DrizzleDB, itemA: string, itemB: string): Equivalence {
  const a = factsOf(db, itemA)
  const b = factsOf(db, itemB)
  const sameEditions = a.editions.size === b.editions.size && [...a.editions].every((e) => b.editions.has(e))
  if (!sameEditions) return { level: 'mismatch', reason: 'different_edition' }
  if (a.durations.length === 0 || b.durations.length === 0) return { level: 'probable', reason: 'duration_unknown' }
  const agree = a.durations.some((x) => b.durations.some((y) => durationsAgree(x, y)))
  return agree ? { level: 'verified', reason: 'same_cut' } : { level: 'mismatch', reason: 'different_cut' }
}

/** Best known duration (seconds) of an item's copy that agrees with `reference`, else the longest known. */
export function durationOf(db: DrizzleDB, itemId: string, reference?: number | null): number | null {
  const { durations } = factsOf(db, itemId)
  if (durations.length === 0) return null
  if (reference) { const m = durations.find((d) => durationsAgree(d, reference)); if (m) return m }
  return Math.max(...durations)
}
