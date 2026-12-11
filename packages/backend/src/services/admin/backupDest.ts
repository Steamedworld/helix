import { accessSync, closeSync, constants as fsc, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeSync } from 'fs'
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'path'
import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { mountPointOf } from './probesStorage'
import type { AdminContext } from './types'

/**
 * Backup destinations. Only a directory an administrator has explicitly registered — and then approved through the
 * preview/approval contract — can ever receive a backup. Nothing is discovered, scanned for or guessed.
 *
 * A destination is bound to an IDENTITY: its real path, the device it lives on, and a marker file Helix wrote into it.
 * Every use re-checks all three. A different drive mounted at the same path, an unmounted drive (the folder underneath),
 * a symlink swapped in, or a copied marker from another Home each fail the check, and the backup does not start.
 */
export const MARKER = '.helix-backup-destination'
export const BACKUP_DIR = 'helix-backups'
const FORBIDDEN_ROOTS = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/run', '/sbin', '/sys', '/usr', '/root', '/proc']

export type DestCheck =
  | { ok: true; real: string; dev: string; mountPoint: string | null; markerId: string }
  | { ok: false; state: DestState; reason: string }
export type DestState = 'missing' | 'not_directory' | 'symlink' | 'permission_denied' | 'io_error' | 'identity_mismatch' | 'marker_missing' | 'marker_foreign' | 'not_writable' | 'unsafe_location'

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

/** Where a destination may NOT be, whatever the administrator typed. */
export function unsafeLocation(real: string, dataDirReal: string, libraryRoots: string[]): string | null {
  if (real === sep) return 'The root of the file system cannot be a backup destination.'
  for (const f of FORBIDDEN_ROOTS) if (inside(real, f)) return 'System folders cannot be backup destinations.'
  if (real === '/var' || real === '/home' || real === '/mnt' || real === '/media' || real === '/opt' || real === '/tmp') return 'Choose a folder inside it, not the shared folder itself.'
  if (inside(real, dataDirReal)) return 'A backup destination cannot be inside the Home\'s own data folder.'
  if (inside(dataDirReal, real)) return 'A backup destination cannot contain the Home\'s data folder.'
  for (const r of libraryRoots) {
    let rr = r
    try { rr = realpathSync(r) } catch { /* a library whose folder is missing still must not be confused with a destination */ }
    if (inside(real, rr)) return 'A backup destination cannot be inside a media library folder.'
    if (inside(rr, real)) return 'A backup destination cannot contain a media library folder.'
  }
  return null
}

/** Validate a path an administrator proposes. Pure over the file system; never writes. */
export function inspectCandidate(rawPath: unknown, ctx: AdminContext): { ok: true; real: string; dev: string; mountPoint: string | null; entries: string[]; hasMarker: boolean } | { ok: false; code: string; message: string } {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 1024 || rawPath.includes('\0')) return { ok: false, code: 'invalid_path', message: 'Enter an absolute folder path.' }
  if (!isAbsolute(rawPath)) return { ok: false, code: 'not_absolute', message: 'The path must be absolute.' }
  const norm = normalize(rawPath).replace(/[/\\]+$/, '') || sep
  if (norm.split(sep).includes('..') || rawPath.split(/[/\\]/).includes('..')) return { ok: false, code: 'traversal', message: 'The path must not contain "..".' }
  let l
  try { l = lstatSync(norm) } catch (e) { const c = (e as NodeJS.ErrnoException).code; return { ok: false, code: c === 'EACCES' ? 'permission_denied' : 'missing', message: c === 'EACCES' ? 'The Home is not allowed to open that folder.' : 'That folder does not exist. Create it (or attach the drive) first; Helix does not create destinations.' } }
  if (l.isSymbolicLink()) return { ok: false, code: 'symlink', message: 'The path is a symbolic link. Register the real folder instead.' }
  if (!l.isDirectory()) return { ok: false, code: 'not_directory', message: 'The path is not a folder.' }
  let real: string
  try { real = realpathSync(norm) } catch { return { ok: false, code: 'io_error', message: 'The folder could not be resolved.' } }
  // A symlink anywhere in the path changes where the data would really go.
  if (real !== norm) return { ok: false, code: 'symlink_in_path', message: 'A part of the path is a symbolic link. Register the real folder path.' }
  let dataReal = ctx.dataDir
  try { dataReal = realpathSync(ctx.dataDir) } catch { /* use as given */ }
  const roots = ctx.db.all<{ root_path: string }>(sql`SELECT root_path FROM libraries WHERE node_id = ${ctx.localNodeId}`).map((r) => r.root_path)
  const bad = unsafeLocation(real, dataReal, roots)
  if (bad) return { ok: false, code: 'unsafe_location', message: bad }
  try { accessSync(real, fsc.R_OK | fsc.W_OK | fsc.X_OK) } catch { return { ok: false, code: 'not_writable', message: 'The Home cannot read and write that folder.' } }
  let entries: string[]
  try { entries = readdirSync(real).slice(0, 200) } catch { return { ok: false, code: 'io_error', message: 'The folder could not be listed.' } }
  return { ok: true, real, dev: String(statSync(real).dev), mountPoint: mountPointOf(real), entries, hasMarker: entries.includes(MARKER) }
}

