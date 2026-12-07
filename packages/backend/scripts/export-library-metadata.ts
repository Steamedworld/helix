/**
 * Metadata-only export for real-library evaluation. Run ON THE SOURCE HOME, against its own database, only after the
 * owner has confirmed where and in which environment it runs.
 *
 *   tsx scripts/export-library-metadata.ts --db <helix sqlite db> --list-libraries
 *   tsx scripts/export-library-metadata.ts --db <helix sqlite db> --library <id> [--library <id> ...] \
 *       --out <private dir>/library-metadata.json --confirm-owner-authorized
 *
 * Each library is an explicit owner opt-in; nothing is exported by library kind alone.
 *
 * Opens the database read-only, exports only the allowlist in src/services/intel/metadataExport.ts, and writes the file
 * with owner-only permissions (directory 700, file 600). Refuses to overwrite an existing file or to follow a symlink.
 * Prints counts only, never titles or paths.
 */
import Database from 'better-sqlite3'
import { chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, writeSync } from 'fs'
import { dirname, resolve } from 'path'
import { exportLibraryMetadata, listExportableLibraries } from '../src/services/intel/metadataExport'

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined }
const die = (msg: string): never => { process.stderr.write(`${msg}\n`); process.exit(2) }
const args = (name: string): string[] => process.argv.flatMap((v, i) => (v === name && process.argv[i + 1] ? [process.argv[i + 1]] : []))

function main() {
  if (process.argv.includes('--list-libraries')) {
    const db = new Database(arg('--db') ?? die('--db <path> is required'), { readonly: true, fileMustExist: true })
    try { for (const l of listExportableLibraries(db)) process.stdout.write(`${l.id}\t${l.kind}\t${l.items} titles\t${l.name}\n`) } finally { db.close() }
    return
  }
  if (!process.argv.includes('--confirm-owner-authorized')) die('Refusing: this reads library metadata. Re-run with --confirm-owner-authorized once the owner has confirmed the location and environment.')
  const dbPath = arg('--db') ?? die('--db <path> is required')
  const libraryIds = args('--library')
  if (libraryIds.length === 0) die('Choose each library to export with --library <id> (see --list-libraries).')
  const out = resolve(arg('--out') ?? die('--out <file> is required'))
  const dir = dirname(out)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (lstatSync(dir).isSymbolicLink()) die('Output directory is a symlink; refusing.')
  chmodSync(dir, 0o700)
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  let exported
  try { exported = exportLibraryMetadata(db, { libraryIds }) } catch (e) { die((e as Error).message) } finally { db.close() }
  // O_EXCL + O_NOFOLLOW: never overwrite, never write through a planted symlink.
  const fd = openSync(out, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { writeSync(fd, JSON.stringify(exported, null, 1)) } finally { closeSync(fd) }
  process.stdout.write(`Exported ${exported.counts.items} items from ${exported.counts.libraries} libraries (${exported.counts.droppedValues} values withheld).\n`)
}
main()
