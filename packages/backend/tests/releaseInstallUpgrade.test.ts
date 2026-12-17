/**
 * Wave X-B: installation and upgrade qualification on isolated synthetic Homes (temp directories only; no real Home).
 * Covers clean install, production configuration validation, backup before migration, upgrade from several prior schema
 * levels, an interrupted upgrade, restore/rollback, media preservation and credential continuity.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { join } from 'path'
import { mkdirSync, cpSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync, statSync } from 'fs'
import { createHash } from 'crypto'
import { tmpdir } from 'os'
import { sql } from 'drizzle-orm'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { backupBeforeMigration } from '../src/db/preUpgradeBackup'
import { buildServer } from '../src/server'

const root = join(tmpdir(), `helix-xb-${crypto.randomUUID()}`)
mkdirSync(root, { recursive: true })
afterAll(() => rmSync(root, { recursive: true, force: true }))
const REAL = join(__dirname, '../drizzle')
const TOTAL = (JSON.parse(readFileSync(join(REAL, 'meta/_journal.json'), 'utf8')).entries as unknown[]).length
const NOW = new Date().toISOString()
type Db = ReturnType<typeof createDb>

function migrationsUpTo(maxIdx: number, extra?: { tag: string; sql: string }): string {
  const dir = join(root, `drizzle-${maxIdx}-${extra ? 'x' : 'r'}-${crypto.randomUUID().slice(0, 6)}`)
  cpSync(REAL, dir, { recursive: true })
  const jp = join(dir, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(jp, 'utf8'))
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= maxIdx)
  if (extra) {
    const last = journal.entries[journal.entries.length - 1]
    journal.entries.push({ idx: last.idx + 1, version: last.version, when: last.when + 86_400_000, tag: extra.tag, breakpoints: true })
    writeFileSync(join(dir, `${extra.tag}.sql`), extra.sql)
  }
  writeFileSync(jp, JSON.stringify(journal))
  return dir
}
const tableExists = (db: Db, t: string) => !!db.get<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='${t}'`))?.n
const count = (db: Db, t: string) => db.get<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${t}`))!.n
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
function put(db: Db, table: string, row: Record<string, string | number | null>) {
  if (!tableExists(db, table)) return
  const cols = db.all<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(sql.raw(`PRAGMA table_info(${table})`))
  const v: Record<string, string | number | null> = {}
  for (const c of cols) {
    if (c.name in row) v[c.name] = row[c.name]
    else if (c.notnull && c.dflt_value === null && !c.pk) v[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : 'x'
  }
  const k = Object.keys(v)
  db.run(sql.raw(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map((x) => (v[x] === null ? 'NULL' : typeof v[x] === 'number' ? String(v[x]) : `'${String(v[x]).replace(/'/g, "''")}'`)).join(',')})`))
}
const MEDIA_BYTES = Buffer.from('synthetic media bytes for preservation check')
function populate(db: Db, mediaPath: string) {
  put(db, 'nodes', { id: 'n1', name: 'Home', kind: 'local', status: 'online', created_at: NOW, updated_at: NOW })
  put(db, 'nodes', { id: 'peer', name: 'Aunt', kind: 'remote', status: 'online', federation_token_hash: 'H-peer', created_at: NOW, updated_at: NOW })
  put(db, 'users', { id: 'u-admin', display_name: 'Ann', role: 'admin', username: 'ann', password_hash: 'PH-ann', disabled: 0, created_at: NOW, updated_at: NOW })
  put(db, 'users', { id: 'u-view', display_name: 'Bob', role: 'user', username: 'bob', password_hash: 'PH-bob', disabled: 0, created_at: NOW, updated_at: NOW })
  put(db, 'libraries', { id: 'l1', node_id: 'n1', name: 'Films', kind: 'movies', root_path: '/m', scan_status: 'idle', created_at: NOW, updated_at: NOW })
  put(db, 'library_permissions', { id: 'p1', library_id: 'l1', user_id: 'u-view', can_view: 1, can_play: 1, created_at: NOW, updated_at: NOW })
  put(db, 'media_items', { id: 'i1', library_id: 'l1', kind: 'movie', title: 'Solaris', year: 1972, metadata_status: 'matched', created_at: NOW, updated_at: NOW })
  put(db, 'media_versions', { id: 'v1', media_item_id: 'i1', duration_seconds: 9000, resolution_height: 1080, created_at: NOW, updated_at: NOW })
  put(db, 'media_files', { id: 'f1', node_id: 'n1', library_id: 'l1', media_item_id: 'i1', media_version_id: 'v1', path: mediaPath, filename: 'm.mp4', extension: '.mp4', size_bytes: MEDIA_BYTES.length, discovered_at: NOW, updated_at: NOW })
  put(db, 'watch_states', { id: 'w1', user_id: 'u-view', media_item_id: 'i1', position_seconds: 1200, duration_seconds: 9000, completed: 0, updated_at: NOW })
  put(db, 'device_sessions', { id: 'd1', user_id: 'u-view', device_name: 'Pixel', platform: 'android_phone', access_hash: 'AH', refresh_hash: 'RH', created_at: Date.now(), last_seen_at: Date.now(), access_expires_at: Date.now() + 9e5, refresh_expires_at: Date.now() + 864e5, absolute_expires_at: Date.now() + 864e5 })
}
const PRESERVED = ['nodes', 'users', 'libraries', 'library_permissions', 'media_items', 'media_files', 'watch_states', 'device_sessions']
const snap = (db: Db) => Object.fromEntries(PRESERVED.filter((t) => tableExists(db, t)).map((t) => [t, count(db, t)]))
const integrity = (db: Db) => db.get<{ integrity_check: string }>(sql`PRAGMA integrity_check`)?.integrity_check
const backups = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.db')) : [])

describe('clean installation', () => {
  it('a missing or empty database is migrated to the current schema with nothing to back up, and the server boots', async () => {
    const dir = join(root, 'clean'); mkdirSync(dir)
    const dbPath = join(dir, 'helix.db')
    expect(backupBeforeMigration(dbPath, REAL, join(dir, 'pre'))).toMatchObject({ path: null, reason: 'fresh_database' })
    const db = createDb(dbPath)
    expect(backupBeforeMigration(dbPath, REAL, join(dir, 'pre'))).toMatchObject({ path: null, reason: 'fresh_database' }) // WAL file only, no tables yet
    runMigrations(db, REAL)
    expect(integrity(db)).toBe('ok')
    expect(db.all(sql`PRAGMA foreign_key_check`)).toEqual([])
    expect(tableExists(db, 'users')).toBe(true)
    expect(backupBeforeMigration(dbPath, REAL, join(dir, 'pre'))).toMatchObject({ pending: 0, reason: 'up_to_date', path: null })
    expect(backups(join(dir, 'pre'))).toEqual([])
    const app = buildServer(db, 'n1', 'http://localhost:3001', join(dir, 'data'))
    await app.ready()
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/status' })).statusCode).toBe(200)
    await app.close()
  })
})

describe('production configuration validation', () => {
  const run = async (env: Record<string, string | undefined>) => {
    const saved = { ...process.env }
    for (const k of ['MEDIA_TOKEN_SECRET', 'TRUSTED_HOME_PLAYBACK_REFRESH_SECRET', 'TRUSTED_HOME_VIEWER_IDENTITY_SECRET']) delete process.env[k]
    Object.assign(process.env, env)
    try {
      const m = await import('../src/config')
      return { refresh: () => m.resolvePlaybackRefreshSecret(), viewer: () => m.resolveViewerIdentitySecret() }
    } finally { /* env restored by caller after use */ void saved }
  }
  it('refuses to start in production without any signing secret, and accepts an explicit one', async () => {
    const saved = { ...process.env }
    try {
      const a = await run({ NODE_ENV: 'production' })
      expect(a.refresh).toThrow(/must be set in production/)
      expect(a.viewer).toThrow(/must be set in production/)
      const b = await run({ NODE_ENV: 'production', TRUSTED_HOME_PLAYBACK_REFRESH_SECRET: 'x'.repeat(32), TRUSTED_HOME_VIEWER_IDENTITY_SECRET: 'y'.repeat(32) })
      expect(() => b.refresh()).not.toThrow()
      expect(() => b.viewer()).not.toThrow()
    } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved) }
  })
})