export interface MarkerFile { format: 'helix-backup-destination/1'; markerId: string; nodeId: string; createdAt: string }

export function readMarker(real: string): MarkerFile | null {
  try {
    const p = join(real, MARKER)
    const l = lstatSync(p)
    if (!l.isFile() || l.isSymbolicLink() || l.size > 4096) return null
    const m = JSON.parse(readFileSync(p, 'utf8')) as MarkerFile
    return m.format === 'helix-backup-destination/1' && typeof m.markerId === 'string' && typeof m.nodeId === 'string' ? m : null
  } catch { return null }
}

/** Create the marker atomically (temp file + rename), mode 0600. Never overwrites an existing marker. */
export function writeMarker(real: string, nodeId: string, now: Date): MarkerFile {
  const marker: MarkerFile = { format: 'helix-backup-destination/1', markerId: randomUUID(), nodeId, createdAt: now.toISOString() }
  const tmp = join(real, `${MARKER}.${randomUUID().slice(0, 8)}.tmp`)
  const fd = openSync(tmp, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | (fsc.O_NOFOLLOW ?? 0), 0o600)
  try { writeSync(fd, JSON.stringify(marker)); fsyncSync(fd) } finally { closeSync(fd) }
  try { lstatSync(join(real, MARKER)); throw new Error('marker_exists') } catch (e) { if ((e as Error).message === 'marker_exists') throw e }
  renameSync(tmp, join(real, MARKER))
  return marker
}

export interface DestRecord { id: string; label: string; kind: 'local_dir' | 'external_drive'; path: string; markerId: string; deviceId: string; mountPoint: string | null }
export const getDestination = (db: DrizzleDB, id: string): DestRecord | null => {
  const r = db.get<{ id: string; label: string; kind: string; path: string; marker_id: string; device_id: string; mount_point: string | null }>(sql`SELECT id, label, kind, path, marker_id, device_id, mount_point FROM admin_backup_destinations WHERE id = ${id} AND removed_at IS NULL`)
  return r ? { id: r.id, label: r.label, kind: r.kind as DestRecord['kind'], path: r.path, markerId: r.marker_id, deviceId: r.device_id, mountPoint: r.mount_point } : null
}
export const listDestinations = (db: DrizzleDB): DestRecord[] =>
  db.all<{ id: string }>(sql`SELECT id FROM admin_backup_destinations WHERE removed_at IS NULL ORDER BY label, id LIMIT 50`).map((r) => getDestination(db, r.id)!).filter(Boolean)

