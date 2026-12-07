/**
 * Metadata-only export for real-library evaluation: a REVIEWED, two-step process. Run ON THE SOURCE HOME, against its own
 * database, only after the owner has confirmed where and in which environment it runs. It has not been run against any
 * real Home.
 *
 *   tsx scripts/export-library-metadata.ts --db <helix sqlite db> --list-libraries
 *
 *   # 1. Preview. Writes preview.tsv (every candidate item, with flags) and a selection.txt template into a private
 *   #    directory. Prints COUNTS AND A DIGEST ONLY: titles go to the owner's file, never to the terminal or logs.
 *   tsx scripts/export-library-metadata.ts --db <db> --library <id> [--library <id> ...] \
 *       --preview --out-dir <private dir> --confirm-owner-authorized
 *
 *   # 2. The owner reads preview.tsv and edits selection.txt:  -<item id> excludes an item, +<item id> includes a flagged one.
 *   #    Items that are not confidently catalogue titles are excluded by default. Re-run step 1 to see the result.
 *
 *   # 3. Export exactly the reviewed set. Refused if the catalogue or the selection changed since the preview.
 *   tsx scripts/export-library-metadata.ts --db <db> --library <id> ... --selection <private dir>/selection.txt \
 *       --approve-preview <digest from step 1> --out <private dir>/library-metadata.json --confirm-owner-authorized
 *
 * A library opt-in alone does NOT make every item in it safe to export. The database is opened read-only; only the
 * allowlist in src/services/intel/metadataExport.ts is exported; files are written owner-only (directory 700, file 600),
 * never overwritten and never through a symlink.
 */
import Database from 'better-sqlite3'
import { chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { exportLibraryMetadata, listExportableLibraries, parseSelection, previewExport, NO_SELECTION } from '../src/services/intel/metadataExport'

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined }
const die = (msg: string): never => { process.stderr.write(`${msg}\n`); process.exit(2) }
const args = (name: string): string[] => process.argv.flatMap((v, i) => (v === name && process.argv[i + 1] ? [process.argv[i + 1]] : []))

const SELECTION_TEMPLATE = `# Helix metadata export: selection (owner-edited, stays on this machine)
# One item id per line, from preview.tsv.
#   -<item id>   exclude this item   (a bare id also excludes)
#   +<item id>   include an item that was flagged and therefore excluded by default
# Lines starting with # are comments. Re-run the preview after editing and review it again.
`

function privateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (lstatSync(dir).isSymbolicLink()) die('Output directory is a symlink; refusing.')
  chmodSync(dir, 0o700)
}
/** Create a new owner-only file: O_EXCL + O_NOFOLLOW so nothing is overwritten and no planted symlink is followed. */
function writeNew(path: string, data: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { writeSync(fd, data) } finally { closeSync(fd) }
}

function main() {
  if (process.argv.includes('--help')) { process.stdout.write(readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*\*\n|^ \* ?/gm, '') + '\n'); return }
  if (process.argv.includes('--list-libraries')) {
    const db = new Database(arg('--db') ?? die('--db <path> is required'), { readonly: true, fileMustExist: true })
    try { for (const l of listExportableLibraries(db)) process.stdout.write(`${l.id}\t${l.kind}\t${l.items} titles\t${l.name}\n`) } finally { db.close() }
    return
  }
  if (!process.argv.includes('--confirm-owner-authorized')) die('Refusing: this reads library metadata. Re-run with --confirm-owner-authorized once the owner has confirmed the location and environment.')
  const dbPath = arg('--db') ?? die('--db <path> is required')
  const libraryIds = args('--library')
  if (libraryIds.length === 0) die('Choose each library to export with --library <id> (see --list-libraries).')
  const selFile = arg('--selection')
  const selection = selFile ? parseSelection(readFileSync(resolve(selFile), 'utf8')) : NO_SELECTION

  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    if (process.argv.includes('--preview')) {
      const dir = resolve(arg('--out-dir') ?? die('--out-dir <private dir> is required for --preview'))
      privateDir(dir)
      const p = previewExport(db, { libraryIds, selection })
      const sheet = join(dir, 'preview.tsv')
      if (existsSync(sheet)) unlinkSync(sheet) // derived and regenerable; a symlink here is unlinked, never followed
      writeNew(sheet, p.sheet)
      const tpl = join(dir, 'selection.txt')
      if (!existsSync(tpl)) writeNew(tpl, SELECTION_TEMPLATE)
      const c = p.counts
      process.stdout.write(`Preview written to ${sheet}. ${c.candidates} candidates: ${c.included} included, ${c.flaggedExcludedByDefault} flagged and excluded by default, ${c.excludedByOwner} excluded by you, ${c.forceIncluded} flagged but included by you.\nApprove with: --approve-preview ${p.digest}\n`)
      return
    }
    const digest = arg('--approve-preview') ?? die('Export needs --approve-preview <digest>: run --preview, review preview.tsv, then pass the digest it printed.')
    const out = resolve(arg('--out') ?? die('--out <file> is required'))
    privateDir(dirname(out))
    let exported
    try { exported = exportLibraryMetadata(db, { libraryIds, selection, approvedDigest: digest }) } catch (e) { die((e as Error).message) }
    writeNew(out, JSON.stringify(exported, null, 1))
    process.stdout.write(`Exported ${exported.counts.items} items from ${exported.counts.libraries} libraries (${exported.counts.droppedValues} values withheld).\n`)
  } finally { db.close() }
}
main()
