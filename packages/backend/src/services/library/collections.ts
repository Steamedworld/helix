import { and, eq, or, sql, inArray } from 'drizzle-orm'
import { collections, collectionItems, mediaItems } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { getViewableLibraryIds } from '../../lib/permissions'
import { validateIntelligentRules, evaluateIntelligent, IntelligentRuleError } from '../intel/intelligentCollections'
import { warmScope } from '../intel/constellation'
import { getIntelRuntime } from '../intel/runtime'
import { makeScope } from '../intel/scope'
import { searchLibrary, BROWSE_KINDS, SORTS, type LibraryFilters, type SortKey } from './search'

/**
 * Collections: manual (curated list) or smart (saved filter evaluated per viewer).
 *
 * Visibility:
 *   - private   — only the owner can see or change it (admins included: a member's
 *                 private collection is not household data).
 *   - household — created and edited by admins, visible to everyone.
 * Items are always filtered by the viewer's own library permissions, so a shared
 * collection never reveals media a member cannot see.
 */

export type Collection = typeof collections.$inferSelect

export class CollectionError extends Error {
  constructor(public code: 'not_found' | 'forbidden' | 'invalid', message: string) { super(message) }
}

export interface SmartRules extends LibraryFilters {
  sort?: Exclude<SortKey, 'relevance'>
  limit?: number
}

const MAX_SMART_LIMIT = 200
const MAX_MANUAL_ITEMS = 2000

export function validateRules(raw: unknown): SmartRules {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CollectionError('invalid', 'rules must be an object')
  const r = raw as Record<string, unknown>
  const allowed = new Set(['kinds', 'genres', 'person', 'yearFrom', 'yearTo', 'libraryIds', 'unwatched', 'sort', 'limit'])
  for (const k of Object.keys(r)) if (!allowed.has(k)) throw new CollectionError('invalid', `Unknown rule: ${k}`)
  const out: SmartRules = {}
  const strArray = (k: string, max: number): string[] | undefined => {
    const v = r[k]
    if (v === undefined) return undefined
    if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || x.length === 0 || x.length > 128)) {
      throw new CollectionError('invalid', `Invalid ${k}`)
    }
    return v as string[]
  }
  const kinds = strArray('kinds', 4)
  if (kinds) {
    if (kinds.some((k) => !(BROWSE_KINDS as readonly string[]).includes(k))) throw new CollectionError('invalid', 'Invalid kinds')
    out.kinds = kinds as SmartRules['kinds']
  }
  out.genres = strArray('genres', 10)
  out.libraryIds = strArray('libraryIds', 50)
  if (r.person !== undefined) {
    if (typeof r.person !== 'string' || !r.person.trim() || r.person.length > 128) throw new CollectionError('invalid', 'Invalid person')
    out.person = r.person.trim()
  }
  for (const k of ['yearFrom', 'yearTo'] as const) {
    if (r[k] !== undefined) {
      if (!Number.isInteger(r[k]) || (r[k] as number) < 1870 || (r[k] as number) > 2200) throw new CollectionError('invalid', `Invalid ${k}`)
      out[k] = r[k] as number
    }
  }
  if (r.unwatched !== undefined) {
    if (typeof r.unwatched !== 'boolean') throw new CollectionError('invalid', 'Invalid unwatched')
    out.unwatched = r.unwatched
  }
  if (r.sort !== undefined) {
    if (typeof r.sort !== 'string' || r.sort === 'relevance' || !(SORTS as readonly string[]).includes(r.sort)) throw new CollectionError('invalid', 'Invalid sort')
    out.sort = r.sort as SmartRules['sort']
  }
  if (r.limit !== undefined) {
    if (!Number.isInteger(r.limit) || (r.limit as number) < 1 || (r.limit as number) > MAX_SMART_LIMIT) throw new CollectionError('invalid', 'Invalid limit')
    out.limit = r.limit as number
  }
  for (const k of Object.keys(out) as Array<keyof SmartRules>) if (out[k] === undefined) delete out[k]
  return out
}

function validateIntelligent(raw: unknown) {
  try { return validateIntelligentRules(raw) } catch (e) {
    if (e instanceof IntelligentRuleError) throw new CollectionError('invalid', e.message)
    throw e
  }
}

export function canViewCollection(user: AuthUser, c: Collection): boolean {
  return c.visibility === 'household' || c.owner_user_id === user.id
}

export function canEditCollection(user: AuthUser, c: Collection): boolean {
  if (c.visibility === 'household') return user.role === 'admin'
  return c.owner_user_id === user.id
}

export async function listCollections(db: DrizzleDB, user: AuthUser): Promise<Collection[]> {
  return db.select().from(collections)
    .where(or(eq(collections.visibility, 'household'), and(eq(collections.visibility, 'private'), eq(collections.owner_user_id, user.id))))
    .orderBy(sql`${collections.visibility} = 'private' DESC, lower(${collections.name}) ASC`)
}

