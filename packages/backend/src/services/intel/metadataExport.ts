/**
 * Metadata-only library export for future real-library evaluation, run AT THE SOURCE HOME against its own database.
 *
 * Built from an explicit ALLOWLIST: every column read and every key written is named below, and nothing else can enter
 * the output. In particular the export never contains credentials or auth records, household identities (users,
 * profiles, devices), viewing history, filesystem paths or artwork paths, federation credentials, remote (Trusted Home)
 * catalogue records, subtitles or media contents, or anything from music/photo/"other" libraries (where private
 * recordings live). Item ids are replaced by salted hashes so the export cannot be joined back to the database.
 *
 * As a second line of defence every string value is screened: a value that looks like a filesystem path, a URL, an
 * e-mail address or a long secret-like token is dropped and counted rather than exported.
 */
import { createHash, randomBytes } from 'crypto'
import { sanitizeText } from './knowledgeDoc'

/** The minimal read interface (satisfied by better-sqlite3's Database). */
export interface ReadOnlyDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown }
}

export const EXPORT_SCHEMA = 'helix-metadata-export/1'

/** Library kinds that may be exported. Music, photos and "other" are excluded (private recordings). */
export const ALLOWED_LIBRARY_KINDS = ['movies', 'tv'] as const
/** Item kinds that may be exported. */
export const ALLOWED_ITEM_KINDS = ['movie', 'show'] as const
/** Columns read from media_items. Nothing else is selected. */
export const ITEM_COLUMNS = ['id', 'kind', 'title', 'original_title', 'year', 'overview', 'runtime_seconds'] as const
/** Credit roles exported, with name only (no character names, no ids). */
export const PEOPLE_ROLES = ['director', 'creator', 'writer', 'cast'] as const
const MAX_PEOPLE = 12

/** Every key that may appear on an exported item. */
/** The owner's allowlist: titles, original titles, years, genres, overviews, runtime, creator/performer names. (Keywords are
 * allowed too, but the schema has no keyword table yet, so there is nothing to export.) Content ratings are NOT on it. */
export const ITEM_KEYS = ['ref', 'kind', 'title', 'originalTitle', 'year', 'overview', 'runtimeMinutes', 'genres', 'people'] as const
export const PERSON_KEYS = ['name', 'role'] as const

export interface ExportedPerson { name: string; role: (typeof PEOPLE_ROLES)[number] }
export interface ExportedItem {
  ref: string
  kind: (typeof ALLOWED_ITEM_KINDS)[number]
  title: string
  originalTitle?: string
  year?: number
  overview?: string
  runtimeMinutes?: number
  genres: string[]
  people: ExportedPerson[]
}
export interface MetadataExport {
  schema: typeof EXPORT_SCHEMA
  note: string
  allowlist: { itemKeys: readonly string[]; personKeys: readonly string[]; libraryKinds: readonly string[]; itemKinds: readonly string[] }
  counts: { libraries: number; items: number; droppedValues: number }
  items: ExportedItem[]
}

