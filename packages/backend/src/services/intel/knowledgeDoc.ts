import { createHash } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { inList } from './scope'

/**
 * Canonical knowledge document: the single, versioned text+facts representation of an item
 * that lexical scoring, embedding and (later) classification all read. Built only from
 * stored catalog metadata. Text is untrusted data: control characters are stripped and
 * every field is length-capped. doc_hash changes exactly when a visible field changes.
 */

export const DOC_VERSION = 1
const MAX_OVERVIEW = 1200
const MAX_TOTAL = 2000

export type Completeness = 'rich' | 'partial' | 'sparse'

export interface KnowledgeDoc {
  id: string
  kind: string
  title: string
  originalTitle: string
  year: number | null
  overview: string
  genres: string[]
  directors: string[]
  cast: string[]
  contentRating: string | null
  /** Plain text handed to an embedding model (model-specific prefixes are added by the provider profile). */
  text: string
  hash: string
  completeness: Completeness
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g

export function sanitizeText(s: string | null | undefined, max: number): string {
  if (!s) return ''
  return s.normalize('NFKC').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

interface Row {
  id: string
  kind: string
  title: string
  original_title: string | null
  year: number | null
  overview: string | null
  content_rating: string | null
  episode_title: string | null
  parent_title: string | null
  genres: string | null
  directors: string | null
  cast: string | null
}

const SEP = '\u001f'

export function loadDocs(db: DrizzleDB, ids: string[]): KnowledgeDoc[] {
  const out: KnowledgeDoc[] = []
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400)
    const rows = db.all<Row>(sql`
      SELECT mi.id, mi.kind, mi.title, mi.original_title, mi.year, mi.overview, mi.content_rating, mi.episode_title,
             show.title AS parent_title,
             (SELECT group_concat(genre, ${SEP}) FROM (SELECT genre FROM media_genres g WHERE g.media_item_id = mi.id ORDER BY genre)) AS genres,
             (SELECT group_concat(name, ${SEP}) FROM (SELECT name FROM media_people p WHERE p.media_item_id = mi.id AND p.role IN ('director','creator','writer') ORDER BY sort_order, name)) AS directors,
             (SELECT group_concat(name, ${SEP}) FROM (SELECT name FROM media_people p WHERE p.media_item_id = mi.id AND p.role = 'cast' ORDER BY sort_order, name LIMIT 8)) AS "cast"
      FROM media_items mi
      LEFT JOIN media_items season ON season.id = mi.parent_id AND mi.kind = 'episode'
      LEFT JOIN media_items show ON show.id = season.parent_id
      WHERE mi.id IN (${inList(chunk)})
      ORDER BY mi.id
    `)
    for (const r of rows) out.push(buildDoc(r))
  }
  return out
}

function split(s: string | null): string[] {
  return s ? s.split(SEP).map((x) => sanitizeText(x, 120)).filter(Boolean) : []
}

export function buildDoc(r: Row): KnowledgeDoc {
  const title = r.kind === 'episode'
    ? sanitizeText([r.episode_title, r.title, r.parent_title].filter(Boolean).join(' '), 300)
    : sanitizeText(r.title, 300)
  const originalTitle = sanitizeText(r.original_title, 300)
  const overview = sanitizeText(r.overview, MAX_OVERVIEW)
  const genres = split(r.genres)
  const directors = split(r.directors)
  const cast = split(r.cast)
  const parts = [
    `${title}${r.year ? ` (${r.year})` : ''}.`,
    r.kind === 'show' ? 'TV series.' : r.kind === 'movie' ? 'Film.' : '',
    originalTitle && originalTitle !== title ? `Original title: ${originalTitle}.` : '',
    genres.length ? `Genres: ${genres.join(', ')}.` : '',
    directors.length ? `By ${directors.join(', ')}.` : '',
    cast.length ? `Starring ${cast.join(', ')}.` : '',
    overview,
  ].filter(Boolean)
  const text = parts.join(' ').slice(0, MAX_TOTAL)
  const hash = createHash('sha256')
    .update(JSON.stringify([DOC_VERSION, r.kind, title, originalTitle, r.year, overview, genres, directors, cast, r.content_rating ?? null]))
    .digest('hex')
  const completeness: Completeness = overview.length >= 120 && genres.length > 0 ? 'rich' : overview.length > 0 || genres.length > 0 ? 'partial' : 'sparse'
  return { id: r.id, kind: r.kind, title, originalTitle, year: r.year, overview, genres, directors, cast, contentRating: r.content_rating, text, hash, completeness }
}