export async function getCollectionFor(db: DrizzleDB, user: AuthUser, id: string): Promise<Collection> {
  const [c] = await db.select().from(collections).where(eq(collections.id, id))
  // A collection the viewer may not see is reported exactly like a missing one.
  if (!c || !canViewCollection(user, c)) throw new CollectionError('not_found', 'Collection not found')
  return c
}

async function requireEditable(db: DrizzleDB, user: AuthUser, id: string): Promise<Collection> {
  const c = await getCollectionFor(db, user, id)
  if (!canEditCollection(user, c)) throw new CollectionError('forbidden', 'Only the owner can change this collection')
  return c
}

export interface CollectionInput {
  name?: unknown
  description?: unknown
  kind?: unknown
  rules?: unknown
  visibility?: unknown
}

function validName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 120) throw new CollectionError('invalid', 'name must be 1–120 characters')
  return v.trim()
}
function validDescription(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || v.length > 2000) throw new CollectionError('invalid', 'description too long')
  return v.trim()
}

export async function createCollection(db: DrizzleDB, user: AuthUser, input: CollectionInput): Promise<Collection> {
  const name = validName(input.name)
  const kind = input.kind ?? 'manual'
  if (kind !== 'manual' && kind !== 'smart' && kind !== 'intelligent') throw new CollectionError('invalid', 'kind must be manual, smart or intelligent')
  if (kind === 'intelligent' && !getIntelRuntime(db).settings.enabled) throw new CollectionError('invalid', 'Helix Intelligence is not turned on')
  const visibility = input.visibility ?? 'private'
  if (visibility !== 'private' && visibility !== 'household') throw new CollectionError('invalid', 'visibility must be private or household')
  if (visibility === 'household' && user.role !== 'admin') throw new CollectionError('forbidden', 'Only admins can create household collections')
  const rules = kind === 'smart' ? validateRules(input.rules ?? {}) : kind === 'intelligent' ? validateIntelligent(input.rules) : null
  const now = new Date().toISOString()
  const row = {
    id: crypto.randomUUID(),
    owner_user_id: visibility === 'household' ? null : user.id,
    name,
    description: validDescription(input.description),
    kind: kind as 'manual' | 'smart' | 'intelligent',
    rules_json: rules ? JSON.stringify(rules) : null,
    visibility: visibility as 'private' | 'household',
    created_at: now,
    updated_at: now,
  }
  await db.insert(collections).values(row)
  return row
}

export async function updateCollection(db: DrizzleDB, user: AuthUser, id: string, input: CollectionInput): Promise<Collection> {
  const c = await requireEditable(db, user, id)
  const set: Partial<Collection> = { updated_at: new Date().toISOString() }
  if (input.name !== undefined) set.name = validName(input.name)
  if (input.description !== undefined) set.description = validDescription(input.description)
  if (input.rules !== undefined) {
    if (c.kind !== 'smart' && c.kind !== 'intelligent') throw new CollectionError('invalid', 'Only smart collections have rules')
    set.rules_json = JSON.stringify(c.kind === 'intelligent' ? validateIntelligent(input.rules) : validateRules(input.rules))
  }
  if (input.visibility !== undefined && input.visibility !== c.visibility) {
    throw new CollectionError('invalid', 'Visibility cannot be changed; create a new collection')
  }
  if (input.kind !== undefined && input.kind !== c.kind) throw new CollectionError('invalid', 'Kind cannot be changed')
  await db.update(collections).set(set).where(eq(collections.id, id))
  return { ...c, ...set }
}

export async function deleteCollection(db: DrizzleDB, user: AuthUser, id: string): Promise<void> {
  await requireEditable(db, user, id)
  await db.delete(collections).where(eq(collections.id, id))
}

async function viewableItem(db: DrizzleDB, user: AuthUser, mediaItemId: string): Promise<boolean> {
  const [item] = await db.select({ library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, mediaItemId))
  if (!item) return false
  const ids = await getViewableLibraryIds(user, db)
  return ids === null || ids.includes(item.library_id)
}

export async function addCollectionItem(db: DrizzleDB, user: AuthUser, id: string, mediaItemId: string): Promise<void> {
  const c = await requireEditable(db, user, id)
  if (c.kind !== 'manual') throw new CollectionError('invalid', 'Smart collections are filled by their rules')
  if (typeof mediaItemId !== 'string' || !(await viewableItem(db, user, mediaItemId))) {
    throw new CollectionError('not_found', 'Media item not found')
  }
  const [{ n, maxPos }] = db.all<{ n: number; maxPos: number | null }>(sql`
    SELECT count(*) AS n, max(position) AS maxPos FROM collection_items WHERE collection_id = ${id}
  `)
  if (n >= MAX_MANUAL_ITEMS) throw new CollectionError('invalid', 'Collection is full')
  await db.insert(collectionItems)
    .values({ collection_id: id, media_item_id: mediaItemId, position: (maxPos ?? -1) + 1, added_at: new Date().toISOString() })
    .onConflictDoNothing()
  await db.update(collections).set({ updated_at: new Date().toISOString() }).where(eq(collections.id, id))
}

