import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, constants as fsc } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { BACKUP_DIR, childPath, type DestCheck } from './backupDest'
import { FORMAT, digestFile, parseManifest, type Hooks, type Manifest } from './backupCrypto'
import { sha256 } from './text'

export interface BackupRecord {
  id: string; destinationId: string; name: string; createdAt: string; sizeBytes: number; schemaRevision: string | null; appRevision: string | null
  manifestSha256: string; verifiedAt: string | null; verifyStatus: string | null; rehearsedAt: string | null; rehearsalStatus: string | null
}
interface Raw { id: string; destination_id: string; name: string; created_at: string; size_bytes: number; schema_revision: string | null; app_revision: string | null; manifest_sha256: string; verified_at: string | null; verify_status: string | null; rehearsed_at: string | null; rehearsal_status: string | null }
const toRec = (r: Raw): BackupRecord => ({ id: r.id, destinationId: r.destination_id, name: r.name, createdAt: r.created_at, sizeBytes: r.size_bytes, schemaRevision: r.schema_revision, appRevision: r.app_revision, manifestSha256: r.manifest_sha256, verifiedAt: r.verified_at, verifyStatus: r.verify_status, rehearsedAt: r.rehearsed_at, rehearsalStatus: r.rehearsal_status })
export const getBackup = (db: DrizzleDB, id: string): BackupRecord | null => { const r = db.get<Raw>(sql`SELECT * FROM admin_backups WHERE id = ${id}`); return r ? toRec(r) : null }
export const listBackups = (db: DrizzleDB, destinationId?: string, limit = 100): BackupRecord[] =>
  db.all<Raw>(destinationId ? sql`SELECT * FROM admin_backups WHERE destination_id = ${destinationId} ORDER BY created_at DESC, id LIMIT ${limit}` : sql`SELECT * FROM admin_backups ORDER BY created_at DESC, id LIMIT ${limit}`).map(toRec)

/** The schema revision is the number of migrations applied. A backup made at a higher number cannot be opened by this build. */
export function currentSchemaRevision(db: DrizzleDB): string {
  try { return String(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM __drizzle_migrations`)?.n ?? 0) } catch { return '0' }
}
export function appRevision(): string {
  const env = process.env.HELIX_REVISION || process.env.GIT_SHA
  let ver = 'unknown'
  try { ver = (JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version?: string }).version ?? 'unknown' } catch { /* keep unknown */ }
  return env && /^[A-Za-z0-9._-]{1,40}$/.test(env) ? `${ver}+${env}` : ver
}
export type Compat = 'same' | 'older' | 'newer' | 'unknown'
export function compat(backup: string | null, current: string): Compat {
  const a = Number(backup), b = Number(current)
  if (backup === null || !Number.isInteger(a) || !Number.isInteger(b)) return 'unknown'
  return a === b ? 'same' : a < b ? 'older' : 'newer'
}

export const backupFolder = (check: Extract<DestCheck, { ok: true }>, name: string): string => childPath(join(check.real, BACKUP_DIR), name)

export function readManifestFile(dir: string): { manifest: Manifest; sha256: string } | null {
  try {
    const p = join(dir, 'manifest.json')
    const l = lstatSync(p)
    if (!l.isFile() || l.isSymbolicLink() || l.size > 65_536) return null
    const text = readFileSync(p, 'utf8')
    const manifest = parseManifest(text)
    return manifest ? { manifest, sha256: sha256(text) } : null
  } catch { return null }
}

export interface ChecksumResult { ok: boolean; files: number; bytes: number; failures: string[] }
/** Read every ciphertext file back and compare size and SHA-256 with the manifest. Needs no passphrase. */
export async function verifyChecksums(dir: string, m: Manifest, h: Hooks = {}): Promise<ChecksumResult> {
  const failures: string[] = []
  let bytes = 0
  let listing: string[] = []
  try { listing = readdirSync(dir) } catch { return { ok: false, files: 0, bytes: 0, failures: ['folder_unreadable'] } }
  for (const f of m.files) {
    if (!listing.includes(f.file)) { failures.push(`${f.label}:missing`); continue }
    const p = join(dir, f.file)
    try {
      const l = lstatSync(p)
      if (!l.isFile() || l.isSymbolicLink()) { failures.push(`${f.label}:not_a_file`); continue }
      const d = await digestFile(p, h)
      bytes += d.size
      if (d.size !== f.cipherSize) failures.push(`${f.label}:size_differs`)
      else if (d.sha256 !== f.cipherSha256) failures.push(`${f.label}:checksum_differs`)
    } catch { failures.push(`${f.label}:unreadable`) }
  }
  return { ok: failures.length === 0 && m.format === FORMAT, files: m.files.length, bytes, failures }
}

export function fsyncDir(path: string): void {
  const fd = openSync(path, fsc.O_RDONLY | (fsc.O_DIRECTORY ?? 0))
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
