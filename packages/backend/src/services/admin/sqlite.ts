import { statSync } from 'fs'
import { sql } from 'drizzle-orm'
import type Database from 'better-sqlite3'
import type { DrizzleDB } from '../../db/client'

/** The better-sqlite3 handle behind the existing database architecture (the same connection every service uses). */
export function rawClient(db: DrizzleDB): Database.Database {
  return (db as unknown as { session: { client: Database.Database } }).session.client
}

export function dbFile(db: DrizzleDB): string | null {
  try {
    const r = db.all<{ name: string; file: string }>(sql`PRAGMA database_list`).find((x) => x.name === 'main')
    return r && r.file ? r.file : null
  } catch { return null }
}

const sizeOf = (p: string): number | null => { try { return statSync(p).size } catch { return null } }

export interface DbSizes { file: string | null; dbBytes: number | null; walBytes: number | null; shmBytes: number | null; pageCount: number | null; freePages: number | null; pageSize: number | null }

export function dbSizes(db: DrizzleDB): DbSizes {
  const file = dbFile(db)
  const num = (q: ReturnType<typeof sql>, k: string): number | null => { try { const v = (db.all<Record<string, number>>(q)[0] ?? {})[k]; return typeof v === 'number' ? v : null } catch { return null } }
  return {
    file,
    dbBytes: file ? sizeOf(file) : null, walBytes: file ? (sizeOf(`${file}-wal`) ?? 0) : null, shmBytes: file ? (sizeOf(`${file}-shm`) ?? 0) : null,
    pageCount: num(sql`PRAGMA page_count`, 'page_count'), freePages: num(sql`PRAGMA freelist_count`, 'freelist_count'), pageSize: num(sql`PRAGMA page_size`, 'page_size'),
  }
}
