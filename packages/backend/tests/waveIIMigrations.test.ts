/**
 * Wave II migrations preserve existing data: a database populated at the pre-Wave-II
 * schema (migrations ≤ 0019) is upgraded through 0020/0021 and every row survives;
 * the derived search index is then built from the existing catalog.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { join } from 'path'
import { mkdirSync, cpSync, readFileSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { sql } from 'drizzle-orm'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { ensureSearchIndex, resetSearchIndexState } from '../src/services/library/searchIndex'
import { searchLibrary } from '../src/services/library/search'

const root = join(tmpdir(), `helix-migrate-${crypto.randomUUID()}`)
afterAll(() => rmSync(root, { recursive: true, force: true }))

function migrationsUpTo(maxIdx: number): string {
  const dir = join(root, `drizzle-${maxIdx}`)
  cpSync(join(__dirname, '../drizzle'), dir, { recursive: true })
  const journalPath = join(dir, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= maxIdx)
  writeFileSync(journalPath, JSON.stringify(journal))
  return dir
}

describe('Wave II migrations', () => {
  it('upgrade a populated pre-Wave-II database without losing rows', () => {
    mkdirSync(root, { recursive: true })
    const db = createDb(join(root, 'helix.db'))
    runMigrations(db, migrationsUpTo(19))
    const now = new Date().toISOString()
    db.run(sql`INSERT INTO nodes (id, name, kind, base_url, status, created_at, updated_at) VALUES ('n1', 'Home', 'local', NULL, 'online', ${now}, ${now})`)
    db.run(sql`INSERT INTO users (id, display_name, role, username, password_hash, disabled, created_at, updated_at) VALUES ('u1', 'Ann', 'admin', 'ann', 'x', 0, ${now}, ${now})`)
    db.run(sql`INSERT INTO libraries (id, node_id, name, kind, root_path, scan_status, created_at, updated_at) VALUES ('l1', 'n1', 'Films', 'movies', '/m', 'idle', ${now}, ${now})`)
    db.run(sql`INSERT INTO media_items (id, library_id, kind, title, year, overview, metadata_status, created_at, updated_at) VALUES ('i1', 'l1', 'movie', 'Solaris', 1972, 'A planet that thinks.', 'matched', ${now}, ${now})`)
    db.run(sql`INSERT INTO media_versions (id, media_item_id, created_at, updated_at) VALUES ('v1', 'i1', ${now}, ${now})`)
    db.run(sql`INSERT INTO media_files (id, node_id, library_id, media_item_id, media_version_id, path, filename, extension, size_bytes, discovered_at, updated_at) VALUES ('f1', 'n1', 'l1', 'i1', 'v1', '/m/Solaris (1972).mkv', 'Solaris (1972).mkv', '.mkv', 42, ${now}, ${now})`)
    db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at) VALUES ('w1', 'u1', 'i1', 1200, 9000, 0, ${now})`)

    runMigrations(db, join(__dirname, '../drizzle'))

    const one = <T,>(q: ReturnType<typeof sql>) => db.get<T>(q)
    expect(one<{ title: string; locked_fields: string | null }>(sql`SELECT title, locked_fields FROM media_items WHERE id = 'i1'`)).toEqual({ title: 'Solaris', locked_fields: null })
    expect(one<{ size_bytes: number; mtime_ms: number | null; probed_at: number | null }>(sql`SELECT size_bytes, mtime_ms, probed_at FROM media_files WHERE id = 'f1'`)).toEqual({ size_bytes: 42, mtime_ms: null, probed_at: null })
    expect(one<{ position_seconds: number }>(sql`SELECT position_seconds FROM watch_states WHERE id = 'w1'`)?.position_seconds).toBe(1200)
    for (const t of ['media_streams', 'user_preferences', 'media_genres', 'media_people', 'collections', 'collection_items']) {
      expect(one<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${t}`))?.n).toBe(0)
    }

    resetSearchIndexState()
    ensureSearchIndex(db)
    return searchLibrary(db, { query: 'planet thinks', limit: 10, offset: 0, viewableLibraryIds: null, userId: 'u1' }).then((r) => {
      expect(r.ids).toEqual(['i1'])
    })
  })
})