export async function removeCollectionItem(db: DrizzleDB, user: AuthUser, id: string, mediaItemId: string): Promise<void> {
  await requireEditable(db, user, id)
  await db.delete(collectionItems).where(and(eq(collectionItems.collection_id, id), eq(collectionItems.media_item_id, mediaItemId)))
}

/** Reorder a manual collection. Ids not in the collection are ignored; missing ones keep relative order at the end. */
export async function reorderCollection(db: DrizzleDB, user: AuthUser, id: string, order: unknown): Promise<void> {
  const c = await requireEditable(db, user, id)
  if (c.kind !== 'manual') throw new CollectionError('invalid', 'Smart collections are ordered by their rules')
  if (!Array.isArray(order) || order.length > MAX_MANUAL_ITEMS || order.some((x) => typeof x !== 'string')) {
    throw new CollectionError('invalid', 'order must be an array of media item ids')
  }
  const current = await db.select({ media_item_id: collectionItems.media_item_id }).from(collectionItems)
    .where(eq(collectionItems.collection_id, id)).orderBy(collectionItems.position)
  const present = new Set(current.map((r) => r.media_item_id))
  const requested = (order as string[]).filter((m, i, a) => present.has(m) && a.indexOf(m) === i)
  const rest = current.map((r) => r.media_item_id).filter((m) => !requested.includes(m))
  const final = [...requested, ...rest]
  db.transaction((tx) => {
    final.forEach((m, i) => {
      tx.update(collectionItems).set({ position: i })
        .where(and(eq(collectionItems.collection_id, id), eq(collectionItems.media_item_id, m))).run()
    })
  })
}

/** Item ids for this viewer, in display order, permission-filtered. */
export async function collectionItemIds(db: DrizzleDB, user: AuthUser, c: Collection, limit = 200, offset = 0): Promise<{ ids: string[]; total: number }> {
  const viewable = await getViewableLibraryIds(user, db)
  if (c.kind === 'intelligent') {
    // Evaluated per viewer, inside their libraries. Off while Helix Intelligence is off; never an executable query.
    if (!getIntelRuntime(db).settings.enabled) return { ids: [], total: 0 }
    const scope = makeScope(viewable)
    await warmScope(db, scope)
    return evaluateIntelligent(db, scope, user.id, validateIntelligent(c.rules_json ? JSON.parse(c.rules_json) : undefined), limit, offset)
  }
  if (c.kind === 'smart') {
    const rules = c.rules_json ? validateRules(JSON.parse(c.rules_json)) : {}
    const cap = rules.limit ?? MAX_SMART_LIMIT
    const res = await searchLibrary(db, {
      ...rules, sort: rules.sort ?? 'added', limit: Math.max(0, Math.min(limit, cap - offset)), offset,
      viewableLibraryIds: viewable, userId: user.id,
    })
    return { ids: res.ids, total: Math.min(res.total, cap) }
  }
  const conditions = [eq(collectionItems.collection_id, c.id)]
  if (viewable !== null) {
    if (viewable.length === 0) return { ids: [], total: 0 }
    conditions.push(inArray(mediaItems.library_id, viewable))
  }
  const rows = await db.select({ id: collectionItems.media_item_id }).from(collectionItems)
    .innerJoin(mediaItems, eq(mediaItems.id, collectionItems.media_item_id))
    .where(and(...conditions))
    .orderBy(collectionItems.position)
  return { ids: rows.slice(offset, offset + limit).map((r) => r.id), total: rows.length }
}

/** Manual collections (that this user can edit) and whether each contains the item. */
export async function collectionsContaining(db: DrizzleDB, user: AuthUser, mediaItemId: string) {
  const all = await listCollections(db, user)
  const editable = all.filter((c) => c.kind === 'manual' && canEditCollection(user, c))
  if (editable.length === 0) return []
  const rows = await db.select({ id: collectionItems.collection_id }).from(collectionItems)
    .where(and(eq(collectionItems.media_item_id, mediaItemId), inArray(collectionItems.collection_id, editable.map((c) => c.id))))
  const inSet = new Set(rows.map((r) => r.id))
  return editable.map((c) => ({ id: c.id, name: c.name, visibility: c.visibility, contains: inSet.has(c.id) }))
}