const PATH_RE = /(?:^|[\s"'(=])(?:~?\/(?:[^\s/]+\/)+[^\s/]*|[A-Za-z]:\\[^\s]+|\\\\[^\s\\]+\\[^\s]+)/
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/i
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i
const TOKEN_RE = /\b(?=[A-Za-z0-9_\-+/=]{32,}\b)(?=\S*\d)(?=\S*[A-Za-z])[A-Za-z0-9_\-+/=]{32,}\b/

/** True when a string value must not leave the Home. */
export function looksPrivate(v: string): boolean {
  return PATH_RE.test(v) || URL_RE.test(v) || EMAIL_RE.test(v) || TOKEN_RE.test(v)
}

// Control and bidi-override characters stripped exactly as for knowledge documents.
const clean = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? sanitizeText(v, max) || undefined : undefined)

/** Local libraries that COULD be exported, for the owner to choose from (ids, kinds and item counts; nothing else). */
export function listExportableLibraries(db: ReadOnlyDb): Array<{ id: string; name: string; kind: string; items: number }> {
  const kinds = ALLOWED_LIBRARY_KINDS.map(() => '?').join(', ')
  return db.prepare(`SELECT l.id AS id, l.name AS name, l.kind AS kind, (SELECT count(*) FROM media_items mi WHERE mi.library_id = l.id AND mi.kind IN ('movie','show')) AS items
    FROM libraries l JOIN nodes n ON n.id = l.node_id WHERE n.kind = 'local' AND l.kind IN (${kinds}) ORDER BY l.name, l.id`).all(...ALLOWED_LIBRARY_KINDS) as Array<{ id: string; name: string; kind: string; items: number }>
}

// ---- review: preview, per-item exclusion, approval ---------------------------------------------------------------

/**
 * A library-level opt-in does NOT make every item in it safe to export (a personal recording or a camera clip can sit in
 * a movies library). So the export is a two-step, owner-reviewed process:
 *   1. PREVIEW writes a local file listing every candidate item, with the reasons any item was flagged. Items that are not
 *      confidently catalogue titles (metadata not matched, filename-like title, withheld values, attention words such as
 *      "wedding" or "home video") are EXCLUDED BY DEFAULT.
 *   2. The owner edits a selection file: `-<item id>` (or a bare id) excludes an item, `+<item id>` includes a flagged one.
 *   3. EXPORT requires the digest of the exact reviewed set. If the catalogue or the selection changed since the preview,
 *      the digest differs and the export is refused.
 * The attention words are a convenience, not a safety net: the owner's review of the preview is the control.
 */
export interface Selection { exclude: ReadonlySet<string>; include: ReadonlySet<string> }
export const NO_SELECTION: Selection = { exclude: new Set(), include: new Set() }

const FILENAME_LIKE = /^(?:img|vid|dsc|mov|mvi|dscn|pxl|clip|video|recording|untitled)[ _-]?\d{2,}|\.(?:mp4|mkv|avi|mov|m4v|wmv|ts)$|^\d{6,}$|^[A-Za-z0-9]+(?:_[A-Za-z0-9]+){3,}$/i
const ATTENTION = /\b(?:home[ -]?(?:video|movie)s?|wedding|birthday|honeymoon|vacation|camcorder|webcam|screen[ -]?recording|voicemail|baby shower|graduation|my diary)\b/i

export interface Candidate {
  /** Source item id: what the owner writes in the selection file. Never exported. */
  id: string
  library: string
  status: string
  flags: string[]
  included: boolean
  item: ExportedItem
  /** Hash of the exported content: a change to the item after the preview changes the approval digest. */
  hash: string
}

/** Parse a selection file: `#` comments; `-id` or a bare `id` excludes; `+id` force-includes. */
export function parseSelection(text: string): Selection {
  const exclude = new Set<string>(), include = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    if (line.startsWith('+')) include.add(line.slice(1).trim())
    else exclude.add(line.replace(/^-/, '').trim())
  }
  for (const id of include) if (exclude.has(id)) throw new Error(`Selection lists an item both to include and to exclude (${id})`)
  return { exclude, include }
}