describe.each([{ label: 'schema 0026', idx: 26 }, { label: 'schema 0031', idx: 31 }, { label: 'schema 0033', idx: 33 }, { label: 'schema 0036', idx: 36 }, { label: 'schema 0037 (Wave IX)', idx: 37 }])('upgrade from $label with backup, interruption and rollback', ({ idx }) => {
  const home = join(root, `home-${idx}`); const dbPath = join(home, 'helix.db'); const pre = join(home, 'pre-upgrade-backups'); const media = join(home, 'media.mp4')
  it('backs up first, upgrades, keeps rows, credentials, permissions and the media file byte-identical', () => {
    mkdirSync(home, { recursive: true }); writeFileSync(media, MEDIA_BYTES)
    const mediaSha = sha(media)
    const db = createDb(dbPath)
    runMigrations(db, migrationsUpTo(idx)); populate(db, media)
    const before = snap(db)
    const r = backupBeforeMigration(dbPath, REAL, pre)
    expect(r.reason).toBe('backed_up'); expect(r.pending).toBe(TOTAL - (idx + 1))
    expect(statSync(r.path!).mode & 0o077).toBe(0) // owner-only
    runMigrations(db, REAL)
    const after = snap(db)
    for (const t of Object.keys(before)) expect(after[t], t).toBe(before[t])
    expect(db.get<{ h: string }>(sql`SELECT password_hash AS h FROM users WHERE id='u-view'`)?.h).toBe('PH-bob')
    expect(db.get<{ h: string }>(sql`SELECT federation_token_hash AS h FROM nodes WHERE id='peer'`)?.h).toBe('H-peer')
    if (idx >= 29) expect(db.get<{ h: string }>(sql`SELECT refresh_hash AS h FROM device_sessions WHERE id='d1'`)?.h).toBe('RH')
    expect(db.get<{ p: number; d: number }>(sql`SELECT can_play AS p, can_download AS d FROM library_permissions WHERE id='p1'`)).toEqual({ p: 1, d: 0 })
    expect(integrity(db)).toBe('ok')
    expect(sha(media)).toBe(mediaSha)
    expect(backupBeforeMigration(dbPath, REAL, pre)).toMatchObject({ reason: 'up_to_date', path: null })
    expect(backups(pre)).toHaveLength(1) // exactly one backup; none pruned, none duplicated
  })

  it('an interrupted (failing) migration leaves the database exactly as it was, and the pre-upgrade backup restores it', async () => {
    const dir = join(root, `interrupt-${idx}`); mkdirSync(dir)
    const p = join(dir, 'helix.db'); const m = join(dir, 'm.mp4'); writeFileSync(m, MEDIA_BYTES)
    const db = createDb(p)
    runMigrations(db, migrationsUpTo(idx)); populate(db, m)
    const before = snap(db)
    const broken = migrationsUpTo(TOTAL - 1, { tag: '0099_broken', sql: 'CREATE TABLE half_done (id text);--> statement-breakpoint\nINSERT INTO no_such_table VALUES (1);' })
    const b = backupBeforeMigration(p, broken, join(dir, 'pre'))
    expect(b.reason).toBe('backed_up')
    expect(() => runMigrations(db, broken)).toThrow()
    // atomic: nothing from the failed run (nor the earlier pending migrations of the same run) is visible
    expect(tableExists(db, 'half_done')).toBe(false)
    expect(snap(db)).toEqual(before)
    expect(integrity(db)).toBe('ok')
    // rollback = open the verified backup instead of the live file
    const restored = createDb(b.path!)
    expect(snap(restored)).toEqual(before)
    runMigrations(restored, REAL)
    const app = buildServer(restored, 'n1', 'http://localhost:3001', join(dir, 'data'))
    await app.ready()
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/status' })).statusCode).toBe(200)
    await app.close()
    expect(sha(m)).toBe(createHash('sha256').update(MEDIA_BYTES).digest('hex'))
  })

  it('a crash between the backup and the migration is recoverable: the next start backs up again without overwriting', () => {
    const dir = join(root, `crash-${idx}`); mkdirSync(dir)
    const p = join(dir, 'helix.db'); const db = createDb(p)
    runMigrations(db, migrationsUpTo(idx)); populate(db, join(dir, 'm.mp4'))
    const first = backupBeforeMigration(p, REAL, join(dir, 'pre'), new Date('2026-12-14T10:00:00Z'))
    const second = backupBeforeMigration(p, REAL, join(dir, 'pre'), new Date('2026-12-14T10:05:00Z'))
    expect(first.path).not.toBe(second.path)
    expect(backups(join(dir, 'pre'))).toHaveLength(2)
    expect(() => backupBeforeMigration(p, REAL, join(dir, 'pre'), new Date('2026-12-14T10:05:00Z'))).toThrow(/refusing to overwrite/)
  })
})
