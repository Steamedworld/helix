import { sql } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import type { TestDb } from './fixtures'

export interface SeedItem {
  id?: string
  library: string
  title: string
  year?: number
  overview?: string
  kind?: 'movie' | 'show'
  original?: string
  genres?: string[]
  directors?: string[]
  cast?: string[]
}

/** Insert catalog rows directly (no files); returns ids in input order. */
export function seedItems(db: TestDb, items: SeedItem[]): string[] {
  const now = new Date().toISOString()
  return items.map((it) => {
    const id = it.id ?? randomUUID()
    db.run(sql`INSERT INTO media_items (id, library_id, kind, title, original_title, year, overview, created_at, updated_at, metadata_status)
      VALUES (${id}, ${it.library}, ${it.kind ?? 'movie'}, ${it.title}, ${it.original ?? null}, ${it.year ?? null}, ${it.overview ?? null}, ${now}, ${now}, 'matched')`)
    for (const g of it.genres ?? []) db.run(sql`INSERT INTO media_genres (media_item_id, genre) VALUES (${id}, ${g})`)
    ;(it.directors ?? []).forEach((n, i) => db.run(sql`INSERT INTO media_people (id, media_item_id, name, role, sort_order) VALUES (${randomUUID()}, ${id}, ${n}, 'director', ${i})`))
    ;(it.cast ?? []).forEach((n, i) => db.run(sql`INSERT INTO media_people (id, media_item_id, name, role, sort_order) VALUES (${randomUUID()}, ${id}, ${n}, 'cast', ${i})`))
    return id
  })
}
