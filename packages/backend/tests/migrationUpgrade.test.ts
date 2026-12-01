/**
 * Wave VI Phase 4: upgrade qualification from representative Wave III / IV / V databases to the current schema,
 * plus backup (VACUUM INTO) and restore. The baselines are built by applying exactly the migrations each wave shipped
 * (files 0000-0031 are append-only and unchanged since Wave V), then populating every table that existed then.
 * Isolated temp databases only: nothing here touches a real Home.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { join } from 'path'
import { mkdirSync, cpSync, readFileSync, writeFileSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { sql } from 'drizzle-orm'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { buildServer } from '../src/server'

const root = join(tmpdir(), `helix-upgrade-${crypto.randomUUID()}`)
mkdirSync(root, { recursive: true })
afterAll(() => rmSync(root, { recursive: true, force: true }))
const NOW = new Date().toISOString()
type Db = ReturnType<typeof createDb>

function migrationsUpTo(maxIdx: number): string {
  const dir = join(root, `drizzle-${maxIdx}`)
  cpSync(join(__dirname, '../drizzle'), dir, { recursive: true })
  const journalPath = join(dir, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= maxIdx)
  writeFileSync(journalPath, JSON.stringify(journal))
  return dir
}

const tableExists = (db: Db, t: string) => !!db.get<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='${t}'`))?.n
const columns = (db: Db, t: string) => db.all<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(sql.raw(`PRAGMA table_info(${t})`))
/** Insert a row using only the columns this schema version has; NOT NULL columns without a default get a neutral value. */
function put(db: Db, table: string, row: Record<string, string | number | null>) {
  if (!tableExists(db, table)) return false
  const cols = columns(db, table); const names = new Set(cols.map((c) => c.name))
  const values: Record<string, string | number | null> = {}
  for (const c of cols) {
    if (c.name in row && names.has(c.name)) values[c.name] = row[c.name]
    else if (c.notnull && c.dflt_value === null && !c.pk) values[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : 'x'
  }
  const keys = Object.keys(values)
  db.run(sql.raw(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((k) => (values[k] === null ? 'NULL' : typeof values[k] === 'number' ? String(values[k]) : `'${String(values[k]).replace(/'/g, "''")}'`)).join(',')})`))
  return true
}

function populate(db: Db) {
  put(db, 'nodes', { id: 'n1', name: 'Home', kind: 'local', status: 'online', created_at: NOW, updated_at: NOW })
  put(db, 'nodes', { id: 'peer-scoped', name: 'Aunt', kind: 'remote', status: 'online', pairing_origin: 'inbound_invite', federation_token_hash: 'H-scoped', credential_confirmed_at: Date.now(), created_at: NOW, updated_at: NOW })
  put(db, 'nodes', { id: 'peer-legacy', name: 'Cousin', kind: 'remote', status: 'online', federation_token_hash: 'H-legacy', created_at: NOW, updated_at: NOW })
  put(db, 'users', { id: 'u-admin', display_name: 'Ann', role: 'admin', username: 'ann', password_hash: 'h', disabled: 0, created_at: NOW, updated_at: NOW })
  put(db, 'users', { id: 'u-view', display_name: 'Bob', role: 'user', username: 'bob', password_hash: 'h', disabled: 0, created_at: NOW, updated_at: NOW })
  put(db, 'libraries', { id: 'l1', node_id: 'n1', name: 'Films', kind: 'movies', root_path: '/m', scan_status: 'idle', created_at: NOW, updated_at: NOW })
  put(db, 'library_permissions', { id: 'p1', library_id: 'l1', user_id: 'u-view', can_view: 1, can_play: 1, created_at: NOW, updated_at: NOW })
  put(db, 'media_items', { id: 'i1', library_id: 'l1', kind: 'movie', title: 'Solaris', year: 1972, metadata_status: 'matched', created_at: NOW, updated_at: NOW })
  put(db, 'media_versions', { id: 'v1', media_item_id: 'i1', duration_seconds: 9000, resolution_height: 1080, created_at: NOW, updated_at: NOW })
  put(db, 'media_files', { id: 'f1', node_id: 'n1', library_id: 'l1', media_item_id: 'i1', media_version_id: 'v1', path: '/m/Solaris (1972).mkv', filename: 'Solaris (1972).mkv', extension: '.mkv', size_bytes: 4242, discovered_at: NOW, updated_at: NOW })
  put(db, 'watch_states', { id: 'w1', user_id: 'u-view', media_item_id: 'i1', position_seconds: 1200, duration_seconds: 9000, completed: 0, updated_at: NOW, revision: 3 })
  put(db, 'trusted_home_audit_events', { id: 'a1', occurred_at: NOW, action: 'invite_created', result: 'success', created_at: NOW })
  put(db, 'device_sessions', { id: 'd1', user_id: 'u-view', device_name: 'Pixel', platform: 'android_phone', access_hash: 'AH', refresh_hash: 'RH', created_at: Date.now(), last_seen_at: Date.now(), access_expires_at: Date.now() + 900_000, refresh_expires_at: Date.now() + 86_400_000, absolute_expires_at: Date.now() + 86_400_000 })
  put(db, 'download_leases', { id: 'dl1', user_id: 'u-view', device_session_id: 'd1', media_item_id: 'i1', media_file_id: 'f1', library_id: 'l1', quality: 'original', size_bytes: 4242, sha256: 'a'.repeat(64), issued_at: Date.now(), expires_at: Date.now() + 86_400_000, max_expires_at: Date.now() + 90 * 86_400_000 })
}

const PRESERVED = ['nodes', 'users', 'libraries', 'library_permissions', 'media_items', 'media_versions', 'media_files', 'watch_states', 'trusted_home_audit_events', 'device_sessions', 'download_leases']
const count = (db: Db, t: string) => db.get<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${t}`))!.n
const snapshot = (db: Db, tables: string[]) => Object.fromEntries(tables.filter((t) => tableExists(db, t)).map((t) => [t, count(db, t)]))

