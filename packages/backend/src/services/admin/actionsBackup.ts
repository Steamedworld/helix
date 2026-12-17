import { chmodSync, lstatSync, mkdirSync, openSync, closeSync, renameSync, rmSync, statSync, writeSync, writeFileSync, constants as fsc, existsSync, realpathSync, readdirSync } from 'fs'
import { basename, dirname, isAbsolute, join, normalize, sep } from 'path'
import { randomUUID } from 'crypto'
import Database from 'better-sqlite3'
import { sql } from 'drizzle-orm'
import { NotApplied, registerAction, type ActionDef, type RunHandle } from './actions'
import { BACKUP_DIR, MARKER, backupDirProblem, checkDestination, childPath, ensureBackupDir, getDestination, inspectCandidate, listDestinations, readMarker, unsafeLocation, writeMarker, type DestCheck } from './backupDest'
import { CHUNK, CryptoError, FORMAT, KDF, MIN_PASSPHRASE, decryptFile, deriveMaster, encryptFile, fileKey, macKey, manifestMac, newSalt, verifyManifestMac, type Hooks, type Manifest } from './backupCrypto'
import { appRevision, backupFolder, compat, currentSchemaRevision, fsyncDir, getBackup, readManifestFile, verifyChecksums } from './backupStore'
import { DATA_CLASSES } from './dataClasses'
import { dbSizes, rawClient } from './sqlite'
import { boundJson, hashOf, safeText, sha256 } from './text'
import type { AdminContext, FactValue } from './types'
import { mountPointOf } from './probesStorage'

/**
 * IX-D backup and recovery actions. Every one of them goes through preview → approval → execution:
 *   backup.register_destination / backup.unregister_destination   which folders may ever receive a backup
 *   backup.create                  consistent database snapshot → encrypted container → staged, atomically published
 *   backup.verify                  read every file back and compare it with the manifest (no passphrase)
 *   backup.rehearse_restore        decrypt into a disposable folder, open it, check it, delete it (passphrase)
 *   backup.restore_to_directory    decrypt into a NEW empty folder that is not this Home's (passphrase). Never overwrites a Home.
 * Nothing here deletes or prunes a backup, uploads anything, or runs on a schedule (create and restore are never schedulable).
 */

const MIB = 1024 * 1024
const HEADROOM = 64 * MIB
const FIXED_KEY_FILE = '.helix_key'
const TMP = '.admin-tmp'
const RESTORE = '.admin-restore'

const pass = (s: string): string | null => {
  const p = s.normalize('NFKC')
  if (p.length < MIN_PASSPHRASE) return `The passphrase must be at least ${MIN_PASSPHRASE} characters.`
  if (p.length > 256) return 'The passphrase is too long (256 characters at most).'
  if (new Set(p).size < 5) return 'The passphrase is too repetitive.'
  return null
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const hooks = (ctx: AdminContext, h: RunHandle): Hooks => ({ signal: h.signal, yieldNow: async () => { await new Promise<void>((r) => setImmediate(r)); if (ctx.busy?.()) await sleep(25) } })
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')   // 20261212T100000Z
const uuidLike = /^[A-Za-z0-9_-]{8,64}$/
const none = (raw: unknown) => (raw === undefined || raw === null || (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw as object).length === 0))

