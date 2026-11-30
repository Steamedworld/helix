import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'

/**
 * Unified Home: one title, wherever it lives.
 *
 * A film or series can exist on this Home and in one or more Trusted Homes'
 * catalogs. Copies are treated as the same title only on strong evidence:
 *   - same kind and the same TMDB id, or
 *   - same kind, same title (case-insensitive) and the same known year,
 * and only across different Homes — two items on the same Home are never merged.
 * Every grouping is limited to libraries the viewer may see.
 */

export interface UnifyRow {
  id: string
  kind: string
  title: string
  year: number | null
  tmdb: string | null
  library_id: string
  node_id: string
  node_name: string | null
}

const UNIFIABLE = new Set(['movie', 'show'])

function inList(values: string[]) {
  return sql.join(values.map((v) => sql`${v}`), sql`, `)
}

function scope(ids: string[] | null) {
  if (ids === null) return sql`1 = 1`
  if (ids.length === 0) return sql`1 = 0`
  return sql`mi.library_id IN (${inList(ids)})`
}

function rowsFor(db: DrizzleDB, where: ReturnType<typeof sql>, viewable: string[] | null): UnifyRow[] {
  return db.all<UnifyRow>(sql`
    SELECT mi.id, mi.kind, mi.title, mi.year, mi.external_tmdb_id AS tmdb, mi.library_id, l.node_id, n.name AS node_name
    FROM media_items mi
    JOIN libraries l ON l.id = mi.library_id
    LEFT JOIN nodes n ON n.id = l.node_id
    WHERE ${where} AND ${scope(viewable)}
  `)
}

function keysOf(r: Pick<UnifyRow, 'kind' | 'tmdb' | 'title' | 'year'>): string[] {
  if (!UNIFIABLE.has(r.kind)) return []
  const keys: string[] = []
  if (r.tmdb) keys.push(`${r.kind}|tmdb|${r.tmdb}`)
  if (r.year) keys.push(`${r.kind}|ty|${r.title.trim().toLowerCase()}|${r.year}`)
  return keys
}

/** All viewer-visible copies of the given items' titles, grouped. */
function loadGroups(db: DrizzleDB, base: UnifyRow[], viewable: string[] | null): Map<string, UnifyRow[]> {
  const tmdbIds = [...new Set(base.filter((r) => UNIFIABLE.has(r.kind) && r.tmdb).map((r) => r.tmdb as string))]
  const titles = [...new Set(base.filter((r) => UNIFIABLE.has(r.kind) && r.year).map((r) => r.title.trim().toLowerCase()))]
  const clauses = []
  if (tmdbIds.length) clauses.push(sql`mi.external_tmdb_id IN (${inList(tmdbIds)})`)
  if (titles.length) clauses.push(sql`(lower(trim(mi.title)) IN (${inList(titles)}) AND mi.year IS NOT NULL)`)
  const candidates = clauses.length
    ? rowsFor(db, sql`mi.kind IN ('movie', 'show') AND (${sql.join(clauses, sql` OR `)})`, viewable)
    : []

  // Union-find over shared keys.
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let p = parent.get(x) ?? x
    while (p !== (parent.get(p) ?? p)) p = parent.get(p) ?? p
    parent.set(x, p)
    return p
  }
  const union = (a: string, b: string) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb) }
  const byKey = new Map<string, UnifyRow[]>()
  const all = new Map<string, UnifyRow>()
  for (const r of [...base, ...candidates]) all.set(r.id, r)
  for (const r of all.values()) for (const k of keysOf(r)) byKey.set(k, [...(byKey.get(k) ?? []), r])
  for (const members of byKey.values()) {
    for (let i = 1; i < members.length; i++) union(members[0].id, members[i].id)
  }
  const groups = new Map<string, UnifyRow[]>()
  for (const r of all.values()) {
    const root = find(r.id)
    groups.set(root, [...(groups.get(root) ?? []), r])
  }
  // A group holding two copies on the same Home is ambiguous: split it back apart.
  const out = new Map<string, UnifyRow[]>()
  for (const members of groups.values()) {
    const perNode = new Map<string, number>()
    for (const m of members) perNode.set(m.node_id, (perNode.get(m.node_id) ?? 0) + 1)
    if ([...perNode.values()].some((n) => n > 1)) {
      for (const m of members) out.set(m.id, [m])
    } else {
      for (const m of members) out.set(m.id, members)
    }
  }
  return out
}

/** Copies of one item's title that this viewer may see (the item itself first). */
export function equivalentCopies(db: DrizzleDB, itemId: string, viewable: string[] | null): UnifyRow[] {
  const base = rowsFor(db, sql`mi.id = ${itemId}`, viewable)
  if (base.length === 0) return []
  const group = loadGroups(db, base, viewable).get(itemId) ?? base
  return [base[0], ...group.filter((g) => g.id !== itemId)]
}

/**
 * Collapse a ranked id list so each title appears once. The representative is the
 * copy on this Home when one exists, otherwise the first-ranked copy. Returns the
 * other Homes holding each representative's title.
 */
export function unifyIds(db: DrizzleDB, ids: string[], localNodeId: string, viewable: string[] | null): { ids: string[]; alsoOn: Map<string, string[]>; repOf: Map<string, string> } {
  const alsoOn = new Map<string, string[]>()
  const repOf = new Map<string, string>()
  if (ids.length === 0) return { ids, alsoOn, repOf }
  const base = rowsFor(db, sql`mi.id IN (${inList(ids)})`, viewable)
  const groups = loadGroups(db, base, viewable)
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of ids) {
    const group = groups.get(id)
    if (!group) { if (!seen.has(id)) { out.push(id); seen.add(id) } repOf.set(id, id); continue }
    if (group.some((g) => seen.has(g.id))) { const r = out.find((o) => group.some((g) => g.id === o)); if (r) repOf.set(id, r); continue }
    const rep = group.find((g) => g.node_id === localNodeId) ?? group.find((g) => g.id === id) ?? group[0]
    group.forEach((g) => seen.add(g.id))
    out.push(rep.id)
    repOf.set(id, rep.id)
    const others = [...new Set(group.filter((g) => g.node_id !== rep.node_id).map((g) => (g.node_id === localNodeId ? 'This Home' : g.node_name ?? 'A Trusted Home')))]
    if (others.length) alsoOn.set(rep.id, others)
  }
  return { ids: out, alsoOn, repOf }
}

/** Every viewer-visible copy (including the items themselves) of the given items' titles. */
export function allCopiesOf(db: DrizzleDB, ids: string[], viewable: string[] | null): Set<string> {
  const out = new Set(ids)
  if (ids.length === 0) return out
  const base = rowsFor(db, sql`mi.id IN (${inList(ids)})`, viewable)
  const groups = loadGroups(db, base, viewable)
  for (const id of ids) for (const g of groups.get(id) ?? []) out.add(g.id)
  return out
}
