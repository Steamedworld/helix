/**
 * Backup before migration (Wave X-B). A Home that is about to apply schema migrations first writes a consistent,
 * integrity-checked copy of its own database next to its data. The copy is never pruned or overwritten by Helix, and
 * if it cannot be written and verified the upgrade does not proceed. Nothing here leaves the Home's data directory.
 */
import { readFileSync, existsSync, mkdirSync, chmodSync, statSync } from 'fs'
import { join } from 'path'
import Database from 'better-sqlite3'

export interface PreUpgradeBackupResult {
  /** Number of journal migrations not yet applied. */
  pending: number
  /** Absolute path of the backup, or null when there was nothing to protect or nothing pending. */
  path: string | null
  reason: 'up_to_date' | 'fresh_database' | 'backed_up'
}

/** Pending count uses the same rule as drizzle's migrator: journal entries newer than the last applied one. */
export function pendingMigrationCount(sqlite: Database.Database, migrationsFolder: string): number {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ when: number }> }
  const hasTable = sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'`).get()
  if (!hasTable) return journal.entries.length
  const last = (sqlite.prepare('SELECT max(created_at) AS m FROM __drizzle_migrations').get() as { m: number | null }).m ?? 0
  return journal.entries.filter((e) => e.when > last).length
}

function userTableCount(sqlite: Database.Database): number {
  return (sqlite.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'`).get() as { n: number }).n
}

export function backupBeforeMigration(dbPath: string, migrationsFolder: string, backupDir: string, now: Date = new Date()): PreUpgradeBackupResult {
  if (!existsSync(dbPath) || statSync(dbPath).size === 0) return { pending: 0, path: null, reason: 'fresh_database' }
  const sqlite = new Database(dbPath)
  try {
    const pending = pendingMigrationCount(sqlite, migrationsFolder)
    if (userTableCount(sqlite) === 0) return { pending, path: null, reason: 'fresh_database' }
    if (pending === 0) return { pending, path: null, reason: 'up_to_date' }
    mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    const stamp = now.toISOString().replace(/[:.]/g, '-')
    const target = join(backupDir, `helix-pre-upgrade-${stamp}-pending${pending}.db`)
    if (existsSync(target)) throw new Error('pre-upgrade backup target already exists; refusing to overwrite')
    sqlite.prepare('VACUUM INTO ?').run(target)
    chmodSync(target, 0o600)
    const copy = new Database(target, { readonly: true })
    try {
      const ok = (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check
      if (ok !== 'ok') throw new Error('pre-upgrade backup failed its integrity check; not migrating')
    } finally { copy.close() }
    return { pending, path: target, reason: 'backed_up' }
  } finally { sqlite.close() }
}
