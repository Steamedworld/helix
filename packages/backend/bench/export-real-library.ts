/**
 * Local, metadata-only benchmark export. Requires explicit owner confirmation.
 *   tsx bench/export-real-library.ts --db <path to helix sqlite db> --library <id> [...] --confirm-owner-authorized [--out data/bench-export/library.json]
 * Excluded by construction: media files and paths, subtitles, viewing histories, users and credentials, Trusted Home
 * catalogs, and libraries of kind other/photos/music (private recordings live there). The output stays under the
 * repository's gitignored data/ directory and must never be committed or transmitted.
 */
import Database from 'better-sqlite3'
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from 'fs'
import { dirname, resolve, relative, join } from 'path'
import { exportLibraryMetadata } from '../src/services/intel/metadataExport'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const repoRoot = resolve(__dirname, '../../..')
const dataDir = join(repoRoot, 'data')

function main() {
  if (!process.argv.includes('--confirm-owner-authorized')) {
    console.error('Refusing to export: this reads your library metadata. Re-run with --confirm-owner-authorized once you have decided to.')
    process.exit(2)
  }
  const dbPath = arg('--db')
  if (!dbPath) { console.error('--db <path> is required'); process.exit(2) }
  const out = resolve(arg('--out') ?? join(dataDir, 'bench-export/library.json'))
  const rel = relative(dataDir, out)
  if (rel.startsWith('..') || resolve(dataDir, rel) !== out) { console.error(`Output must be inside ${dataDir} (gitignored).`); process.exit(2) }

  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  // Same allowlist as the source-Home utility (scripts/export-library-metadata.ts).
  const libraryIds = process.argv.flatMap((v, i) => (v === '--library' && process.argv[i + 1] ? [process.argv[i + 1]] : []))
  if (libraryIds.length === 0) { console.error('Choose each library with --library <id> (scripts/export-library-metadata.ts --list-libraries shows them).'); process.exit(2) }
  const exported = exportLibraryMetadata(db, { libraryIds })
  db.close()
  const items = exported.items
  const libs = { length: exported.counts.libraries }
  // Owner-only permissions: the export holds private library metadata, so other local accounts must not read it,
  // and a symlinked directory must not carry it outside the gitignored data/ tree.
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 })
  const realOut = join(realpathSync(dirname(out)), relative(dirname(out), out))
  const realData = existsSync(dataDir) ? realpathSync(dataDir) : dataDir
  if (relative(realData, realOut).startsWith('..')) { console.error('Output resolves outside data/ (symlink); refusing.'); process.exit(2) }
  chmodSync(dirname(out), 0o700) // only after the destination is known to be inside data/
  writeFileSync(out, JSON.stringify(exported, null, 1), { mode: 0o600 })
  chmodSync(out, 0o600)
  console.log(`Exported ${items.length} items from ${libs.length} libraries (${exported.counts.droppedValues} values withheld) to ${out}`)
}
main()
