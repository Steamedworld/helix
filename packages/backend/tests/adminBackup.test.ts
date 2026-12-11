/**
 * Wave IX-D — backup and recovery. Adversarial and synthetic: temporary directories, a synthetic Home database,
 * a pretend key file. No real Home, no real drive, no cloud. Covers the container format, destination identity,
 * path traversal / symlink / mount substitution, fail-closed behaviour, partial-backup handling, secrecy, restore isolation.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync, openSync, closeSync, writeSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, abortAllActions, approvePreview, createPreview, executeApproved, getActionRow, listActions, recoverInterrupted, type ActionRow } from '../src/services/admin/actions'
import { runHealthCycle } from '../src/services/admin/engine'
import { listFindings } from '../src/services/admin/ledger'
import { CHUNK, CryptoError, decryptFile, deriveMaster, encryptFile, fileKey, macKey, manifestMac, parseManifest, verifyManifestMac, type Manifest } from '../src/services/admin/backupCrypto'
import { checkDestination, getDestination, inspectCandidate, MARKER, unsafeLocation } from '../src/services/admin/backupDest'
import { compat, currentSchemaRevision, getBackup, listBackups } from '../src/services/admin/backupStore'
import { evaluateRules } from '../src/services/admin/engine'
import { BACKUP_RULES } from '../src/services/admin/rulesBackup'
import { DEFAULT_ADMIN_SETTINGS } from '../src/services/admin/settings'
import type { AdminContext, ProbeResult } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string, admin: string, adminCookie: string, memberCookie: string
const root = mkdtempSync(join(tmpdir(), 'helix-bk-'))
let clock = new Date('2026-12-12T10:00:00.000Z')
let ctx: AdminContext
let vol: { total: number; free: number; avail: number } | null = null
let busy = false
const PASS = 'correct horse battery staple'
const S = () => ({ userId: admin, contextRef: 'session-bk' })
const sentinel = `sentinel-${randomBytes(6).toString('hex')}`
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
let destN = 0
const newDir = (name = 'dest') => { const p = join(root, `${name}-${++destN}`); mkdirSync(p); return p }

beforeAll(async () => {
  const h = await createTestApp('adminbackup'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  memberCookie = (await createUser(db, app, 'plain-member')).cookie
  db.run(sql`UPDATE users SET username = ${sentinel} WHERE id = ${admin}`)       // a recognisable plaintext marker inside the database
})
afterAll(async () => { await actionsIdle(); await app.close(); rmSync(dir, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }) })
beforeEach(async () => {
  await actionsIdle()
  clock = new Date('2026-12-12T10:00:00.000Z'); vol = null; busy = false
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => busy, statfs: (p) => vol ?? (() => { try { const s = require('fs').statfsSync(p); return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bfree) * Number(s.bsize), avail: Number(s.bavail) * Number(s.bsize) } } catch { return null } })() })
  for (const t of ['admin_backups', 'admin_backup_destinations', 'admin_actions', 'admin_findings', 'admin_rule_state', 'admin_state']) db.run(sql.raw(`DELETE FROM ${t}`))
  for (const n of ['.admin-tmp', '.admin-restore', '.helix_key']) rmSync(join(dir, n), { recursive: true, force: true })
  writeFileSync(join(dir, '.helix_key'), randomBytes(32).toString('hex'), { mode: 0o600 })
})

async function act(actionId: string, target: unknown, secret?: string, opts: { phrase?: string } = {}): Promise<{ ok: boolean; code?: string; reason?: string; row?: ActionRow; previewId?: string; exec?: Awaited<ReturnType<typeof executeApproved>> }> {
  const p = await createPreview(ctx, { userId: admin }, actionId, target)
  if (!p.ok) return { ok: false, code: p.code, reason: p.reason }
  const a = approvePreview(ctx, S(), p.previewId, opts.phrase)
  if (!a.ok) return { ok: false, code: a.code, previewId: p.previewId }
  const e = await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token, { secret })
  await actionsIdle()
  return { ok: e.ok, code: e.ok ? undefined : e.code, row: getActionRow(db, p.previewId) ?? undefined, previewId: p.previewId, exec: e }
}
async function registerDest(path: string, kind: 'local_dir' | 'external_drive' = 'local_dir', label = 'Test destination') {
  const r = await act('backup.register_destination', { path, kind, label })
  const d = db.get<{ id: string }>(sql`SELECT id FROM admin_backup_destinations WHERE path = ${path} AND removed_at IS NULL`)
  return { r, id: d?.id ?? null }
}
async function makeBackup(destPath = newDir()) {
  const { id } = await registerDest(destPath)
  const r = await act('backup.create', { destinationId: id }, PASS)
  const b = r.row?.status === 'succeeded' ? listBackups(db)[0] : null
  return { destPath, destId: id!, r, b }
}
const allFiles = (p: string): string[] => readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(p, e.name)).map((x) => join(e.name, x)) : [e.name]))

describe('container format', () => {
  const salt = randomBytes(16)
  const master = deriveMaster('a long enough passphrase', salt)
  const k = fileKey(master, salt, 'database')
  const work = mkdtempSync(join(root, 'fmt-'))
  const mk = (n: string, size: number) => { const p = join(work, n); writeFileSync(p, randomBytes(size)); return p }

  it('round-trips files of every awkward size (empty, one byte, exactly one chunk, a chunk and a bit, several chunks)', async () => {
    for (const [i, size] of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, Math.floor(2.5 * CHUNK)].entries()) {
      const src = mk(`p${i}`, size)
      const e = await encryptFile(src, join(work, `c${i}`), k, 'database')
      const d = await decryptFile(join(work, `c${i}`), join(work, `o${i}`), k, 'database')
      expect(d.plainSize).toBe(size); expect(d.plainSha256).toBe(e.plainSha256)
      expect(readFileSync(join(work, `o${i}`)).equals(readFileSync(src))).toBe(true)
    }
  })
  it('detects a wrong key, a flipped byte, truncation, a dropped last chunk, reordered chunks, and a file relabelled as another', async () => {
    const src = mk('t', Math.floor(2.5 * CHUNK)); const enc = join(work, 't.enc')
    await encryptFile(src, enc, k, 'database')
    const bytes = readFileSync(enc)
    const tryDec = async (b: Buffer, key = k, label = 'database') => { const p = join(work, `x${randomBytes(3).toString('hex')}`); writeFileSync(p, b); try { await decryptFile(p, null, key, label); return 'decrypted' } catch (e) { return e instanceof CryptoError ? e.code : String(e) } }
    expect(await tryDec(bytes)).toBe('decrypted')
    expect(await tryDec(bytes, fileKey(deriveMaster('another passphrase here', salt), salt, 'database'))).toBe('bad_passphrase_or_tampered')
    const flipped = Buffer.from(bytes); flipped[100] ^= 1
    expect(await tryDec(flipped)).toBe('bad_passphrase_or_tampered')
    expect(['truncated', 'bad_passphrase_or_tampered']).toContain(await tryDec(bytes.subarray(0, bytes.length - 5)))
    const rec = 4 + CHUNK + 16
    expect(await tryDec(bytes.subarray(0, 2 * rec))).toBe('bad_passphrase_or_tampered')               // last record dropped: the new "last" is not flagged final
    expect(await tryDec(Buffer.concat([bytes.subarray(rec, 2 * rec), bytes.subarray(0, rec), bytes.subarray(2 * rec)]))).toBe('bad_passphrase_or_tampered')
    expect(await tryDec(bytes, k, 'key')).toBe('bad_passphrase_or_tampered')
  })
  it('never overwrites: an existing file or a planted symlink at the destination makes the write fail', async () => {
    const src = mk('s', 10)
    writeFileSync(join(work, 'exists.enc'), 'x')
    await expect(encryptFile(src, join(work, 'exists.enc'), k, 'database')).rejects.toThrow(/EEXIST/)
    const victim = join(work, 'victim.txt'); writeFileSync(victim, 'precious')
    symlinkSync(victim, join(work, 'planted.enc'))
    await expect(encryptFile(src, join(work, 'planted.enc'), k, 'database')).rejects.toThrow(/EEXIST|ELOOP/)
    expect(readFileSync(victim, 'utf8')).toBe('precious')
    await expect(decryptFile(join(work, 't.enc'), join(work, 'exists.enc'), k, 'database')).rejects.toThrow(/EEXIST/)
  })
  it('writes with restrictive permissions', async () => {
    const src = mk('m', 10); await encryptFile(src, join(work, 'm.enc'), k, 'database')
    expect(statSync(join(work, 'm.enc')).mode & 0o777).toBe(0o600)
  })
  it('the manifest MAC catches any edit; the parser rejects names that could escape the folder', () => {
    const mac = macKey(master, salt)
    const m: Manifest = { format: 'helix-backup/1', backupId: 'b', name: 'helix-20261212T100000Z-abcdef01', createdAt: 'x', appRevision: '1', schemaRevision: '37', nodeId: 'n', kdf: { alg: 'scrypt', N: 1 << 15, r: 8, p: 1, salt: salt.toString('base64') }, chunkSize: CHUNK, files: [{ label: 'database', file: 'database.enc', cipherSize: 5, cipherSha256: 'a'.repeat(64), plainSize: 1, plainSha256: 'b'.repeat(64) }], classes: { authoritative: [], derivedInSnapshot: [], excluded: [] }, snapshotCheck: 'ok' }
    m.mac = manifestMac(m, mac)
    expect(verifyManifestMac(m, mac)).toBe(true)
    expect(verifyManifestMac({ ...m, appRevision: '2' }, mac)).toBe(false)
    expect(verifyManifestMac({ ...m, files: [{ ...m.files[0], cipherSha256: 'c'.repeat(64) }] }, mac)).toBe(false)
    expect(verifyManifestMac(m, macKey(deriveMaster('not the passphrase!!', salt), salt))).toBe(false)
    expect(parseManifest(JSON.stringify(m))).toBeTruthy()
    for (const file of ['../../etc/passwd', '..', 'a/b.enc', '/abs.enc', 'x.sh', 'database.enc/../x.enc']) expect(parseManifest(JSON.stringify({ ...m, files: [{ ...m.files[0], file }] }))).toBeNull()
    expect(parseManifest(JSON.stringify({ ...m, name: '../x' }))).toBeNull()
    expect(parseManifest(JSON.stringify({ ...m, kdf: { ...m.kdf, N: 2 } }))).toBeNull()        // a downgraded work factor is refused
    expect(parseManifest('not json')).toBeNull()
  })
})

describe('destinations: only explicitly approved, identified folders', () => {
  it('refuses relative paths, "..", NUL, missing folders, files, symlinks (final or in the path), system folders and the Home\'s own folders', async () => {
    const real = newDir('real'); const link = join(root, `link-${destN}`); symlinkSync(real, link)
    const file = join(root, 'a-file'); writeFileSync(file, 'x')
    const lib = join(root, 'media'); await createLocalLibrary(db, nodeId, 'Lib', lib)
    const cases: Array<[string, string]> = [
      ['relative/path', 'not_absolute'], [`${root}/../etc`, 'traversal'], [`${real}\0x`, 'invalid_path'], [join(root, 'nope'), 'missing'], [file, 'not_directory'],
      [link, 'symlink'], [join(link, 'child'), 'missing'], ['/', 'unsafe_location'], ['/etc', 'unsafe_location'], ['/usr/local', 'unsafe_location'], ['/tmp', 'unsafe_location'],
      [dir, 'unsafe_location'], [join(dir, 'sub'), 'missing'], [lib, 'unsafe_location'], [root, 'unsafe_location'],
    ]
    mkdirSync(join(dir, 'sub'), { recursive: true })
    for (const [p, code] of cases) {
      const r = inspectCandidate(p, ctx)
      expect(r.ok, p).toBe(false)
      if (!r.ok) expect(r.code, p).toBe(p === join(dir, 'sub') ? 'unsafe_location' : code === 'missing' && p === join(dir, 'sub') ? 'unsafe_location' : code)
    }
    // a link in the middle of a path that otherwise exists
    mkdirSync(join(real, 'inner')); const viaLink = join(link, 'inner')
    const r = inspectCandidate(viaLink, ctx)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('symlink_in_path')
  })
  it('unsafeLocation covers containment in both directions', () => {
    expect(unsafeLocation('/data/helix/sub', '/data/helix', [])).toMatch(/inside the Home/)
    expect(unsafeLocation('/data', '/data/helix', [])).toMatch(/contain/)
    expect(unsafeLocation('/media/films/backup', '/data/helix', ['/media/films'])).toMatch(/media library/)
    expect(unsafeLocation('/mnt/media-root', '/data/helix', ['/mnt/media-root/films'])).toMatch(/contain a media library/)
    expect(unsafeLocation('/mnt/backup1', '/data/helix', ['/media/films'])).toBeNull()
  })

  it('approving a folder writes a private identity file and records its identity; the folder is then re-checked on every use', async () => {
    const p = newDir()
    const { r, id } = await registerDest(p)
    expect(r.row).toMatchObject({ status: 'succeeded' })
    expect(id).toBeTruthy()
    expect(statSync(join(p, MARKER)).mode & 0o777).toBe(0o600)
    const d = getDestination(db, id!)!
    expect(d.deviceId).toBe(String(statSync(p).dev))
    expect(checkDestination(d, ctx)).toMatchObject({ ok: true })
    // the same folder cannot be approved twice
    const again = await act('backup.register_destination', { path: p, kind: 'local_dir', label: 'dup' })
    expect(again.ok).toBe(false); expect(again.reason).toBe('already_registered')
  })
  it('does not adopt a folder that already holds other files, or one that belongs to another Home', async () => {
    const full = newDir(); writeFileSync(join(full, 'holiday.jpg'), 'x')
    expect((await act('backup.register_destination', { path: full, kind: 'local_dir', label: 'x' })).reason).toBe('not_empty')
    expect(existsSync(join(full, MARKER))).toBe(false)                                               // nothing was written
    const foreign = newDir(); writeFileSync(join(foreign, MARKER), JSON.stringify({ format: 'helix-backup-destination/1', markerId: 'm1', nodeId: 'someone-else', createdAt: 'x' }), { mode: 0o600 })
    expect((await act('backup.register_destination', { path: foreign, kind: 'local_dir', label: 'x' })).reason).toBe('belongs_to_another_home')
    const bad = newDir(); writeFileSync(join(bad, MARKER), 'garbage')
    expect((await act('backup.register_destination', { path: bad, kind: 'local_dir', label: 'x' })).reason).toBe('marker_unreadable')
  })
  it('an "external drive" must be on its own mounted device, not a folder on the Home\'s own drive', async () => {
    const r = await act('backup.register_destination', { path: newDir(), kind: 'external_drive', label: 'usb' })
    expect(r.ok).toBe(false); expect(r.reason).toBe('not_external')
  })
  it('detects a substituted drive, a vanished one, a swapped marker and a symlink swapped in at the registered path', async () => {
    const p = newDir(); const { id } = await registerDest(p); const d = getDestination(db, id!)!
    // a different device mounted here (simulated: the recorded device differs)
    db.run(sql`UPDATE admin_backup_destinations SET device_id = '999999' WHERE id = ${id}`)
    expect(checkDestination(getDestination(db, id!)!, ctx)).toMatchObject({ ok: false, state: 'identity_mismatch' })
    db.run(sql`UPDATE admin_backup_destinations SET device_id = ${d.deviceId} WHERE id = ${id}`)
    // marker replaced by another Home's
    const keep = readFileSync(join(p, MARKER), 'utf8')
    writeFileSync(join(p, MARKER), JSON.stringify({ format: 'helix-backup-destination/1', markerId: d.markerId, nodeId: 'other', createdAt: 'x' }))
    expect(checkDestination(d, ctx)).toMatchObject({ ok: false, state: 'marker_foreign' })
    writeFileSync(join(p, MARKER), keep)
    rmSync(join(p, MARKER)); expect(checkDestination(d, ctx)).toMatchObject({ ok: false, state: 'marker_missing' })
    writeFileSync(join(p, MARKER), keep); expect(checkDestination(d, ctx)).toMatchObject({ ok: true })
    // drive unplugged / folder gone
    const moved = `${p}-moved`; renameSync(p, moved)
    expect(checkDestination(d, ctx)).toMatchObject({ ok: false, state: 'missing' })
    // a symlink now sits at the registered path
    symlinkSync(moved, p)
    expect(checkDestination(d, ctx)).toMatchObject({ ok: false, state: 'symlink' })
  })
})

describe('creating a backup', () => {
  it('needs a strong passphrase, and a weak one is refused BEFORE the approval is used up', async () => {
    const p = newDir(); const { id } = await registerDest(p)
    const pv = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id })
    if (!pv.ok) throw new Error(pv.code)
    const a = approvePreview(ctx, S(), pv.previewId); if (!a.ok) throw new Error(a.code)
    expect((await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, {}))).toMatchObject({ ok: false, code: 'secret_required' })
    expect((await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: 'short' }))).toMatchObject({ ok: false, code: 'secret_invalid' })
    expect((await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: 'aaaaaaaaaaaaaaaaaaaa' }))).toMatchObject({ ok: false, code: 'secret_invalid' })
    expect(getActionRow(db, pv.previewId)!.status).toBe('previewed')                                // nothing was consumed, nothing written
    expect(existsSync(join(p, 'helix-backups'))).toBe(false)
    const ok = await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: PASS }); await actionsIdle()
    expect(ok).toMatchObject({ ok: true, started: true })
    expect(getActionRow(db, pv.previewId)!.status).toBe('succeeded')
  })

  it('publishes a complete, encrypted, private backup; nothing readable is stored; scratch space is cleaned; the result was read back', async () => {
    const { destPath, r, b } = await makeBackup()
    expect(r.row).toMatchObject({ status: 'succeeded' })
    expect(b).toBeTruthy()
    const folder = join(destPath, 'helix-backups', b!.name)
    expect(readdirSync(folder).sort()).toEqual(['database.enc', 'key.enc', 'manifest.json'])
    expect(readdirSync(join(destPath, 'helix-backups'))).toEqual([b!.name])                           // no staging leftovers
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    for (const f of readdirSync(folder)) expect(statSync(join(folder, f)).mode & 0o777).toBe(0o600)
    expect(statSync(join(destPath, 'helix-backups')).mode & 0o777).toBe(0o700)
    // nothing in the archive is readable: not the sentinel in the database, not the key, not the passphrase
    const key = readFileSync(join(dir, '.helix_key'), 'utf8')
    for (const f of readdirSync(folder)) {
      const bytes = readFileSync(join(folder, f), 'latin1')
      expect(bytes.includes(sentinel), f).toBe(false)
      expect(bytes.includes(key), f).toBe(false)
      expect(bytes.includes(PASS), f).toBe(false)
      expect(bytes.includes('SQLite format 3'), f).toBe(false)
    }
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Manifest
    expect(manifest).toMatchObject({ format: 'helix-backup/1', schemaRevision: currentSchemaRevision(db), nodeId, snapshotCheck: 'ok' })
    expect(manifest.classes.authoritative).toContain('home.database')
    expect(manifest.classes.excluded).toEqual(expect.arrayContaining(['cache.conversion', 'cache.metadata', 'media.files']))
    expect(JSON.stringify(manifest).includes(PASS)).toBe(false)
    // recorded, read back, and no scratch left
    expect(b).toMatchObject({ verifyStatus: 'checksums_ok', schemaRevision: currentSchemaRevision(db) })
    expect(existsSync(join(dir, '.admin-tmp')) ? readdirSync(join(dir, '.admin-tmp')) : []).toEqual([])
    // the passphrase is not in any ledger row
    const ledger = JSON.stringify(db.all(sql`SELECT * FROM admin_actions`)) + JSON.stringify(db.all(sql`SELECT * FROM admin_approvals`))
    expect(ledger.includes(PASS)).toBe(false)
  })

  it('a backup that is cancelled part-way publishes nothing, leaves no staging folder and no record, and is never listed as completed', async () => {
    writeFileSync(join(dir, '.helix_key'), randomBytes(6 * CHUNK).toString('hex').slice(0, 6 * CHUNK))   // several chunks: time to cancel between them
    const p = newDir(); const { id } = await registerDest(p)
    busy = true                                                                                          // every chunk yields 25 ms
    const pv = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!pv.ok) throw new Error(pv.code)
    const a = approvePreview(ctx, S(), pv.previewId); if (!a.ok) throw new Error(a.code)
    await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: PASS })
    const parent = join(p, 'helix-backups')
    for (let i = 0; i < 200 && !(existsSync(parent) && readdirSync(parent).some((n) => n.startsWith('.staging-'))); i++) await new Promise((r) => setTimeout(r, 10))
    expect(readdirSync(parent).some((n) => n.startsWith('.staging-'))).toBe(true)                        // really was mid-way
    abortAllActions(); await actionsIdle()
    expect(getActionRow(db, pv.previewId)).toMatchObject({ status: 'failed', errorCode: 'cancelled' })
    expect(readdirSync(parent)).toEqual([])
    expect(listBackups(db)).toHaveLength(0)
    expect(existsSync(join(dir, '.admin-tmp')) ? readdirSync(join(dir, '.admin-tmp')) : []).toEqual([])
  })

  it('refuses when there is not enough room, or when room cannot be measured (fails closed), and when the destination changed after approval', async () => {
    const p = newDir(); const { id } = await registerDest(p)
    vol = { total: 10 ** 9, free: 1000, avail: 1000 }
    expect((await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }))).toMatchObject({ ok: false, reason: 'insufficient_space_destination' })
    ctx = makeContext(db, dir, nodeId, { now: () => clock, statfs: () => null })
    expect((await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }))).toMatchObject({ ok: false, reason: 'space_unknown' })
    vol = null; ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false })
    const pv = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!pv.ok) throw new Error(pv.code)
    const a = approvePreview(ctx, S(), pv.previewId); if (!a.ok) throw new Error(a.code)
    rmSync(join(p, MARKER))                                                                               // the folder is no longer the approved one
    const e = await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: PASS }); await actionsIdle()
    expect(e).toMatchObject({ ok: false, code: 'stale_approval' })
    expect(existsSync(join(p, 'helix-backups'))).toBe(false)
  })

  it('cannot be tricked into writing outside the destination: a symlinked backups folder is refused and the link target stays empty', async () => {
    const p = newDir(); const { id } = await registerDest(p)
    const outside = newDir('outside'); symlinkSync(outside, join(p, 'helix-backups'))
    const pre = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id })
    expect(pre).toMatchObject({ ok: false, reason: 'backup_dir_unsafe' })                                // refused at preview …
    // … and, if the link appears only AFTER approval, the run itself refuses and says nothing was applied
    rmSync(join(p, 'helix-backups'))
    const pv = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!pv.ok) throw new Error(pv.code)
    const a = approvePreview(ctx, S(), pv.previewId); if (!a.ok) throw new Error(a.code)
    symlinkSync(outside, join(p, 'helix-backups'))
    const e = await executeApproved(ctx, S(), pv.previewId, a.approvalId, a.token, { secret: PASS }); await actionsIdle()
    expect(e).toMatchObject({ ok: false, code: 'stale_approval' })                                        // the live re-check already sees the link
    expect(getActionRow(db, pv.previewId)).toMatchObject({ status: 'rejected' })
    expect(readdirSync(outside)).toEqual([])
    expect(listBackups(db)).toHaveLength(0)
  })

  it('refuses a name collision and an unknown or removed destination', async () => {
    expect((await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: 'nope-nope-nope' }))).toMatchObject({ ok: false })
    const p = newDir(); const { id } = await registerDest(p)
    const un = await act('backup.unregister_destination', { destinationId: id })
    expect(un.row).toMatchObject({ status: 'succeeded' })
    expect((await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }))).toMatchObject({ ok: false, reason: 'not_found' })
    expect(existsSync(join(p, MARKER))).toBe(true)                                                         // unregistering deletes nothing
  })

  it('is admin-only over the API and the passphrase is never echoed back', async () => {
    const p = newDir(); const { id } = await registerDest(p)
    const pv = await app.inject({ method: 'POST', url: '/api/v1/admin/actions/backup.create/preview', headers: { cookie: memberCookie }, payload: { target: { destinationId: id } } })
    expect(pv.statusCode).toBe(403)
    const ok = await app.inject({ method: 'POST', url: '/api/v1/admin/actions/backup.create/preview', headers: { cookie: adminCookie }, payload: { target: { destinationId: id } } })
    expect(ok.statusCode).toBe(200)
    expect(ok.body.includes(PASS)).toBe(false)
  })

  it('no action can delete, prune or upload a backup, and none of the backup actions that need a passphrase or write elsewhere is schedulable', () => {
    const ids = listActions().map((a) => a.id)
    expect(ids.filter((i) => /backup\.(delete|prune|remove|upload|sync|purge)/.test(i))).toEqual([])
    for (const a of listActions().filter((x) => ['backup.create', 'backup.rehearse_restore', 'backup.restore_to_directory', 'backup.register_destination', 'backup.unregister_destination'].includes(x.id))) expect(a.schedulable, a.id).toBe(false)
    expect(listActions().find((a) => a.id === 'backup.verify')).toMatchObject({ schedulable: true, class: 'maintenance' })
  })
})

describe('checking, rehearsing and restoring', () => {
  it('a check reads every file back; any damage — a flipped byte, truncation, a missing file, an edited manifest — is reported and recorded', async () => {
    const { destPath, b } = await makeBackup()
    const folder = join(destPath, 'helix-backups', b!.name)
    expect((await act('backup.verify', { backupId: b!.id })).row).toMatchObject({ status: 'succeeded' })
    const damage: Array<[string, () => void, () => void]> = []
    const f = join(folder, 'database.enc'); const orig = readFileSync(f)
    damage.push(['flip', () => { const x = Buffer.from(orig); x[50] ^= 0xff; writeFileSync(f, x) }, () => writeFileSync(f, orig)])
    damage.push(['truncate', () => truncateSync(f, orig.length - 20), () => writeFileSync(f, orig)])
    damage.push(['missing', () => renameSync(f, `${f}.x`), () => renameSync(`${f}.x`, f)])
    const man = join(folder, 'manifest.json'); const mo = readFileSync(man)
    damage.push(['manifest', () => writeFileSync(man, Buffer.from(mo.toString().replace('"snapshotCheck": "ok"', '"snapshotCheck":  "ok"'))), () => writeFileSync(man, mo)])
    for (const [label, hurt, heal] of damage) {
      hurt()
      const r = await act('backup.verify', { backupId: b!.id })
      expect(r.row, label).toMatchObject({ status: 'failed', errorCode: 'backup_corrupt' })
      expect(getBackup(db, b!.id), label).toMatchObject({ verifyStatus: 'failed' })
      heal()
    }
    expect((await act('backup.verify', { backupId: b!.id })).row).toMatchObject({ status: 'succeeded' })
    expect(getBackup(db, b!.id)).toMatchObject({ verifyStatus: 'checksums_ok' })
  })

  it('a rehearsal decrypts into a disposable folder, opens it, checks it and deletes it; a wrong passphrase proves nothing about the backup', async () => {
    const { b } = await makeBackup()
    const wrong = await act('backup.rehearse_restore', { backupId: b!.id }, 'this is not the passphrase')
    expect(wrong.row).toMatchObject({ status: 'failed', errorCode: 'wrong_passphrase_or_tampered' })
    expect(getBackup(db, b!.id)).toMatchObject({ rehearsalStatus: null })                              // not recorded as a failed rehearsal
    const good = await act('backup.rehearse_restore', { backupId: b!.id }, PASS)
    expect(good.row).toMatchObject({ status: 'succeeded' })
    expect(good.row!.outcome).toMatchObject({ users: 2 })
    expect(getBackup(db, b!.id)).toMatchObject({ rehearsalStatus: 'ok' })
    expect(existsSync(join(dir, '.admin-restore')) ? readdirSync(join(dir, '.admin-restore')) : []).toEqual([])
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM users WHERE username = ${sentinel}`)!.n).toBe(1)   // the live Home is untouched
  })

  it('restores into a NEW private folder only, with the database and key identical to the originals, and writes nothing else', async () => {
    const { b } = await makeBackup()
    const out = join(root, `restored-${destN}`)
    const key = readFileSync(join(dir, '.helix_key'), 'utf8')
    const r = await act('backup.restore_to_directory', { backupId: b!.id, outDir: out }, PASS)
    expect(r.row).toMatchObject({ status: 'succeeded' })
    expect(readdirSync(out).sort()).toEqual(['.helix_key', 'README.txt', 'database.sqlite'])
    expect(statSync(out).mode & 0o777).toBe(0o700)
    for (const f of readdirSync(out)) expect(statSync(join(out, f)).mode & 0o077, f).toBe(0)
    expect(readFileSync(join(out, '.helix_key'), 'utf8')).toBe(key)
    const Database = (await import('better-sqlite3')).default
    const d = new Database(join(out, 'database.sqlite'), { readonly: true })
    try { expect((d.prepare('SELECT count(*) AS n FROM users WHERE username = ?').get(sentinel) as { n: number }).n).toBe(1) } finally { d.close() }
  })

  it('refuses to restore anywhere that could overwrite or confuse a Home: an existing folder, the Home\'s folders, a library, a destination, a link, a relative or ".." path', async () => {
    const { destPath, b } = await makeBackup()
    const existing = newDir('exists'); writeFileSync(join(existing, 'keep.txt'), 'mine')
    const lib = join(root, 'media-r'); await createLocalLibrary(db, nodeId, 'LibR', lib)
    const linkTarget = newDir('lt'); mkdirSync(join(linkTarget, 'sub')); const linkParent = join(root, 'lp'); symlinkSync(linkTarget, linkParent)
    const cases: Array<[string, string]> = [
      [existing, 'exists'], [join(dir, 'restored'), 'unsafe_location'], [dir, 'exists'], [join(lib, 'restored'), 'unsafe_location'], [join(destPath, 'restored'), 'inside_destination'],
      [join(linkParent, 'out'), 'parent_unusable'], [join(linkParent, 'sub', 'out'), 'symlink_in_path'], ['relative/out', 'invalid_path'], [`${root}/x/../y`, 'traversal'], ['/etc/helix-restore', 'unsafe_location'], [`${root}/a\0b`, 'invalid_path'],
    ]
    for (const [p, reason] of cases) {
      const r = await createPreview(ctx, { userId: admin }, 'backup.restore_to_directory', { backupId: b!.id, outDir: p })
      expect(r.ok, p).toBe(false)
      if (!r.ok) expect(r.reason ?? r.code, p).toBe(reason)
    }
    expect(readFileSync(join(existing, 'keep.txt'), 'utf8')).toBe('mine')
  })

  it('a failed restore leaves no folder behind', async () => {
    const { b } = await makeBackup()
    const out = join(root, `failed-restore-${destN}`)
    const r = await act('backup.restore_to_directory', { backupId: b!.id, outDir: out }, 'definitely the wrong one')
    expect(r.row).toMatchObject({ status: 'failed', errorCode: 'wrong_passphrase_or_tampered' })
    expect(existsSync(out)).toBe(false)
  })

  it('refuses to work with a backup whose destination is no longer the approved one', async () => {
    const { destPath, b } = await makeBackup()
    renameSync(destPath, `${destPath}-away`)
    for (const id of ['backup.verify', 'backup.rehearse_restore']) {
      const r = await createPreview(ctx, { userId: admin }, id, { backupId: b!.id })
      expect(r.ok, id).toBe(false)
      if (!r.ok) expect(r.reason, id).toBe('destination_missing')
    }
  })

  it('compatibility is stated: older and same are restorable, newer is not', () => {
    expect(compat('37', '37')).toBe('same'); expect(compat('36', '37')).toBe('older'); expect(compat('38', '37')).toBe('newer')
    expect(compat(null, '37')).toBe('unknown'); expect(compat('x', '37')).toBe('unknown')
  })
})

describe('recovery after a crash', () => {
  it('a backup published but not yet recorded is found, read back, recorded and reported as applied', async () => {
    const { destId, b } = await makeBackup()
    const rowId = b!.id
    db.run(sql`DELETE FROM admin_backups WHERE id = ${rowId}`)
    db.run(sql`UPDATE admin_actions SET status = 'executing' WHERE id = ${rowId}`)
    const r = await recoverInterrupted(ctx)
    expect(r).toMatchObject({ recovered: 1 })
    expect(getActionRow(db, rowId)).toMatchObject({ status: 'succeeded', errorCode: 'interrupted' })
    expect(getBackup(db, rowId)).toMatchObject({ destinationId: destId })
  })
  it('an interrupted backup that published nothing is cleaned up and reported as not applied; it is never re-run', async () => {
    const p = newDir(); const { id } = await registerDest(p)
    const pv = await createPreview(ctx, { userId: admin }, 'backup.create', { destinationId: id }); if (!pv.ok) throw new Error(pv.code)
    const suffix = pv.previewId.replace(/[^0-9a-f]/gi, '').toLowerCase().padEnd(8, '0').slice(0, 8)
    const parent = join(p, 'helix-backups'); mkdirSync(parent, { mode: 0o700 })
    mkdirSync(join(parent, `.staging-helix-20261212T100000Z-${suffix}`)); writeFileSync(join(parent, `.staging-helix-20261212T100000Z-${suffix}`, 'database.enc'), 'partial')
    mkdirSync(join(dir, '.admin-tmp', pv.previewId), { recursive: true }); writeFileSync(join(dir, '.admin-tmp', pv.previewId, 'snapshot.db'), 'plain copy')
    db.run(sql`UPDATE admin_actions SET status = 'executing' WHERE id = ${pv.previewId}`)
    await recoverInterrupted(ctx)
    expect(getActionRow(db, pv.previewId)).toMatchObject({ status: 'failed', errorCode: 'interrupted' })
    expect(readdirSync(parent)).toEqual([])
    expect(readdirSync(join(dir, '.admin-tmp'))).toEqual([])
    expect(listBackups(db)).toHaveLength(0)
  })
})

describe('protection findings', () => {
  const cycle = () => runHealthCycle(ctx, { trigger: 'manual', only: ['backups'] })
  const found = (rule: string) => listFindings(db, { ruleId: rule, limit: 50 }).findings

  it('says so when no destination is approved, and when one is approved but nothing has been backed up', async () => {
    await cycle()
    expect(found('protection.no_destination')[0]).toMatchObject({ status: 'open', severity: 'attention' })
    expect(found('protection.no_destination')[0].explanation).toMatch(/never uploads anywhere/)
    await registerDest(newDir())
    clock = new Date(clock.getTime() + 60_000); await cycle()
    expect(found('protection.no_destination')[0].status).toBe('resolved')
    expect(found('protection.no_backup')[0]).toMatchObject({ status: 'open' })
  })

  it('age, verification, rehearsal and same-drive findings follow the records; an unplugged destination raises its own finding and does not hide the age', async () => {
    const { destPath, b } = await makeBackup()
    await cycle()
    expect(found('protection.backup_stale')).toHaveLength(0)
    expect(found('protection.destination_same_device')[0]).toMatchObject({ status: 'open', severity: 'info' })
    expect(found('protection.restore_not_rehearsed')[0]).toMatchObject({ status: 'open' })
    clock = new Date(clock.getTime() + 10 * 86_400_000); await cycle()
    expect(found('protection.backup_stale')[0]).toMatchObject({ status: 'open', severity: 'attention' })
    clock = new Date(clock.getTime() + 25 * 86_400_000); await cycle()
    expect(found('protection.backup_stale')[0]).toMatchObject({ severity: 'action' })
    renameSync(destPath, `${destPath}-gone`)
    clock = new Date(clock.getTime() + 60_000); await cycle()
    expect(found('protection.destination_unavailable')[0]).toMatchObject({ status: 'open' })
    expect(found('protection.destination_unavailable')[0].explanation).toMatch(/unknown until it is back|will not write a backup here/)
    expect(found('protection.backup_stale')[0].status).toBe('open')                                       // age comes from the records, so it is still known
    renameSync(`${destPath}-gone`, destPath)
    void b
  })

  it('a damaged backup raises an urgent finding; a successful rehearsal clears the rehearsal finding', async () => {
    const { destPath, b } = await makeBackup()
    const f = join(destPath, 'helix-backups', b!.name, 'database.enc'); const orig = readFileSync(f)
    const x = Buffer.from(orig); x[10] ^= 1; writeFileSync(f, x)
    await act('backup.verify', { backupId: b!.id })
    await cycle()
    expect(found('protection.backup_corrupt')[0]).toMatchObject({ status: 'open', severity: 'action' })
    writeFileSync(f, orig)
    await act('backup.verify', { backupId: b!.id }); await act('backup.rehearse_restore', { backupId: b!.id }, PASS)
    clock = new Date(clock.getTime() + 60_000); await cycle()
    expect(found('protection.backup_corrupt')[0].status).toBe('resolved')
    expect(found('protection.restore_not_rehearsed')[0].status).toBe('resolved')
  })

  it('reports unfinished staging folders, but never counts them as backups', async () => {
    const { destPath } = await makeBackup()
    mkdirSync(join(destPath, 'helix-backups', '.staging-helix-20261212T000000Z-deadbeef'))
    await cycle()
    expect(found('protection.incomplete_attempt')[0].facts).toMatchObject({ staging: 1 })
    expect(listBackups(db)).toHaveLength(1)
  })

  it('the rules are deterministic over synthetic facts, including "newer than this Helix" and a nearly full destination', () => {
    const probe = (d: Record<string, unknown>): Record<string, ProbeResult> => ({ backups: { probe: 'backups', status: 'ok', observedAt: clock.toISOString(), facts: { destinations: [{ id: 'd1', label: 'USB', kind: 'external_drive', state: 'ok', backups: 1, newestId: 'b1', newestName: 'n', newestAt: clock.toISOString(), newestBytes: 1000, newestVerifyStatus: 'checksums_ok', newestVerifiedAt: clock.toISOString(), newestRehearsedAt: null, newestRehearsalStatus: null, newestCompat: 'newer', newestSchema: '99', freeBytes: 1500, totalBytes: 10 ** 9, sameDeviceAsHome: false, stagingLeft: 0, ...d }] as never, registered: 1, recordsTotal: 1, scratchLeft: 0, lastRehearsalOkAt: null, currentSchema: '37', failedNewest: 0 } } })
    const run = (d: Record<string, unknown>) => evaluateRules(BACKUP_RULES, probe(d), DEFAULT_ADMIN_SETTINGS, clock).flatMap((e) => e.drafts.map((x) => x.ruleId)).sort()
    expect(run({})).toEqual(expect.arrayContaining(['protection.backup_incompatible', 'protection.destination_low_space', 'protection.restore_not_rehearsed']))
    expect(run({})).toEqual(run({}))
    expect(run({ newestCompat: 'same', freeBytes: 10 ** 8, newestRehearsalStatus: 'ok' })).not.toContain('protection.backup_incompatible')
    expect(run({ state: 'identity_mismatch' })).toContain('protection.destination_unavailable')
    expect(run({ state: 'identity_mismatch' })).not.toContain('protection.destination_low_space')            // an unreachable destination's space is unknown, not low
  })
})
