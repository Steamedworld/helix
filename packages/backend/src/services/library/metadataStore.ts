import { eq, sql } from 'drizzle-orm'
import { mediaItems, mediaGenres, mediaPeople } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import { reindexMediaItem } from './searchIndex'

/**
 * Metadata write path shared by providers and manual edits.
 *
 * Field locks: a field an operator edited by hand is recorded in
 * media_items.locked_fields and is never overwritten by provider enrichment,
 * re-matching or rescans until it is explicitly unlocked.
 */

export const LOCKABLE_FIELDS = [
  'title', 'sort_title', 'original_title', 'year', 'overview', 'release_date',
  'content_rating', 'runtime_seconds', 'genres', 'people',
] as const
export type LockableField = typeof LOCKABLE_FIELDS[number]

const COLUMN_FIELDS = ['title', 'sort_title', 'original_title', 'year', 'overview', 'release_date', 'content_rating', 'runtime_seconds'] as const
type ColumnField = typeof COLUMN_FIELDS[number]

export type MetadataColumns = Partial<{
  title: string
  sort_title: string | null
  original_title: string | null
  year: number | null
  overview: string | null
  release_date: string | null
  content_rating: string | null
  runtime_seconds: number | null
}>

export type PersonRole = 'cast' | 'director' | 'writer' | 'creator'
export interface PersonCredit { name: string; role: PersonRole; character?: string | null }

export function parseLockedFields(raw: string | null | undefined): LockableField[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((f): f is LockableField => (LOCKABLE_FIELDS as readonly string[]).includes(f)) : []
  } catch {
    return []
  }
}

export async function getLockedFields(db: DrizzleDB, itemId: string): Promise<LockableField[]> {
  const [row] = await db.select({ locked_fields: mediaItems.locked_fields }).from(mediaItems).where(eq(mediaItems.id, itemId))
  return parseLockedFields(row?.locked_fields)
}

export function sortTitleFor(title: string): string {
  return title.toLowerCase().replace(/^(the|a|an)\s+/i, '')
}

function normaliseGenres(genres: string[]): string[] {
  const seen = new Map<string, string>()
  for (const g of genres) {
    const clean = g.replace(/\s+/g, ' ').trim().slice(0, 64)
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean)
  }
  return [...seen.values()].slice(0, 20)
}