/** Every use of a destination starts here: is this STILL the folder that was registered? */
export function checkDestination(d: DestRecord, ctx: AdminContext): DestCheck {
  let l
  try { l = lstatSync(d.path) } catch (e) { const c = (e as NodeJS.ErrnoException).code; return { ok: false, state: c === 'EACCES' ? 'permission_denied' : c === 'ENOENT' || c === 'ENOTDIR' ? 'missing' : 'io_error', reason: c === 'EACCES' ? 'The Home is not allowed to open this folder.' : c === 'ENOENT' || c === 'ENOTDIR' ? 'The folder is not there. If it is an external drive, it is probably not attached.' : 'The storage did not answer.' } }
  if (l.isSymbolicLink()) return { ok: false, state: 'symlink', reason: 'The registered path is now a symbolic link.' }
  if (!l.isDirectory()) return { ok: false, state: 'not_directory', reason: 'The registered path is no longer a folder.' }
  let real: string
  try { real = realpathSync(d.path) } catch { return { ok: false, state: 'io_error', reason: 'The folder could not be resolved.' } }
  if (real !== d.path) return { ok: false, state: 'identity_mismatch', reason: 'The folder\'s real location changed (a symbolic link was introduced).' }
  const dev = String(statSync(real).dev)
  if (dev !== d.deviceId) return { ok: false, state: 'identity_mismatch', reason: 'A different storage device is mounted here than the one that was registered, or the drive is not mounted.' }
  const m = readMarker(real)
  if (!m) return { ok: false, state: 'marker_missing', reason: 'The destination\'s identity file is missing or unreadable.' }
  if (m.markerId !== d.markerId || m.nodeId !== ctx.localNodeId) return { ok: false, state: 'marker_foreign', reason: 'The identity file belongs to a different destination or another Home.' }
  try { accessSync(real, fsc.R_OK | fsc.W_OK | fsc.X_OK) } catch { return { ok: false, state: 'not_writable', reason: 'The Home cannot write to this folder.' } }
  let dataReal = ctx.dataDir
  try { dataReal = realpathSync(ctx.dataDir) } catch { /* as given */ }
  const roots = ctx.db.all<{ root_path: string }>(sql`SELECT root_path FROM libraries WHERE node_id = ${ctx.localNodeId}`).map((r) => r.root_path)
  const bad = unsafeLocation(real, dataReal, roots)
  if (bad) return { ok: false, state: 'unsafe_location', reason: bad }
  return { ok: true, real, dev, mountPoint: mountPointOf(real), markerId: m.markerId }
}

/** Is the `helix-backups` folder (if it exists) a plain folder on the destination's own device? Never creates anything. */
export function backupDirProblem(check: Extract<DestCheck, { ok: true }>): string | null {
  try {
    const l = lstatSync(join(check.real, BACKUP_DIR))
    if (l.isSymbolicLink() || !l.isDirectory()) return 'backup_dir_unsafe'
    if (String(l.dev) !== check.dev) return 'backup_dir_other_device'
    return null
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'backup_dir_unreadable' }
}

/** The `helix-backups` folder inside a verified destination. Created if absent; refuses a symlink or a foreign device. */
export function ensureBackupDir(check: Extract<DestCheck, { ok: true }>): string {
  const dir = join(check.real, BACKUP_DIR)
  let l
  try { l = lstatSync(dir) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; mkdirSync(dir, { mode: 0o700 }); l = lstatSync(dir) }
  if (l.isSymbolicLink() || !l.isDirectory()) throw new Error('backup_dir_unsafe')
  if (String(l.dev) !== check.dev) throw new Error('backup_dir_other_device')
  return dir
}

/** Join a fixed child name to a verified folder and confirm nothing escaped. */
export function childPath(parent: string, name: string): string {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(name) || name === '.' || name === '..') throw new Error('bad_name')
  const p = resolve(parent, name)
  if (dirname(p) !== resolve(parent)) throw new Error('bad_name')
  return p
}