/** A private scratch folder inside the Home's own data folder, created 0700. */
function privateDir(ctx: AdminContext, root: string, id: string): string {
  const base = join(ctx.dataDir, root)
  try { const l = lstatSync(base); if (l.isSymbolicLink() || !l.isDirectory()) throw new Error('scratch_unsafe') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') mkdirSync(base, { mode: 0o700 }); else if ((e as Error).message === 'scratch_unsafe') throw e }
  chmodSync(base, 0o700)
  const d = childPath(base, id)
  mkdirSync(d, { mode: 0o700 })
  return d
}
const removeTree = (p: string) => { try { rmSync(p, { recursive: true, force: true }) } catch { /* best effort: a leftover scratch folder is reported by the probe */ } }

export function inspectSqlite(path: string): { ok: boolean; tables: number; counts: Record<string, number> } {
  const d = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const q = d.pragma('quick_check') as Array<{ quick_check: string }>
    const ok = q.length === 1 && q[0].quick_check === 'ok'
    const tables = (d.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'`).get() as { n: number }).n
    const counts: Record<string, number> = {}
    for (const t of ['users', 'libraries', 'media_items', 'nodes']) { try { counts[t] = (d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n } catch { /* table absent in this snapshot */ } }
    return { ok: ok && tables > 0, tables, counts }
  } finally {
    d.close()
    // Opening a WAL-mode copy read-only can leave -wal/-shm files beside it. They are ours: remove them so nothing but the copy remains.
    for (const x of ['-wal', '-shm']) { try { rmSync(path + x, { force: true }) } catch { /* nothing to remove */ } }
  }
}

const keyFilePath = (ctx: AdminContext) => join(ctx.dataDir, FIXED_KEY_FILE)
const keyFileExists = (ctx: AdminContext): boolean => { try { const l = lstatSync(keyFilePath(ctx)); return l.isFile() && !l.isSymbolicLink() } catch { return false } }

// ---- destinations ---------------------------------------------------------------------------------------------------

interface RegTarget { path: string; kind: 'local_dir' | 'external_drive'; label: string }
const registerDestination: ActionDef<RegTarget> = {
  id: 'backup.register_destination', version: 1, title: 'Approve a folder or drive for backups', class: 'maintenance', schedulable: false, jobClass: 'backup.destination', lockGroup: 'backup',
  parseTarget(raw) {
    const r = (raw ?? {}) as Partial<RegTarget>
    if (typeof r.path !== 'string') return { ok: false, message: 'A folder path is required' }
    if (r.kind !== 'local_dir' && r.kind !== 'external_drive') return { ok: false, message: 'Say whether this is a local folder or an attached external drive' }
    const label = safeText(r.label ?? '', 60).trim()
    if (!label) return { ok: false, message: 'A label is required' }
    return { ok: true, targetId: `dest:${sha256(r.path).slice(0, 16)}`, target: { path: r.path, kind: r.kind, label } }
  },
  preview(ctx, t) {
    const c = inspectCandidate(t.path, ctx)
    if (!c.ok) return { refuse: { code: c.code, message: c.message } }
    if (ctx.db.get(sql`SELECT 1 FROM admin_backup_destinations WHERE path = ${c.real} AND removed_at IS NULL`)) return { refuse: { code: 'already_registered', message: 'That folder is already an approved destination.' } }
    let dataDev = ''
    try { dataDev = String(statSync(ctx.dataDir).dev) } catch { /* unknown */ }
    if (t.kind === 'external_drive') {
      if (!c.mountPoint || c.mountPoint === sep) return { refuse: { code: 'not_external', message: 'That folder is not on its own mounted drive. Choose a folder on the attached drive, or register it as a local folder.' } }
      if (c.dev === dataDev) return { refuse: { code: 'not_external', message: 'That folder is on the same storage device as the Home, so it is not an external drive.' } }
    }
    const marker = c.hasMarker ? readMarker(c.real) : null
    if (c.hasMarker && !marker) return { refuse: { code: 'marker_unreadable', message: 'The folder holds a Helix identity file that cannot be read. Nothing was changed.' } }
    if (marker && marker.nodeId !== ctx.localNodeId) return { refuse: { code: 'belongs_to_another_home', message: 'This folder was set up as a backup destination by a different Home. Helix will not take it over.' } }
    const others = c.entries.filter((e) => e !== MARKER && !e.startsWith(`${MARKER}.`))
    if (!marker && others.length > 0) return { refuse: { code: 'not_empty', message: 'The folder is not empty. Choose an empty folder, so Helix never mixes backups with other files.' } }
    if (marker && others.some((e) => e !== BACKUP_DIR)) return { refuse: { code: 'not_empty', message: 'The folder holds other files besides backups. Helix will not use it.' } }
    const fs = ctx.statfs?.(c.real) ?? null
    return {
      effects: [marker ? 'Take over this folder again as a backup destination (it already carries this Home\'s identity file)' : `Write a small identity file (${MARKER}) into the folder, readable only by the Home's account`, `Allow backups to be written into "${BACKUP_DIR}" inside it, and only there`],
      sideEffects: ['Before every backup Helix checks that the folder is still the same folder on the same device; if a different drive appears at that path, or the drive is gone, the backup does not start', t.kind === 'local_dir' && c.dev === dataDev ? 'This folder is on the same storage device as the Home, so it will NOT protect against that device failing' : 'Nothing else is written'],
      resourceCost: 'Negligible', recovery: ['Removing the approval later does not delete anything in the folder'], irreversible: false,
      fingerprint: hashOf({ real: c.real, dev: c.dev, kind: t.kind, marker: marker?.markerId ?? null, entries: others.length }),
      affected: [{ folder: c.real, kind: t.kind, label: t.label, device: c.dev, mountPoint: c.mountPoint }], affectedCount: 1,
      info: { freeBytes: fs?.avail ?? null, sameDeviceAsHome: c.dev === dataDev },
    }
  },
  async run(ctx, t, h) {
    const c = inspectCandidate(t.path, ctx)
    if (!c.ok) throw new NotApplied(c.code)
    let marker = c.hasMarker ? readMarker(c.real) : null
    if (!marker) {
      try { marker = writeMarker(c.real, ctx.localNodeId, ctx.now()) } catch { throw new NotApplied('marker_write_failed') }
    }
    const id = randomUUID()
    ctx.db.run(sql`INSERT INTO admin_backup_destinations (id, label, kind, path, marker_id, device_id, mount_point, registered_by, registered_at, last_checked_at, last_status)
      VALUES (${id}, ${t.label}, ${t.kind}, ${c.real}, ${marker.markerId}, ${c.dev}, ${c.mountPoint}, ${h.actorUserId ?? 'unknown'}, ${ctx.now().toISOString()}, ${ctx.now().toISOString()}, 'ok')`)
    return { destinationId: id, folder: c.real }
  },
  async verify(ctx, _t, o): Promise<{ ok: boolean; detail: Record<string, FactValue> }> {
    const d = typeof o.destinationId === 'string' ? getDestination(ctx.db, o.destinationId) : null
    if (!d) return { ok: false, detail: { recorded: false } }
    const chk = checkDestination(d, ctx)
    return { ok: chk.ok, detail: { identityConfirmed: chk.ok, state: chk.ok ? 'ok' : chk.state } }
  },
  async recover() { return 'unknown' },
}

const unregisterDestination: ActionDef<{ destinationId: string }> = {
  id: 'backup.unregister_destination', version: 1, title: 'Stop using a backup destination', class: 'maintenance', schedulable: false, jobClass: 'backup.destination', lockGroup: 'backup',
  parseTarget(raw) {
    const id = (raw as { destinationId?: unknown } | null)?.destinationId
    return typeof id === 'string' && uuidLike.test(id) ? { ok: true, targetId: `dest:${id}`, target: { destinationId: id } } : { ok: false, message: 'A destination id is required' }
  },
  preview(ctx, t) {
    const d = getDestination(ctx.db, t.destinationId)
    if (!d) return { refuse: { code: 'not_found', message: 'That destination is not registered.' } }
    const n = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_backups WHERE destination_id = ${d.id}`)?.n ?? 0
    return {
      effects: [`Stop using "${safeText(d.label, 60)}" for backups`], sideEffects: ['Backups already in the folder stay exactly where they are. Helix never deletes backups or the identity file.', `${n} backup record${n === 1 ? '' : 's'} stay in the list but no longer count as protection`],
      resourceCost: 'Negligible', recovery: ['Register the same folder again; its identity file is still there'], irreversible: false,
      fingerprint: hashOf({ id: d.id, path: d.path, records: n }), affected: [{ label: safeText(d.label, 60), folder: d.path }], affectedCount: 1,
    }
  },
  async run(ctx, t) { ctx.db.run(sql`UPDATE admin_backup_destinations SET removed_at = ${ctx.now().toISOString()} WHERE id = ${t.destinationId} AND removed_at IS NULL`); return { destinationId: t.destinationId } },
  async verify(ctx, t) { return { ok: !getDestination(ctx.db, t.destinationId), detail: {} } },
}

// ---- backup.create --------------------------------------------------------------------------------------------------

const destTarget = (raw: unknown) => {
  const id = (raw as { destinationId?: unknown } | null)?.destinationId
  return typeof id === 'string' && uuidLike.test(id) ? { ok: true as const, targetId: `dest:${id}`, target: { destinationId: id } } : { ok: false as const, message: 'A destination id is required' }
}
const sizes = (ctx: AdminContext) => { const s = dbSizes(ctx.db); return { db: (s.dbBytes ?? 0) + (s.walBytes ?? 0), key: keyFileExists(ctx) ? 256 : 0 } }
const needFor = (bytes: number) => Math.ceil(bytes * 1.1) + HEADROOM

const backupCreate: ActionDef<{ destinationId: string }> = {
  id: 'backup.create', version: 1, title: 'Create an encrypted backup', class: 'maintenance', schedulable: false, jobClass: 'backup.create', lockGroup: 'backup', needsSecret: true,
  parseTarget: destTarget,
  validateSecret: pass,
  preview(ctx, t) {
    const d = getDestination(ctx.db, t.destinationId)
    if (!d) return { refuse: { code: 'not_found', message: 'That destination is not registered.' } }
    const chk = checkDestination(d, ctx)
    if (!chk.ok) return { refuse: { code: `destination_${chk.state}`, message: `${chk.reason} No backup was started.` } }
    const unsafeDir = backupDirProblem(chk)
    if (unsafeDir) return { refuse: { code: unsafeDir, message: `The "${BACKUP_DIR}" folder inside the destination is not a plain folder on the same drive (it may be a link). No backup was started.` } }
    const s = sizes(ctx)
    const destFree = ctx.statfs?.(chk.real)?.avail ?? null
    const homeFree = ctx.statfs?.(ctx.dataDir)?.avail ?? null
    if (destFree === null) return { refuse: { code: 'space_unknown', message: 'The free space at the destination could not be measured, so a backup will not start.' } }
    if (destFree < needFor(s.db + s.key)) return { refuse: { code: 'insufficient_space_destination', message: 'The destination does not have enough free space for this backup.' } }
    if (homeFree !== null && homeFree < needFor(s.db)) return { refuse: { code: 'insufficient_space_home', message: 'The Home\'s own storage cannot hold the temporary snapshot this backup needs.' } }
    const key = keyFileExists(ctx)
    return {
      effects: [`Take a consistent snapshot of the Home database`, `Encrypt it${key ? ' together with the credential encryption key' : ''} with the passphrase you type at the next step`, `Write it into "${BACKUP_DIR}" on "${safeText(d.label, 60)}", staged first and published in one step, so a half-written backup is never listed as a backup`],
      sideEffects: ['A temporary, private copy of the database is made on the Home\'s own storage and removed when the backup ends (or fails)', 'Media files are NOT included: they are never copied. Conversion and metadata caches are not included either; they can be rebuilt', key ? 'The backup contains everything needed to open this Home\'s saved credentials; keep the passphrase safe' : 'The credential encryption key comes from an environment variable on this machine, so it is not in the backup: keep it separately or saved credentials cannot be decrypted after a restore', 'Helix does not store the passphrase. If it is lost, the backup cannot be opened by anyone'],
      resourceCost: 'One read of the database and one write at the destination; it slows down while someone is watching something', recovery: ['A failed or cancelled backup leaves nothing behind that looks like a backup', 'Helix never deletes backups: remove an unwanted one yourself'], irreversible: false,
      fingerprint: hashOf({ dest: d.id, real: chk.real, dev: chk.dev, marker: chk.markerId, schema: currentSchemaRevision(ctx.db) }),
      affected: [{ destination: safeText(d.label, 60), folder: chk.real }], affectedCount: 1,
      info: { databaseBytes: s.db, estimatedBytes: needFor(s.db + s.key) - HEADROOM, destinationFreeBytes: destFree, homeFreeBytes: homeFree, keyIncluded: key, sameDeviceAsHome: String(statSync(ctx.dataDir).dev) === chk.dev },
    }
  },
  async run(ctx, t, h) {
    const secret = h.secret
    if (!secret || pass(secret)) throw new NotApplied('passphrase_invalid')
    const d = getDestination(ctx.db, t.destinationId)
    if (!d) throw new NotApplied('destination_gone')
    const chk = checkDestination(d, ctx)
    if (!chk.ok) throw new NotApplied(`destination_${chk.state}`)
    const s = sizes(ctx)
    const destFree = ctx.statfs?.(chk.real)?.avail ?? null
    if (destFree === null || destFree < needFor(s.db + s.key)) throw new NotApplied('insufficient_space')
    const backupId = h.actionRowId
    const name = `helix-${stamp(ctx.now())}-${backupId.replace(/[^0-9a-f]/gi, '').toLowerCase().padEnd(8, '0').slice(0, 8)}`
    let parent: string
    try { parent = ensureBackupDir(chk) } catch { throw new NotApplied('backup_dir_unsafe') }
    const finalDir = childPath(parent, name)
    const stagingDir = childPath(parent, `.staging-${name}`)
    if (existsSync(finalDir) || existsSync(stagingDir)) throw new NotApplied('name_in_use')
    const scratch = privateDir(ctx, TMP, backupId)
    const hk = hooks(ctx, h)
    let published = false
    try {
      // 1. consistent snapshot, on the Home's own storage
      const snap = join(scratch, 'snapshot.db')
      try {
        await rawClient(ctx.db).backup(snap, { progress: () => { if (h.signal.aborted) throw new CryptoError('cancelled'); return 200 } })
      } catch (e) { if (e instanceof CryptoError || h.signal.aborted) throw new NotApplied('cancelled'); throw new NotApplied('snapshot_failed') }
      const check = inspectSqlite(snap)
      if (!check.ok) throw new NotApplied('snapshot_check_failed')   // the live database itself failed its integrity check: nothing is published
      // 2. encrypt into a staging folder at the destination
      mkdirSync(stagingDir, { mode: 0o700 })
      const salt = newSalt()
      const master = deriveMaster(secret, salt)
      const files: Manifest['files'] = []
      const db = await encryptFile(snap, join(stagingDir, 'database.enc'), fileKey(master, salt, 'database'), 'database', hk)
      files.push({ label: 'database', file: 'database.enc', ...db })
      let keyIncluded = false
      if (keyFileExists(ctx)) {
        const k = await encryptFile(keyFilePath(ctx), join(stagingDir, 'key.enc'), fileKey(master, salt, 'key'), 'key', hk)
        files.push({ label: 'key', file: 'key.enc', ...k }); keyIncluded = true
      }
      // 3. manifest (with a MAC), then publish in one step
      const manifest: Manifest = {
        format: FORMAT, backupId, name, createdAt: ctx.now().toISOString(), appRevision: appRevision(), schemaRevision: currentSchemaRevision(ctx.db), nodeId: ctx.localNodeId,
        kdf: { alg: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, salt: salt.toString('base64') }, chunkSize: CHUNK, files,
        classes: {
          authoritative: DATA_CLASSES.filter((c) => c.kind === 'authoritative' && c.backup !== 'outside_backup' && (c.id !== 'home.encryption_key' || keyIncluded)).map((c) => c.id),
          derivedInSnapshot: DATA_CLASSES.filter((c) => c.kind === 'derived' && c.location === 'database').map((c) => c.id),
          excluded: DATA_CLASSES.filter((c) => c.backup === 'exclude' || c.backup === 'outside_backup' || (c.id === 'home.encryption_key' && !keyIncluded)).map((c) => c.id),
        },
        snapshotCheck: 'ok',
      }
      manifest.mac = manifestMac(manifest, macKey(master, salt))
      const text = JSON.stringify(manifest, null, 2)
      const mfd = openSync(join(stagingDir, 'manifest.json'), fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | (fsc.O_NOFOLLOW ?? 0), 0o600)
      try { writeSync(mfd, text) } finally { closeSync(mfd) }
      fsyncDir(stagingDir)
      if (h.signal.aborted) throw new NotApplied('cancelled')
      renameSync(stagingDir, finalDir)       // atomic: before this line there is no backup, after it there is a complete one
      published = true
      fsyncDir(parent)
      const size = files.reduce((a, f) => a + f.cipherSize, 0) + Buffer.byteLength(text)
      ctx.db.run(sql`INSERT INTO admin_backups (id, destination_id, name, created_at, size_bytes, schema_revision, app_revision, manifest_sha256, created_by)
        VALUES (${backupId}, ${d.id}, ${name}, ${manifest.createdAt}, ${size}, ${manifest.schemaRevision}, ${manifest.appRevision}, ${sha256(text)}, ${h.actorUserId})`)
      return { backupId, name, bytes: size, destinationId: d.id, schemaRevision: manifest.schemaRevision, keyIncluded }
    } catch (e) {
      if (!published) removeTree(stagingDir)
      if (e instanceof NotApplied) throw e
      if (e instanceof CryptoError) throw new NotApplied(e.code === 'cancelled' ? 'cancelled' : 'encryption_failed')
      throw e
    } finally { removeTree(scratch) }
  },
  async verify(ctx, t, o): Promise<{ ok: boolean; detail: Record<string, FactValue> }> {
    const rec = typeof o.backupId === 'string' ? getBackup(ctx.db, o.backupId) : null
    const d = getDestination(ctx.db, t.destinationId)
    if (!rec || !d) return { ok: false, detail: { recorded: !!rec } }
    const chk = checkDestination(d, ctx)
    if (!chk.ok) return { ok: false, detail: { destination: chk.state } }
    const dir = backupFolder(chk, rec.name)
    const m = readManifestFile(dir)
    if (!m || m.sha256 !== rec.manifestSha256) return { ok: false, detail: { manifest: m ? 'differs' : 'unreadable' } }
    const r = await verifyChecksums(dir, m.manifest)
    ctx.db.run(sql`UPDATE admin_backups SET verified_at = ${ctx.now().toISOString()}, verify_status = ${r.ok ? 'checksums_ok' : 'failed'}, verify_detail_json = ${boundJson({ files: r.files, bytes: r.bytes, failures: r.failures, at: 'creation' }, 1000)} WHERE id = ${rec.id}`)
    return { ok: r.ok, detail: { files: r.files, bytes: r.bytes, readBack: true } }
  },
  async recover(ctx, t, rowId) {
    // A crash can leave: scratch data, a staging folder, or a published backup whose record was never written.
    removeTree(join(ctx.dataDir, TMP, rowId))
    const d = getDestination(ctx.db, t.destinationId)
    if (!d) return 'unknown'
    const chk = checkDestination(d, ctx)
    if (!chk.ok) return 'unknown'
    let parent: string
    try { parent = ensureBackupDir(chk) } catch { return 'unknown' }
    let names: string[] = []
    try { names = readdirSync(parent).slice(0, 500) } catch { return 'unknown' }
    for (const n of names) {
      if (n.startsWith('.staging-') && n.endsWith(rowId.replace(/[^0-9a-f]/gi, '').toLowerCase().padEnd(8, '0').slice(0, 8))) removeTree(childPath(parent, n))
    }
    for (const n of names) {
      if (n.startsWith('.')) continue
      const m = readManifestFile(childPath(parent, n))
      if (!m || m.manifest.backupId !== rowId) continue
      const r = await verifyChecksums(childPath(parent, n), m.manifest)
      if (!r.ok) return 'unknown'
      if (!getBackup(ctx.db, rowId)) {
        const size = m.manifest.files.reduce((a, f) => a + f.cipherSize, 0)
        ctx.db.run(sql`INSERT INTO admin_backups (id, destination_id, name, created_at, size_bytes, schema_revision, app_revision, manifest_sha256, created_by) VALUES (${rowId}, ${d.id}, ${n}, ${m.manifest.createdAt}, ${size}, ${m.manifest.schemaRevision}, ${m.manifest.appRevision}, ${m.sha256}, NULL)`)
      }
      return 'applied'
    }
    return 'not_applied'
  },
}

// ---- backup.verify ----------------------------------------------------------------------------------------------------

const backupTarget = (raw: unknown) => {
  const id = (raw as { backupId?: unknown } | null)?.backupId
  return typeof id === 'string' && uuidLike.test(id) ? { ok: true as const, targetId: `backup:${id}`, target: { backupId: id } } : { ok: false as const, message: 'A backup id is required' }
}
function locate(ctx: AdminContext, backupId: string): { ok: true; rec: NonNullable<ReturnType<typeof getBackup>>; chk: Extract<DestCheck, { ok: true }>; dir: string } | { ok: false; code: string; message: string } {
  const rec = getBackup(ctx.db, backupId)
  if (!rec) return { ok: false, code: 'not_found', message: 'That backup is not in the list.' }
  const d = getDestination(ctx.db, rec.destinationId)
  if (!d) return { ok: false, code: 'destination_unregistered', message: 'That backup\'s destination is no longer approved.' }
  const chk = checkDestination(d, ctx)
  if (!chk.ok) return { ok: false, code: `destination_${chk.state}`, message: chk.reason }
  return { ok: true, rec, chk, dir: backupFolder(chk, rec.name) }
}

const backupVerify: ActionDef<{ backupId: string }> = {
  id: 'backup.verify', version: 1, title: 'Check a backup\'s files', class: 'maintenance', schedulable: true, jobClass: 'backup.verify', lockGroup: 'backup',
  parseTarget: backupTarget,
  preview(ctx, t) {
    const l = locate(ctx, t.backupId)
    if (!l.ok) return { refuse: { code: l.code, message: l.message } }
    return {
      effects: ['Read every file of the backup and compare its size and SHA-256 with the manifest', 'Record the result against the backup'],
      sideEffects: ['Reads the whole backup once; this does not need the passphrase and does not prove the backup can be decrypted (a restore rehearsal does)'],
      resourceCost: `Reads about ${Math.round(l.rec.sizeBytes / MIB)} MiB from the destination`, recovery: [], irreversible: false,
      fingerprint: hashOf({ id: l.rec.id, manifest: l.rec.manifestSha256, dev: l.chk.dev }), affected: [{ backup: l.rec.name, createdAt: l.rec.createdAt }], affectedCount: 1,
    }
  },
  async run(ctx, t, h) {
    const l = locate(ctx, t.backupId)
    if (!l.ok) throw new NotApplied(l.code)
    const m = readManifestFile(l.dir)
    const now = ctx.now().toISOString()
    if (!m || m.sha256 !== l.rec.manifestSha256) {
      ctx.db.run(sql`UPDATE admin_backups SET verified_at = ${now}, verify_status = 'failed', verify_detail_json = ${boundJson({ failures: [m ? 'manifest_differs' : 'manifest_unreadable'] }, 1000)} WHERE id = ${l.rec.id}`)
      throw new NotApplied('backup_corrupt')
    }
    const r = await verifyChecksums(l.dir, m.manifest, hooks(ctx, h))
    ctx.db.run(sql`UPDATE admin_backups SET verified_at = ${now}, verify_status = ${r.ok ? 'checksums_ok' : 'failed'}, verify_detail_json = ${boundJson({ files: r.files, bytes: r.bytes, failures: r.failures }, 1000)} WHERE id = ${l.rec.id}`)
    if (!r.ok) throw new NotApplied('backup_corrupt')
    return { files: r.files, bytes: r.bytes }
  },
  async verify(ctx, t) { const b = getBackup(ctx.db, t.backupId); return { ok: b?.verifyStatus === 'checksums_ok', detail: { status: b?.verifyStatus ?? null } } },
}

// ---- backup.rehearse_restore / backup.restore_to_directory -------------------------------------------------------------

/** Decrypt a backup's files into `outDir` (a NEW folder). Checks the manifest MAC, every chunk tag and every plaintext hash. */
async function decryptBackup(ctx: AdminContext, h: RunHandle, rec: { id: string; manifestSha256: string }, dir: string, outDir: string, writeKey: boolean): Promise<{ manifest: Manifest; db: string; key: string | null }> {
  const secret = h.secret
  if (!secret || pass(secret)) throw new NotApplied('passphrase_invalid')
  const m = readManifestFile(dir)
  if (!m || m.sha256 !== rec.manifestSha256) throw new NotApplied('backup_corrupt')
  const cs = await verifyChecksums(dir, m.manifest, hooks(ctx, h))
  if (!cs.ok) throw new NotApplied('backup_corrupt')
  const salt = Buffer.from(m.manifest.kdf.salt, 'base64')
  const master = deriveMaster(secret, salt, m.manifest.kdf)
  if (!verifyManifestMac(m.manifest, macKey(master, salt))) throw new NotApplied('wrong_passphrase_or_tampered')
  const out: { db: string; key: string | null } = { db: join(outDir, 'database.sqlite'), key: null }
  try {
    for (const f of m.manifest.files) {
      const dest = f.label === 'database' ? out.db : f.label === 'key' && writeKey ? join(outDir, FIXED_KEY_FILE) : null
      const r = await decryptFile(join(dir, f.file), dest, fileKey(master, salt, f.label), f.label, hooks(ctx, h))
      if (r.plainSize !== f.plainSize || r.plainSha256 !== f.plainSha256) throw new NotApplied('restored_content_differs')
      if (f.label === 'key' && dest) out.key = dest
    }
  } catch (e) {
    if (e instanceof CryptoError) throw new NotApplied(e.code === 'cancelled' ? 'cancelled' : 'wrong_passphrase_or_tampered')
    throw e
  }
  return { manifest: m.manifest, ...out }
}

const restorePreviewBase = (ctx: AdminContext, backupId: string) => {
  const l = locate(ctx, backupId)
  if (!l.ok) return { ok: false, refuse: { code: l.code, message: l.message } } as const
  const m = readManifestFile(l.dir)
  if (!m || m.sha256 !== l.rec.manifestSha256) return { ok: false, refuse: { code: 'backup_corrupt', message: 'The backup\'s manifest is missing or has changed since it was recorded. Run a check on it.' } } as const
  const cur = currentSchemaRevision(ctx.db)
  const c = compat(m.manifest.schemaRevision, cur)
  if (c === 'newer') return { ok: false, refuse: { code: 'backup_newer_than_app', message: 'This backup was made by a newer version of Helix than the one running here, so this version cannot open it.' } } as const
  const plain = m.manifest.files.reduce((a, f) => a + f.plainSize, 0)
  return { ok: true, l, m, compat: c, plain } as const
}

const rehearse: ActionDef<{ backupId: string }> = {
  id: 'backup.rehearse_restore', version: 1, title: 'Rehearse restoring a backup', class: 'maintenance', schedulable: false, jobClass: 'restore.rehearsal', lockGroup: 'backup', needsSecret: true,
  parseTarget: backupTarget, validateSecret: pass,
  preview(ctx, t) {
    const b = restorePreviewBase(ctx, t.backupId)
    if (!b.ok) return { refuse: b.refuse }
    const free = ctx.statfs?.(ctx.dataDir)?.avail ?? null
    if (free === null || free < needFor(b.plain)) return { refuse: { code: 'insufficient_space_home', message: 'There is not enough free space on the Home\'s storage for a disposable test copy.' } }
    return {
      effects: ['Decrypt the backup into a disposable folder inside the Home\'s private scratch area', 'Open the copy read-only, run the database integrity check and count its main tables', 'Delete the disposable copy and record the result'],
      sideEffects: ['The live Home is never touched and the copy is never started as a Home', 'The passphrase is used once and not stored'],
      resourceCost: `A temporary copy of about ${Math.round(b.plain / MIB)} MiB, removed afterwards`, recovery: ['Nothing to undo'], irreversible: false,
      fingerprint: hashOf({ id: b.l.rec.id, manifest: b.l.rec.manifestSha256, schema: currentSchemaRevision(ctx.db) }), affected: [{ backup: b.l.rec.name, createdAt: b.l.rec.createdAt }], affectedCount: 1,
      info: { compatibility: b.compat, backupSchema: b.m.manifest.schemaRevision, currentSchema: currentSchemaRevision(ctx.db), plainBytes: b.plain },
    }
  },
  async run(ctx, t, h) {
    const l = locate(ctx, t.backupId)
    if (!l.ok) throw new NotApplied(l.code)
    const dir = privateDir(ctx, RESTORE, h.actionRowId)
    const now = ctx.now().toISOString()
    try {
      const r = await decryptBackup(ctx, h, l.rec, l.dir, dir, false)
      const ins = inspectSqlite(r.db)
      const status = ins.ok ? 'ok' : 'failed'
      ctx.db.run(sql`UPDATE admin_backups SET rehearsed_at = ${now}, rehearsal_status = ${status}, rehearsal_detail_json = ${boundJson({ tables: ins.tables, counts: ins.counts, compatibility: compat(r.manifest.schemaRevision, currentSchemaRevision(ctx.db)) }, 1000)} WHERE id = ${l.rec.id}`)
      if (!ins.ok) throw new NotApplied('restored_database_failed_check')
      return { tables: ins.tables, users: ins.counts.users ?? null, libraries: ins.counts.libraries ?? null, titles: ins.counts.media_items ?? null }
    } catch (e) {
      if (e instanceof NotApplied && e.code !== 'wrong_passphrase_or_tampered' && e.code !== 'passphrase_invalid' && e.code !== 'cancelled') {
        ctx.db.run(sql`UPDATE admin_backups SET rehearsed_at = ${now}, rehearsal_status = 'failed', rehearsal_detail_json = ${boundJson({ code: e.code }, 500)} WHERE id = ${l.rec.id}`)
      }
      throw e
    } finally { removeTree(dir) }
  },
  async verify(ctx, t, o): Promise<{ ok: boolean; detail: Record<string, FactValue> }> {
    const b = getBackup(ctx.db, t.backupId)
    const leftover = existsSync(join(ctx.dataDir, RESTORE)) ? readdirSync(join(ctx.dataDir, RESTORE)).length : 0
    return { ok: b?.rehearsalStatus === 'ok' && leftover === 0, detail: { rehearsal: b?.rehearsalStatus ?? null, disposableCopiesLeft: leftover, tables: typeof o.tables === 'number' ? o.tables : null } }
  },
}

interface RestoreTarget { backupId: string; outDir: string }
function checkOutDir(ctx: AdminContext, raw: string): { ok: true; outDir: string; parent: string } | { ok: false; code: string; message: string } {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || raw.includes('\0') || !isAbsolute(raw)) return { ok: false, code: 'invalid_path', message: 'Enter an absolute folder path.' }
  if (raw.split(/[/\\]/).includes('..')) return { ok: false, code: 'traversal', message: 'The path must not contain "..".' }
  const norm = normalize(raw).replace(/[/\\]+$/, '')
  const parent = dirname(norm)
  let realParent: string
  try { realParent = realpathSync(parent); if (lstatSync(parent).isSymbolicLink()) throw new Error('link') } catch { return { ok: false, code: 'parent_unusable', message: 'The folder\'s parent must exist and must not be a symbolic link.' } }
  if (realParent !== parent) return { ok: false, code: 'symlink_in_path', message: 'A part of the path is a symbolic link.' }
  if (existsSync(norm)) return { ok: false, code: 'exists', message: 'That folder already exists. A restore only writes into a new folder; it never overwrites anything.' }
  let dataReal = ctx.dataDir
  try { dataReal = realpathSync(ctx.dataDir) } catch { /* as given */ }
  const roots = ctx.db.all<{ root_path: string }>(sql`SELECT root_path FROM libraries WHERE node_id = ${ctx.localNodeId}`).map((r) => r.root_path)
  const bad = unsafeLocation(join(realParent, basename(norm)), dataReal, roots)
  if (bad) return { ok: false, code: 'unsafe_location', message: bad.replace('backup destination', 'restore folder') }
  for (const d of listDestinations(ctx.db)) if (norm === d.path || norm.startsWith(d.path + sep)) return { ok: false, code: 'inside_destination', message: 'Do not restore into a backup destination.' }
  return { ok: true, outDir: norm, parent: realParent }
}

const restoreTo: ActionDef<RestoreTarget> = {
  id: 'backup.restore_to_directory', version: 1, title: 'Restore a backup into a new folder', class: 'maintenance', schedulable: false, jobClass: 'restore.rehearsal', lockGroup: 'backup', needsSecret: true,
  parseTarget(raw) {
    const r = (raw ?? {}) as Partial<RestoreTarget>
    if (typeof r.backupId !== 'string' || !uuidLike.test(r.backupId) || typeof r.outDir !== 'string') return { ok: false, message: 'A backup and a new folder are required' }
    return { ok: true, targetId: `restore:${r.backupId}:${sha256(r.outDir).slice(0, 12)}`, target: { backupId: r.backupId, outDir: r.outDir } }
  },
  validateSecret: pass,
  preview(ctx, t) {
    const o = checkOutDir(ctx, t.outDir)
    if (!o.ok) return { refuse: { code: o.code, message: o.message } }
    const b = restorePreviewBase(ctx, t.backupId)
    if (!b.ok) return { refuse: b.refuse }
    const free = ctx.statfs?.(o.parent)?.avail ?? null
    if (free === null || free < needFor(b.plain)) return { refuse: { code: 'insufficient_space_target', message: 'There is not enough free space where the restored copy would go.' } }
    return {
      effects: [`Create the new folder "${o.outDir}" (readable only by the Home's account)`, 'Decrypt the backup\'s database and credential key into it, checking every file against the manifest', 'Write a short README that says how to start it as a separate, disposable Home'],
      sideEffects: ['This Home is not changed in any way, and nothing is ever restored over a Home', 'The restored folder holds real accounts and saved credentials in readable form: protect it like the backup itself, and delete it when you are done'],
      resourceCost: `About ${Math.round(b.plain / MIB)} MiB written`, recovery: ['Delete the new folder to undo this'], irreversible: false,
      fingerprint: hashOf({ id: b.l.rec.id, manifest: b.l.rec.manifestSha256, out: o.outDir, parent: o.parent }), affected: [{ backup: b.l.rec.name, to: o.outDir }], affectedCount: 1,
      info: { compatibility: b.compat, plainBytes: b.plain },
    }
  },
  async run(ctx, t, h) {
    const o = checkOutDir(ctx, t.outDir)
    if (!o.ok) throw new NotApplied(o.code)
    const l = locate(ctx, t.backupId)
    if (!l.ok) throw new NotApplied(l.code)
    mkdirSync(o.outDir, { mode: 0o700 })     // not recursive: fails if it appeared in the meantime
    let ok = false
    try {
      const r = await decryptBackup(ctx, h, l.rec, l.dir, o.outDir, true)
      const ins = inspectSqlite(r.db)
      if (!ins.ok) throw new NotApplied('restored_database_failed_check')
      const readme = `This folder is a disposable copy of a Helix Home restored from backup ${l.rec.name}.\n\nTo look at it, start a SEPARATE Helix with:\n  DATA_DIR=${o.outDir} DB_PATH=${join(o.outDir, 'database.sqlite')} PORT=<an unused port>\n\nIt contains real accounts and saved credentials. Keep it private and delete it when you are done.\nIt was never restored over a running Home, and Helix will not do that for you.\n`
      writeFileSync(join(o.outDir, 'README.txt'), readme, { mode: 0o600, flag: 'wx' })
      ok = true
      return { folder: o.outDir, tables: ins.tables, keyRestored: r.key !== null }
    } finally { if (!ok) removeTree(o.outDir) }
  },
  async verify(ctx, t): Promise<{ ok: boolean; detail: Record<string, FactValue> }> {
    const l = locate(ctx, t.backupId)
    const out = join(t.outDir, 'database.sqlite')
    if (!l.ok || !existsSync(out)) return { ok: false, detail: { present: existsSync(out) } }
    const m = readManifestFile(l.dir)
    const f = m?.manifest.files.find((x) => x.label === 'database')
    const st = statSync(out)
    let ins = false
    try { ins = inspectSqlite(out).ok } catch { ins = false }
    return { ok: !!f && st.size === f.plainSize && ins && (st.mode & 0o077) === 0, detail: { size: st.size, integrity: ins, privateMode: (st.mode & 0o077) === 0 } }
  },
}

export function registerBackupActions(): void {
  registerAction(registerDestination)
  registerAction(unregisterDestination)
  registerAction(backupCreate)
  registerAction(backupVerify)
  registerAction(rehearse)
  registerAction(restoreTo)
}
