import { randomUUID } from 'crypto'
import { emptyPlan, type Plan } from './planner'

/**
 * Ephemeral, member-bound conversation memory. It holds ONLY the last structured Plan (closed fields), never ids, titles,
 * results or the member's words beyond leftover search terms. In memory only: nothing is persisted, a restart forgets
 * everything, and entries expire. Permissions are NOT cached here: every turn re-resolves scope and re-runs the plan.
 */
export const TTL_MS = 20 * 60_000
export const MAX_TURNS = 20
const MAX_CONVERSATIONS = 500

interface Conv { userId: string; plan: Plan; turns: number; expires: number }
const store = new Map<string, Conv>()

function sweep(now: number) {
  for (const [k, v] of store) if (v.expires <= now) store.delete(k)
  while (store.size > MAX_CONVERSATIONS) { const first = store.keys().next().value as string; store.delete(first) }
}

/** Merge a follow-up into the previous plan: constraints accumulate, a newer value of a single-valued field wins. */
export function mergePlans(prev: Plan, next: Plan): Plan {
  const uniq = <T,>(a: T[], b: T[]) => [...new Set([...a, ...b])]
  const out: Plan = { ...prev }
  out.themes = uniq(prev.themes.filter((t) => !next.excludeThemes.includes(t)), next.themes)
  out.excludeThemes = uniq(prev.excludeThemes.filter((t) => !next.themes.includes(t)), next.excludeThemes)
  if (next.themes.length) out.themeMode = next.themeMode
  out.genres = uniq(prev.genres.filter((g) => !next.excludeGenres.includes(g)), next.genres)
  out.excludeGenres = uniq(prev.excludeGenres.filter((g) => !next.genres.includes(g)), next.excludeGenres)
  for (const k of ['yearFrom', 'yearTo', 'maxMinutes', 'minMinutes', 'similarTo', 'kinds'] as const) if (next[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = next[k]
  out.creators = uniq(prev.creators, next.creators)
  out.unwatched = prev.unwatched || next.unwatched
  out.personal = prev.personal || next.personal
  out.text = next.text || prev.text
  out.unsupported = uniq(prev.unsupported, next.unsupported)
  out.unapplied = uniq(prev.unapplied ?? [], next.unapplied ?? []).slice(0, 4)
  return out
}

export function openTurn(userId: string, conversationId: string | undefined, now = Date.now()): { id: string; prev: Plan; turn: number } | 'unknown' | 'too_long' {
  sweep(now)
  if (!conversationId) return { id: randomUUID(), prev: emptyPlan(), turn: 1 }
  const c = store.get(conversationId)
  // Someone else's conversation is indistinguishable from a missing one.
  if (!c || c.userId !== userId || c.expires <= now) return 'unknown'
  if (c.turns >= MAX_TURNS) return 'too_long'
  return { id: conversationId, prev: c.plan, turn: c.turns + 1 }
}

export function saveTurn(userId: string, id: string, plan: Plan, turn: number, now = Date.now()): void {
  store.set(id, { userId, plan, turns: turn, expires: now + TTL_MS })
}

export function endConversation(userId: string, id: string): boolean {
  const c = store.get(id)
  if (!c || c.userId !== userId) return false
  return store.delete(id)
}

export function forgetMember(userId: string): void { for (const [k, v] of store) if (v.userId === userId) store.delete(k) }
export function conversationCount(): number { return store.size }
export function _resetConversations(): void { store.clear() }