function normalisePeople(people: PersonCredit[]): PersonCredit[] {
  const out: PersonCredit[] = []
  const seen = new Set<string>()
  for (const p of people) {
    const name = p.name?.replace(/\s+/g, ' ').trim().slice(0, 128)
    if (!name) continue
    const key = `${p.role}|${name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, role: p.role, character: p.character?.trim().slice(0, 128) || null })
  }
  return out.slice(0, 60)
}

async function replaceGenres(db: DrizzleDB, itemId: string, genres: string[]) {
  await db.delete(mediaGenres).where(eq(mediaGenres.media_item_id, itemId))
  const clean = normaliseGenres(genres)
  if (clean.length) await db.insert(mediaGenres).values(clean.map((genre) => ({ media_item_id: itemId, genre })))
}

async function replacePeople(db: DrizzleDB, itemId: string, people: PersonCredit[]) {
  await db.delete(mediaPeople).where(eq(mediaPeople.media_item_id, itemId))
  const clean = normalisePeople(people)
  if (clean.length) {
    await db.insert(mediaPeople).values(clean.map((p, i) => ({
      id: crypto.randomUUID(), media_item_id: itemId, name: p.name, role: p.role, character: p.character ?? null, sort_order: i,
    })))
  }
}

/**
 * Apply provider-supplied metadata, skipping every locked field. `status` fields
 * (metadata_status, source, external ids) always apply — they describe the match,
 * not the operator's curated values.
 */
export async function applyProviderMetadata(
  db: DrizzleDB,
  itemId: string,
  columns: MetadataColumns,
  bookkeeping: Record<string, unknown>,
  extras: { genres?: string[]; people?: PersonCredit[] } = {},
): Promise<LockableField[]> {
  const locked = new Set(await getLockedFields(db, itemId))
  const set: Record<string, unknown> = { ...bookkeeping }
  for (const f of COLUMN_FIELDS) {
    if (f in columns && !locked.has(f)) set[f] = columns[f as ColumnField]
  }
  if ('title' in set && !locked.has('sort_title') && typeof set.title === 'string') set.sort_title = sortTitleFor(set.title)
  if (Object.keys(set).length > 0) await db.update(mediaItems).set(set).where(eq(mediaItems.id, itemId))
  if (extras.genres && !locked.has('genres')) await replaceGenres(db, itemId, extras.genres)
  if (extras.people && !locked.has('people')) await replacePeople(db, itemId, extras.people)
  reindexMediaItem(db, itemId)
  return [...locked]
}

export class MetadataEditError extends Error {
  constructor(public code: 'invalid_field' | 'invalid_value' | 'not_found', message: string) { super(message) }
}

export interface MetadataEdit extends MetadataColumns {
  genres?: string[]
  people?: PersonCredit[]
  /** Fields to unlock so providers may update them again. */
  unlock?: LockableField[]
}

function validateEdit(edit: Record<string, unknown>): MetadataEdit {
  const allowed = new Set<string>([...COLUMN_FIELDS, 'genres', 'people', 'unlock'])
  for (const k of Object.keys(edit)) if (!allowed.has(k)) throw new MetadataEditError('invalid_field', `Unknown field: ${k}`)
  const str = (k: string, max: number, nullable = true) => {
    const v = edit[k]
    if (v === undefined) return
    if (v === null && nullable) return
    if (typeof v !== 'string' || v.length > max || (!nullable && v.trim() === '')) throw new MetadataEditError('invalid_value', `Invalid ${k}`)
  }
  str('title', 500, false); str('sort_title', 500); str('original_title', 500); str('overview', 10000); str('content_rating', 32)
  if (edit.release_date !== undefined && edit.release_date !== null && (typeof edit.release_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(edit.release_date))) {
    throw new MetadataEditError('invalid_value', 'release_date must be YYYY-MM-DD')
  }
  if (edit.year !== undefined && edit.year !== null && (!Number.isInteger(edit.year) || (edit.year as number) < 1870 || (edit.year as number) > 2200)) {
    throw new MetadataEditError('invalid_value', 'Invalid year')
  }
  if (edit.runtime_seconds !== undefined && edit.runtime_seconds !== null && (!Number.isInteger(edit.runtime_seconds) || (edit.runtime_seconds as number) < 0 || (edit.runtime_seconds as number) > 86400 * 7)) {
    throw new MetadataEditError('invalid_value', 'Invalid runtime_seconds')
  }
  if (edit.genres !== undefined && (!Array.isArray(edit.genres) || edit.genres.some((g) => typeof g !== 'string'))) {
    throw new MetadataEditError('invalid_value', 'genres must be an array of strings')
  }
  if (edit.people !== undefined) {
    const roles = new Set(['cast', 'director', 'writer', 'creator'])
    if (!Array.isArray(edit.people) || edit.people.some((p) => !p || typeof p !== 'object' || typeof (p as PersonCredit).name !== 'string' || !roles.has((p as PersonCredit).role))) {
      throw new MetadataEditError('invalid_value', 'people must be [{ name, role, character? }]')
    }
  }
  if (edit.unlock !== undefined && (!Array.isArray(edit.unlock) || edit.unlock.some((f) => !(LOCKABLE_FIELDS as readonly string[]).includes(f as string)))) {
    throw new MetadataEditError('invalid_value', 'unlock lists unknown fields')
  }
  return edit as MetadataEdit
}

/** Manual (admin) edit. Every edited field becomes locked. */
export async function editMetadata(db: DrizzleDB, itemId: string, raw: Record<string, unknown>): Promise<LockableField[]> {
  const edit = validateEdit(raw)
  const [item] = await db.select({ id: mediaItems.id, locked_fields: mediaItems.locked_fields }).from(mediaItems).where(eq(mediaItems.id, itemId))
  if (!item) throw new MetadataEditError('not_found', 'Media item not found')
  const locked = new Set(parseLockedFields(item.locked_fields))
  const set: Record<string, unknown> = {}
  for (const f of COLUMN_FIELDS) {
    if (edit[f] !== undefined) {
      set[f] = typeof edit[f] === 'string' ? (edit[f] as string).trim() : edit[f]
      locked.add(f)
    }
  }
  if (typeof set.title === 'string' && edit.sort_title === undefined && !locked.has('sort_title')) set.sort_title = sortTitleFor(set.title)
  if (edit.genres) { await replaceGenres(db, itemId, edit.genres); locked.add('genres') }
  if (edit.people) { await replacePeople(db, itemId, edit.people); locked.add('people') }
  for (const f of edit.unlock ?? []) locked.delete(f)
  set.locked_fields = locked.size ? JSON.stringify([...locked].sort()) : null
  set.updated_at = new Date().toISOString()
  await db.update(mediaItems).set(set).where(eq(mediaItems.id, itemId))
  reindexMediaItem(db, itemId)
  return [...locked].sort()
}

export async function getGenres(db: DrizzleDB, itemId: string): Promise<string[]> {
  const rows = await db.select({ genre: mediaGenres.genre }).from(mediaGenres).where(eq(mediaGenres.media_item_id, itemId))
  return rows.map((r) => r.genre).sort((a, b) => a.localeCompare(b))
}

export async function getPeople(db: DrizzleDB, itemId: string): Promise<PersonCredit[]> {
  const rows = await db.select().from(mediaPeople).where(eq(mediaPeople.media_item_id, itemId)).orderBy(sql`${mediaPeople.sort_order} ASC`)
  return rows.map((r) => ({ name: r.name, role: r.role as PersonRole, character: r.character }))
}