const BASELINES = [{ wave: 'Wave III', idx: 26 }, { wave: 'Wave IV', idx: 29 }, { wave: 'Wave V', idx: 31 }]

describe.each(BASELINES)('upgrade from a populated $wave database', ({ wave, idx }) => {
  it('keeps every row and value, adds the new tables empty, and the result is internally consistent', () => {
    const path = join(root, `${wave.replace(' ', '-')}.db`)
    const db = createDb(path)
    runMigrations(db, migrationsUpTo(idx))
    populate(db)
    const before = snapshot(db, PRESERVED)
    expect(before.users).toBe(2)

    runMigrations(db, join(__dirname, '../drizzle')) // the real upgrade

    const after = snapshot(db, PRESERVED)
    for (const t of Object.keys(before)) expect(after[t], t).toBe(before[t]) // no row lost or duplicated, audit retention untouched
    expect(db.get<{ title: string }>(sql`SELECT title FROM media_items WHERE id='i1'`)?.title).toBe('Solaris')
    expect(db.get<{ position_seconds: number }>(sql`SELECT position_seconds FROM watch_states WHERE id='w1'`)?.position_seconds).toBe(1200)
    // household / permissions preserved; download permission is OFF for every pre-existing grant
    expect(db.get<{ can_view: number; can_play: number; can_download: number }>(sql`SELECT can_view, can_play, can_download FROM library_permissions WHERE id='p1'`)).toEqual({ can_view: 1, can_play: 1, can_download: 0 })
    // Trusted Home relationships (scoped and legacy) keep their credential hashes and state
    expect(db.get<{ federation_token_hash: string; credential_confirmed_at: number | null }>(sql`SELECT federation_token_hash, credential_confirmed_at FROM nodes WHERE id='peer-scoped'`)?.federation_token_hash).toBe('H-scoped')
    expect(db.get<{ federation_token_hash: string }>(sql`SELECT federation_token_hash FROM nodes WHERE id='peer-legacy'`)?.federation_token_hash).toBe('H-legacy')
    if (idx >= 29) expect(db.get<{ revision: number }>(sql`SELECT revision FROM watch_states WHERE id='w1'`)?.revision).toBe(3)
    // device sessions and download leases (Wave IV/V) keep their identity; the Wave VI artifact link starts empty
    if (idx >= 27) expect(db.get<{ refresh_token_hash: string }>(sql`SELECT refresh_hash AS refresh_token_hash FROM device_sessions WHERE id='d1'`)?.refresh_token_hash).toBe('RH')
    if (idx >= 31) expect(db.get<{ size_bytes: number; sha256: string; artifact_id: string | null }>(sql`SELECT size_bytes, sha256, artifact_id FROM download_leases WHERE id='dl1'`)).toEqual({ size_bytes: 4242, sha256: 'a'.repeat(64), artifact_id: null })
    // every table added since is present and empty
    const addedSince = ['download_artifacts', 'legacy_retirements', ...(idx < 31 ? ['cast_handoffs'] : []), ...(idx < 29 ? ['device_pairings'] : [])]
    for (const t of addedSince) { expect(tableExists(db, t), t).toBe(true); expect(count(db, t), t).toBe(0) }
    expect(db.get<{ integrity_check: string }>(sql`PRAGMA integrity_check`)?.integrity_check).toBe('ok')
    expect(db.all(sql`PRAGMA foreign_key_check`)).toEqual([])
    // running the migrations again changes nothing (idempotent startup)
    runMigrations(db, join(__dirname, '../drizzle'))
    expect(snapshot(db, PRESERVED)).toEqual(after)
  })

  it('a backup taken after the upgrade restores to an identical database that the server boots on', async () => {
    const path = join(root, `${wave.replace(' ', '-')}.db`)
    const db = createDb(path)
    const before = snapshot(db, [...PRESERVED, 'legacy_retirements', 'download_artifacts'])
    expect(Object.keys(before)).toContain('legacy_retirements')
    const backup = join(root, `${wave.replace(' ', '-')}-backup.db`)
    db.run(sql.raw(`VACUUM INTO '${backup}'`))
    expect(existsSync(backup)).toBe(true)
    // "restore" = open the backup as the Home's database (the live one is left untouched)
    const restored = createDb(backup)
    expect(db.get<{ integrity_check: string }>(sql`PRAGMA integrity_check`)?.integrity_check).toBe('ok')
    expect(restored.get<{ integrity_check: string }>(sql`PRAGMA integrity_check`)?.integrity_check).toBe('ok')
    expect(snapshot(restored, [...PRESERVED, 'legacy_retirements', 'download_artifacts'])).toEqual(before)
    runMigrations(restored, join(__dirname, '../drizzle')) // a restored backup is already current: nothing to apply
    const app = buildServer(restored, 'n1', 'http://localhost:3001', join(root, `data-${idx}`))
    await app.ready()
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/status' })
    expect(res.statusCode).toBe(200)
    await app.close()
  })
})