function collect(db: ReadOnlyDb, opts: { libraryIds: readonly string[]; salt: string; selection: Selection }): { candidates: Candidate[]; libraries: number; dropped: number } {
  if (!opts.libraryIds?.length) throw new Error('Choose the libraries to export explicitly (owner opt-in per library)')
  const ref = (id: string) => createHash('sha256').update(opts.salt).update(id).digest('hex').slice(0, 16)
  let dropped = 0
  const screen = (v: string | undefined): string | undefined => {
    if (v === undefined) return undefined
    if (looksPrivate(v)) { dropped++; return undefined }
    return v
  }

  const kindList = ALLOWED_LIBRARY_KINDS.map(() => '?').join(', ')
  // Local libraries only: a remote (Trusted Home) catalogue is never this Home's to export.
  const eligible = new Set((db.prepare(`SELECT l.id AS id FROM libraries l JOIN nodes n ON n.id = l.node_id WHERE n.kind = 'local' AND l.kind IN (${kindList})`)
    .all(...ALLOWED_LIBRARY_KINDS) as Array<{ id: string }>).map((r) => r.id))
  const refused = opts.libraryIds.filter((id) => !eligible.has(id))
  if (refused.length) throw new Error(`${refused.length} chosen librar${refused.length === 1 ? 'y is' : 'ies are'} not a local movies or TV library; refusing`)
  const libs = [...new Set(opts.libraryIds)].sort().map((id) => ({ id }))
  const itemKinds = ALLOWED_ITEM_KINDS.map(() => '?').join(', ')
  const itemsQ = db.prepare(`SELECT ${ITEM_COLUMNS.join(', ')}, metadata_status FROM media_items WHERE library_id = ? AND kind IN (${itemKinds}) ORDER BY id`)
  const libNameQ = db.prepare('SELECT name FROM libraries WHERE id = ?')
  const genresQ = db.prepare(`SELECT genre FROM media_genres WHERE media_item_id = ? ORDER BY genre`)
  const roles = PEOPLE_ROLES.map(() => '?').join(', ')
  const peopleQ = db.prepare(`SELECT name, role FROM media_people WHERE media_item_id = ? AND role IN (${roles}) ORDER BY sort_order, name LIMIT ${MAX_PEOPLE}`)

  const candidates: Candidate[] = []
  const seen = new Set<string>()
  for (const l of libs) {
    const library = String((libNameQ.get(l.id) as { name?: unknown } | undefined)?.name ?? '')
    for (const r of itemsQ.all(l.id, ...ALLOWED_ITEM_KINDS) as Array<Record<(typeof ITEM_COLUMNS)[number] | 'metadata_status', unknown>>) {
      const id = String(r.id)
      seen.add(id)
      const flags: string[] = []
      const rawTitle = clean(r.title, 300)
      const title = screen(rawTitle)
      const status = String(r.metadata_status ?? 'unknown')
      if (status !== 'matched') flags.push(`metadata_${status}`)
      if (!title) { dropped++; flags.push('title_withheld'); candidates.push({ id, library, status, flags, included: false, item: { ref: '', kind: r.kind as ExportedItem['kind'], title: '', genres: [], people: [] }, hash: '' }); continue }
      const it: ExportedItem = { ref: ref(id), kind: r.kind as ExportedItem['kind'], title, genres: [], people: [] }
      const before = dropped
      const original = screen(clean(r.original_title, 300))
      if (original) it.originalTitle = original
      if (typeof r.year === 'number' && Number.isInteger(r.year) && r.year >= 1870 && r.year <= 2100) it.year = r.year
      const overview = screen(clean(r.overview, 4000))
      if (overview) it.overview = overview
      if (typeof r.runtime_seconds === 'number' && r.runtime_seconds > 0 && r.runtime_seconds < 100 * 3600) it.runtimeMinutes = Math.round(r.runtime_seconds / 60)
      for (const g of genresQ.all(r.id) as Array<{ genre: unknown }>) { const v = screen(clean(g.genre, 60)); if (v) it.genres.push(v) }
      for (const p of peopleQ.all(r.id, ...PEOPLE_ROLES) as Array<{ name: unknown; role: unknown }>) {
        const name = screen(clean(p.name, 120))
        if (name && (PEOPLE_ROLES as readonly unknown[]).includes(p.role)) it.people.push({ name, role: p.role as ExportedPerson['role'] })
      }
      if (dropped > before) flags.push('value_withheld')
      if (FILENAME_LIKE.test(title)) flags.push('filename_like_title')
      if (ATTENTION.test(title) || (overview && ATTENTION.test(overview))) flags.push('attention_word')
      if (!it.year && !it.overview && it.genres.length === 0) flags.push('bare_record')
      const { ref: _ref, ...content } = it
      const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex')
      const defaultInclude = flags.length === 0
      const included = opts.selection.include.has(id) ? true : opts.selection.exclude.has(id) ? false : defaultInclude
      candidates.push({ id, library, status, flags, included, item: it, hash })
    }
  }
  for (const id of [...opts.selection.include, ...opts.selection.exclude]) {
    if (!seen.has(id)) throw new Error('The selection names an item that is not in the chosen libraries (check for a typo or a stale selection file)')
  }
  return { candidates, libraries: libs.length, dropped }
}

/** Digest of exactly what an export would contain; the owner approves this value after reviewing the preview. */
export function approvalDigest(c: readonly Candidate[]): string {
  return createHash('sha256').update(JSON.stringify(c.filter((x) => x.included).map((x) => [x.id, x.hash]))).digest('hex')
}

export interface Preview {
  digest: string
  counts: { libraries: number; candidates: number; included: number; flaggedExcludedByDefault: number; excludedByOwner: number; forceIncluded: number }
  /** Tab-separated review sheet for the OWNER to read locally. It contains titles; it must never be sent anywhere. */
  sheet: string
}

