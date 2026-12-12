/**
 * Wave IX-Q: bounded security and recovery qualification of the administration layer.
 *
 * Isolated synthetic Homes only. Real file system, real separate volumes (small tmpfs mounts, created and removed by this file; skipped
 * and reported as skipped when the process cannot mount), real concurrent requests and real process death (SIGKILL). This is
 * evidence about software behaviour on a Linux file system. It is NOT evidence about a physical external drive, a USB stack or a
 * real library; those remain the owner's physical qualification.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync, spawn } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync, appendFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { createHash, randomBytes } from 'crypto'
import { sql } from 'drizzle-orm'
import Database from 'better-sqlite3'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { crashAction } from './helpers/crashAction'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow, listActions, recoverInterrupted, registerAction, unsealActionRegistryForTest, type ActionRow } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import { listBackups } from '../src/services/admin/backupStore'
import { createDb } from '../src/db/client'
import { buildServer } from '../src/server'
import type { AdminContext } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string, admin = ''
let ctx: AdminContext
const PASS = 'correct horse battery staple'
const S = () => ({ userId: admin, contextRef: 'session-q' })
const root = mkdtempSync(join(tmpdir(), 'helix-qual-'))
const mounts: string[] = []

function mountTmpfs(path: string, mb: number) { mkdirSync(path, { recursive: true }); execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${mb}m,mode=0755`, 'tmpfs', path]); mounts.push(path) }
function unmount(path: string) { execFileSync('umount', ['-l', path]); const i = mounts.indexOf(path); if (i >= 0) mounts.splice(i, 1) }
const canMount = (() => { const p = join(root, 'probe'); try { mountTmpfs(p, 1); unmount(p); return true } catch { return false } })()

async function act(actionId: string, target: unknown, secret?: string) {
  const p = await createPreview(ctx, { userId: admin }, actionId, target)
  if (!p.ok) return { ok: false as const, code: p.code, reason: p.reason }
  const a = approvePreview(ctx, S(), p.previewId, p.confirmPhrase ?? undefined)
  if (!a.ok) return { ok: false as const, code: a.code }
  const e = await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token, { secret })
  await actionsIdle()
  return { ok: e.ok, code: e.ok ? undefined : e.code, row: getActionRow(db, p.previewId) ?? undefined as ActionRow | undefined, previewId: p.previewId, approval: a }
}
const destId = (path: string) => db.get<{ id: string }>(sql`SELECT id FROM admin_backup_destinations WHERE path = ${path} AND removed_at IS NULL`)?.id ?? null
async function register(path: string, kind: 'local_dir' | 'external_drive') { const r = await act('backup.register_destination', { path, kind, label: `Synthetic ${kind}` }); return { r, id: destId(path) } }

beforeAll(async () => {
  const h = await createTestApp('adminqual'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  ctx = makeContext(db, dir, nodeId)
  writeFileSync(join(dir, '.helix_key'), randomBytes(32).toString('hex'), { mode: 0o600 })
  unsealActionRegistryForTest(); registerAction(crashAction)
})
afterAll(async () => {
  await actionsIdle(); await app.close()
  for (const m of [...mounts]) { try { unmount(m) } catch { /* already gone */ } }
  rmSync(dir, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('concurrent requests', () => {
  it('twenty simultaneous executions of one approval run the action exactly once; the others are told what happened, never run again', async () => {
    const marker = join(root, 'once.txt')
    const p = await createPreview(ctx, { userId: admin }, 'test.crashy', { marker, crash: false }); if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    const results = await Promise.all(Array.from({ length: 20 }, () => executeApproved(ctx, S(), p.previewId, a.approvalId, a.token)))
    await actionsIdle()
    expect(results.filter((r) => r.ok && r.started).length).toBe(1)
    expect(results.every((r) => (r.ok && (r.started || r.replayed)) || (!r.ok && r.code === 'busy'))).toBe(true)
    expect(readFileSync(marker, 'utf8')).toBe('effect\n')                                  // the side effect happened once
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'succeeded' })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_approvals WHERE id = ${a.approvalId} AND used_at IS NOT NULL`)!.n).toBe(1)
  })

  it('two approvals of one preview, used at the same moment, still run once (the first to be consumed wins)', async () => {
    const marker = join(root, 'twice.txt')
    const p = await createPreview(ctx, { userId: admin }, 'test.crashy', { marker, crash: false }); if (!p.ok) throw new Error(p.code)
    const a1 = approvePreview(ctx, S(), p.previewId), a2 = approvePreview(ctx, S(), p.previewId)
    if (!a1.ok || !a2.ok) throw new Error('approve')
    const r = await Promise.all([executeApproved(ctx, S(), p.previewId, a1.approvalId, a1.token), executeApproved(ctx, S(), p.previewId, a2.approvalId, a2.token)])
    await actionsIdle()
    expect(readFileSync(marker, 'utf8')).toBe('effect\n')
    expect(r.filter((x) => x.ok && x.started).length).toBeLessThanOrEqual(1)               // the superseded approval is refused or reported, never run
  })

  it('an approval is bound to its administrator and session: another administrator or another session cannot spend it', async () => {
    const marker = join(root, 'bound.txt')
    const p = await createPreview(ctx, { userId: admin }, 'test.crashy', { marker, crash: false }); if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    expect(await executeApproved(ctx, { userId: admin, contextRef: 'other-session' }, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'wrong_context' })
    expect(await executeApproved(ctx, { userId: 'someone-else', contextRef: 'session-q' }, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token + 'x')).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(existsSync(marker)).toBe(false)
  })

  it('a target substituted after the preview (a different marker in the stored target) is refused as stale', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.crashy', { marker: join(root, 'real.txt'), crash: false }); if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    db.run(sql`UPDATE admin_actions SET target_id = 'm:substituted' WHERE id = ${p.previewId}`)
    expect(await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'stale_approval' })
    expect(existsSync(join(root, 'real.txt'))).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
const child = resolve(process.cwd(), 'tests/helpers/adminCrashChild.ts')
function runChild(args: string[], killWhen?: () => boolean): Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }> {
  return new Promise((ok) => {
    const c = spawn(process.execPath, ['--import', 'tsx', child, ...args], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, NODE_ENV: 'test' } })
    let stderr = ''; c.stderr.on('data', (d) => { stderr += d })
    let timer: NodeJS.Timeout | undefined
    if (killWhen) timer = setInterval(() => { if (killWhen()) { clearInterval(timer); c.kill('SIGKILL') } }, 2)
    const guard = setTimeout(() => c.kill('SIGKILL'), 90_000)
    c.on('exit', (code, signal) => { clearInterval(timer); clearTimeout(guard); ok({ code, signal, stderr }) })
  })
}

describe('process interruption (a real process is killed)', () => {
  it('a crash after the external side effect but before completion is recorded: uncertain, never repeated, the approval cannot be replayed', async () => {
    const marker = join(root, 'crash.txt')
    const p = await createPreview(ctx, { userId: admin }, 'test.crashy', { marker, crash: true }); if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    const r = await runChild([dir, nodeId, p.previewId, a.approvalId, a.token, admin, 'session-q'])
    expect(r.signal, `code=${r.code} ${r.stderr}`).toBe('SIGKILL')
    expect(readFileSync(marker, 'utf8')).toBe('effect\n')                                   // the side effect did happen
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'executing' })            // ... and the Home only knows an intent was recorded
    // restart: the Home resolves it honestly and does NOT run it again
    const out = await recoverInterrupted(ctx)
    expect(out.uncertain).toBeGreaterThanOrEqual(1)
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'uncertain', errorCode: 'interrupted' })
    expect(readFileSync(marker, 'utf8')).toBe('effect\n')
    expect(await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token)).toMatchObject({ ok: true, started: false, replayed: true })
    expect((await recoverInterrupted(ctx)).uncertain).toBe(0)                               // idempotent
    expect(readFileSync(marker, 'utf8')).toBe('effect\n')
  }, 120_000)
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('scheduled (non-destructive) actions cannot reach catalogue, metadata or playback', () => {
  const tables = () => (db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).map((t) => t.name)
  const snapshot = (skip: (t: string) => boolean) => Object.fromEntries(tables().filter((t) => !skip(t)).map((t) => [t, createHash('sha256').update(JSON.stringify(db.all(sql.raw(`SELECT * FROM "${t}"`)).map((r) => JSON.stringify(r)).sort())).digest('hex')]))

  it('the only actions that can ever be scheduled are non-destructive and declare no authoritative catalogue data', () => {
    const sched = listActions().filter((a) => a.schedulable)
    expect(sched.map((a) => a.id).sort()).toEqual(expect.arrayContaining(['backup.verify', 'db.wal_checkpoint', 'enrichment.retry_failed', 'probe.rerun']))
    for (const a of sched) { expect(a.class, a.id).not.toBe('destructive'); expect(a.id.startsWith('backup.restore') || a.id.startsWith('backup.create') || a.id === 'cache.clear_idle' || a.id === 'audit.prune', a.id).toBe(false) }
  })

  it('running each of them changes nothing but its own bookkeeping: catalogue, locked metadata and playback rows are byte-identical', async () => {
    const lib = await createLocalLibrary(db, nodeId, 'Films', join(dir, 'lib-films'))
    const ids = seedItems(db, Array.from({ length: 6 }, (_, i) => ({ library: lib, title: `Film ${i}` })))
    db.run(sql`UPDATE media_items SET locked_fields = ${JSON.stringify(['overview', 'title'])}, overview = 'hand-written' WHERE id = ${ids[0]}`)
    const now = Date.now()
    db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, created_at, updated_at, last_error) VALUES (${crypto.randomUUID()}, ${ids[1]}, 'failed', 3, 3, ${now - 9e6}, ${now - 9e6}, 'provider down')`)
    const before = snapshot((t) => t.startsWith('admin_') || t === 'enrichment_jobs')
    const jobsBefore = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM enrichment_jobs`)!.n
    for (const [id, target] of [['db.wal_checkpoint', {}], ['probe.rerun', { probe: 'enrichment' }], ['enrichment.retry_failed', {}]] as const) {
      const r = await act(id, target)
      expect(['succeeded', 'failed'], `${id}: ${r.code}`).toContain(r.row?.status ?? 'failed')
    }
    expect(snapshot((t) => t.startsWith('admin_') || t === 'enrichment_jobs')).toEqual(before)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM enrichment_jobs`)!.n).toBe(jobsBefore)           // jobs re-queued, none deleted or added
    const locked = db.get<{ overview: string; locked_fields: string }>(sql`SELECT overview, locked_fields FROM media_items WHERE id = ${ids[0]}`)!
    expect(locked).toEqual({ overview: 'hand-written', locked_fields: JSON.stringify(['overview', 'title']) })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe.skipIf(!canMount)('backup and recovery on real, separate volumes (small tmpfs mounts; synthetic Home)', () => {
  const vol = (name: string, mb = 160) => { const p = join(root, name); mountTmpfs(p, mb); return p }

  it('an attached-drive fixture is a real separate device; a backup is written, read back, restored to a new folder, and the restored Home starts and signs in', async () => {
    const v = vol('drive-a'); const { r, id } = await register(v, 'external_drive')
    expect(r.row?.status, JSON.stringify(r.reason ?? r.code)).toBe('succeeded')
    const c = await act('backup.create', { destinationId: id }, PASS)
    expect(c.row).toMatchObject({ status: 'succeeded' })
    const b = listBackups(db)[0]; expect(b).toMatchObject({ verifyStatus: 'checksums_ok' })
    // nothing readable on the drive
    for (const f of readdirSync(join(v, 'helix-backups', b.name))) expect(readFileSync(join(v, 'helix-backups', b.name, f), 'latin1').includes('SQLite format 3')).toBe(false)
    const out = join(root, 'restored-a')
    const rr = await act('backup.restore_to_directory', { backupId: b.id, outDir: out }, PASS)
    expect(rr.row, JSON.stringify(rr)).toMatchObject({ status: 'succeeded' })
    // integrity of the restored database, then the application starts on it and the administrator can sign in
    const d = new Database(join(out, 'database.sqlite'), { readonly: true })
    try { expect(d.pragma('integrity_check', { simple: true })).toBe('ok'); expect((d.pragma('foreign_key_check') as unknown[]).length).toBe(0) } finally { d.close() }
    const rdb = createDb(join(out, 'database.sqlite'))
    const restored = buildServer(rdb, nodeId, 'http://localhost:3001', out)
    await restored.ready()
    try {
      expect((await restored.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200)
      const login = await restored.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'testadmin', password: 'testpassword123' } })
      expect(login.statusCode).toBe(200)
    } finally { await restored.close() }
    // the original Home was not touched by the restore
    expect(existsSync(join(dir, 'database.sqlite'))).toBe(false)
  }, 120_000)

  it('a backup taken while another writer is committing is a consistent snapshot (no torn transaction, no corruption)', async () => {
    db.run(sql`CREATE TABLE IF NOT EXISTS qual_pairs (n INTEGER NOT NULL, side TEXT NOT NULL)`)
    db.run(sql`DELETE FROM qual_pairs`)
    let stop = false, n = 0
    const writer = (async () => { while (!stop) { n++; db.transaction((tx) => { const t = tx as unknown as TestDb; t.run(sql`INSERT INTO qual_pairs VALUES (${n}, 'a')`); t.run(sql`INSERT INTO qual_pairs VALUES (${n}, 'b')`) }); if (n % 25 === 0) await new Promise((r) => setImmediate(r)) } })()
    const v = vol('drive-b'); const { id } = await register(v, 'external_drive')
    const c = await act('backup.create', { destinationId: id }, PASS)
    stop = true; await writer
    expect(c.row).toMatchObject({ status: 'succeeded' })
    const b = listBackups(db).find((x) => x.destinationId === id)!
    const out = join(root, 'restored-b')
    expect((await act('backup.restore_to_directory', { backupId: b.id, outDir: out }, PASS)).row).toMatchObject({ status: 'succeeded' })
    const d = new Database(join(out, 'database.sqlite'), { readonly: true })
    try {
      expect(d.pragma('integrity_check', { simple: true })).toBe('ok')
      const torn = d.prepare(`SELECT count(*) AS n FROM (SELECT n FROM qual_pairs GROUP BY n HAVING count(*) != 2 OR sum(side = 'a') != 1)`).get() as { n: number }
      expect(torn.n).toBe(0)
      expect((d.prepare('SELECT count(*) AS n FROM qual_pairs').get() as { n: number }).n).toBeGreaterThan(0)
    } finally { d.close() }
  }, 120_000)

  it('a drive that is removed is refused (nothing is written); a different volume mounted at the same place is refused by identity', async () => {
    const v = vol('drive-c'); const { id } = await register(v, 'external_drive')
    expect((await act('backup.create', { destinationId: id }, PASS)).row).toMatchObject({ status: 'succeeded' })
    unmount(v)                                                                              // the drive is unplugged
    const gone = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id })
    expect(gone).toMatchObject({ ok: false, code: 'refused' })
    mountTmpfs(v, 160)                                                                      // a different drive appears at the same path
    const swapped = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id })
    expect(swapped).toMatchObject({ ok: false, code: 'refused' })
    expect(readdirSync(v)).toEqual([])                                                      // nothing was written to the stranger
  }, 60_000)

  it('real lack of space fails closed: space consumed after approval stops the run, nothing is published and no staging folder remains', async () => {
    const v = vol('drive-d', 100); const { id } = await register(v, 'external_drive')
    const p = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!p.ok) throw new Error(`${p.code} ${p.reason}`)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    writeFileSync(join(v, 'filler.bin'), Buffer.alloc(60 * 1024 * 1024, 1))                  // someone fills the drive after the approval
    const e = await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token, { secret: PASS }); await actionsIdle()
    const row = getActionRow(db, p.previewId)!
    // the changed volume is caught either by the re-preview (stale) or by the run's own space check: never by a half-written backup
    expect(e.ok ? row.status : 'rejected').toMatch(/failed|rejected/)
    expect(listBackups(db).filter((x) => x.destinationId === id)).toEqual([])
    const bd = join(v, 'helix-backups')
    expect(existsSync(bd) ? readdirSync(bd).filter((n) => !n.startsWith('.') || n.startsWith('.staging-')) : []).toEqual([])
  }, 60_000)

  it('a real process killed while the archive is being written leaves no backup: the staging folder is removed on restart and nothing is listed as completed', async () => {
    const v = vol('drive-e', 400); const { id } = await register(v, 'external_drive')
    db.run(sql`CREATE TABLE IF NOT EXISTS qual_blob (b BLOB)`)
    const blob = randomBytes(1024 * 1024); for (let i = 0; i < 64; i++) db.run(sql`INSERT INTO qual_blob VALUES (${blob})`)   // a 64 MB database takes real time to encrypt
    const p = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!p.ok) throw new Error(`${p.code} ${p.reason}`)
    const a = approvePreview(ctx, S(), p.previewId); if (!a.ok) throw new Error(a.code)
    const bd = join(v, 'helix-backups')
    const r = await runChild([dir, nodeId, p.previewId, a.approvalId, a.token, admin, 'session-q', PASS], () => existsSync(bd) && readdirSync(bd).some((n) => n.startsWith('.staging-')))
    db.run(sql`DROP TABLE qual_blob`)
    expect(r.signal, r.stderr).toBe('SIGKILL')
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'executing' })
    expect(readdirSync(bd).some((n) => n.startsWith('.staging-'))).toBe(true)               // a half-written archive is on the drive ...
    expect(listBackups(db).filter((x) => x.destinationId === id)).toEqual([])               // ... and is not a backup
    await recoverInterrupted(ctx)
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'failed', errorCode: 'interrupted' })
    expect(readdirSync(bd)).toEqual([])
    expect(listBackups(db).filter((x) => x.destinationId === id)).toEqual([])
    expect(existsSync(join(dir, '.admin-tmp')) ? readdirSync(join(dir, '.admin-tmp')) : []).toEqual([])
    expect(await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token, { secret: PASS })).toMatchObject({ ok: true, started: false, replayed: true })   // never re-run
  }, 180_000)

  it('damage on the drive is found: a flipped byte, a wrong passphrase and an edited manifest each fail the check or the rehearsal and never read as good', async () => {
    const v = vol('drive-f'); const { id } = await register(v, 'external_drive')
    expect((await act('backup.create', { destinationId: id }, PASS)).row).toMatchObject({ status: 'succeeded' })
    const b = listBackups(db).find((x) => x.destinationId === id)!
    const folder = join(v, 'helix-backups', b.name)
    const bad = await act('backup.rehearse_restore', { backupId: b.id }, 'a different but long passphrase')
    expect(bad.row?.status).not.toBe('succeeded')
    const f = join(folder, 'database.enc'); const bytes = readFileSync(f); bytes[Math.floor(bytes.length / 2)] ^= 0xff; writeFileSync(f, bytes)
    const v1 = await act('backup.verify', { backupId: b.id })
    expect(v1.row?.status).not.toBe('succeeded')
    expect(listBackups(db).find((x) => x.id === b.id)).toMatchObject({ verifyStatus: 'failed' })
    const m = join(folder, 'manifest.json'); writeFileSync(m, readFileSync(m, 'utf8').replace('helix-backup/1', 'helix-backup/9'))
    const v2 = await act('backup.verify', { backupId: b.id })
    expect(v2.row?.status).not.toBe('succeeded')
    const out = join(root, 'restored-f')
    const rr = await act('backup.restore_to_directory', { backupId: b.id, outDir: out }, PASS)
    expect(rr.row?.status).not.toBe('succeeded')
    expect(existsSync(out) ? readdirSync(out) : []).toEqual([])                              // a failed restore leaves nothing behind
  }, 120_000)

  it('restoring never overwrites: an occupied destination is refused and its contents are untouched; no action deletes or prunes a backup', async () => {
    const v = vol('drive-g'); const { id } = await register(v, 'external_drive')
    expect((await act('backup.create', { destinationId: id }, PASS)).row).toMatchObject({ status: 'succeeded' })
    const b = listBackups(db).find((x) => x.destinationId === id)!
    const occupied = join(root, 'occupied'); mkdirSync(occupied); writeFileSync(join(occupied, 'precious.txt'), 'keep')
    const r = await act('backup.restore_to_directory', { backupId: b.id, outDir: occupied }, PASS)
    expect(r.ok).toBe(false)
    expect(readFileSync(join(occupied, 'precious.txt'), 'utf8')).toBe('keep')
    expect(listActions().filter((a) => /delete|prune|remove|purge/.test(a.id) && a.id.startsWith('backup.') && a.id !== 'backup.unregister_destination')).toEqual([])
    expect(statSync(join(v, 'helix-backups', b.name)).isDirectory()).toBe(true)
  }, 60_000)
})

// keeps the unused import list honest for the harness
void appendFileSync