export function previewExport(db: ReadOnlyDb, opts: { libraryIds: readonly string[]; selection?: Selection }): Preview {
  const selection = opts.selection ?? NO_SELECTION
  const { candidates, libraries } = collect(db, { libraryIds: opts.libraryIds, salt: 'preview', selection })
  const cell = (v: unknown) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')
  const lines = ['decision\titem_id\tlibrary\tkind\tmetadata\tflags\ttitle\tyear\tgenres\toverview']
  for (const c of candidates) {
    const decision = c.included ? (selection.include.has(c.id) ? 'INCLUDE(forced)' : 'include') : selection.exclude.has(c.id) ? 'EXCLUDE(owner)' : 'EXCLUDE(flagged)'
    lines.push([decision, c.id, c.library, c.item.kind, c.status, c.flags.join(','), c.item.title, c.item.year ?? '', c.item.genres.join('|'), (c.item.overview ?? '').slice(0, 160)].map(cell).join('\t'))
  }
  return {
    digest: approvalDigest(candidates),
    counts: {
      libraries,
      candidates: candidates.length,
      included: candidates.filter((c) => c.included).length,
      flaggedExcludedByDefault: candidates.filter((c) => !c.included && c.flags.length > 0 && !selection.exclude.has(c.id)).length,
      excludedByOwner: candidates.filter((c) => selection.exclude.has(c.id)).length,
      forceIncluded: candidates.filter((c) => selection.include.has(c.id) && c.included).length,
    },
    sheet: lines.join('\n') + '\n',
  }
}

/**
 * Export the reviewed set. `libraryIds` is a required, explicit owner opt-in per library, and `approvedDigest` must be the
 * digest of the reviewed preview for this exact selection: items that were never previewed, or that changed since, are refused.
 */
export function exportLibraryMetadata(db: ReadOnlyDb, opts: { libraryIds: readonly string[]; approvedDigest: string; selection?: Selection; salt?: string }): MetadataExport {
  const selection = opts.selection ?? NO_SELECTION
  const salt = opts.salt ?? randomBytes(16).toString('hex')
  const { candidates, libraries, dropped } = collect(db, { libraryIds: opts.libraryIds, salt, selection })
  if (!opts.approvedDigest || approvalDigest(candidates) !== opts.approvedDigest) {
    throw new Error('The reviewed preview no longer matches the catalogue or the selection (or no approval was given); run the preview again and review it')
  }
  const items = candidates.filter((c) => c.included).map((c) => c.item)
  const out: MetadataExport = {
    schema: EXPORT_SCHEMA,
    note: 'LOCAL ONLY. Metadata allowlist export. Do not commit, upload or send to any AI provider.',
    allowlist: { itemKeys: ITEM_KEYS, personKeys: PERSON_KEYS, libraryKinds: ALLOWED_LIBRARY_KINDS, itemKinds: ALLOWED_ITEM_KINDS },
    counts: { libraries, items: items.length, droppedValues: dropped },
    items,
  }
  assertAllowlisted(out)
  return out
}

/** Structural check of a finished export: only allowlisted keys, only allowed kinds, no private-looking strings. */
export function assertAllowlisted(e: MetadataExport): void {
  const fail = (why: string) => { throw new Error(`Metadata export rejected: ${why}`) }
  for (const k of Object.keys(e)) if (!['schema', 'note', 'allowlist', 'counts', 'items'].includes(k)) fail(`unexpected top-level key ${k}`)
  for (const it of e.items) {
    for (const k of Object.keys(it)) if (!(ITEM_KEYS as readonly string[]).includes(k)) fail(`unexpected item key ${k}`)
    if (!(ALLOWED_ITEM_KINDS as readonly string[]).includes(it.kind)) fail('unexpected item kind')
    for (const p of it.people) for (const k of Object.keys(p)) if (!(PERSON_KEYS as readonly string[]).includes(k)) fail(`unexpected person key ${k}`)
    const strings = [it.title, it.originalTitle, it.overview, ...it.genres, ...it.people.map((p) => p.name)].filter((s): s is string => typeof s === 'string')
    if (strings.some(looksPrivate)) fail('a value looks like a path, URL, address or secret')
  }
}
