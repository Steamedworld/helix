/**
 * Local, metadata-only benchmark export. Requires explicit owner confirmation.
 *   tsx bench/export-real-library.ts --db <path to helix sqlite db> --confirm-owner-authorized [--out data/bench-export/library.json]
 * Excluded by construction: media files and paths, subtitles, viewing histories, users and credentials, Trusted Home
 * catalogs, and libraries of kind other/photos/music (private recordings live there). The output stays under the
 * repository's gitignored data/ directory and must never be committed or transmitted.
 */
import Database from 'better-sqlite3'
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from 'fs'
import { dirname, resolve, relative, join } from 'path'
import { createHash } from 'crypto'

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
  const local = db.prepare(`SELECT id FROM nodes WHERE kind = 'local' LIMIT 1`).get() as { id: string } | undefined
  if (!local) { console.error('No local node found'); process.exit(2) }
  const libs = db.prepare(`SELECT id FROM libraries WHERE node_id = ? AND kind IN ('movies','tv')`).all(local.id) as Array<{ id: string }>
  const salt = createHash('sha256').update(String(Date.now()) + Math.random()).digest('hex').slice(0, 16)
  const hid = (id: string) => createHash('sha256').update(salt + id).digest('hex').slice(0, 12)
  const items: unknown[] = []
  const q = db.prepare(`SELECT id, kind, title, original_title, year, overview, content_rating FROM media_items WHERE library_id = ? AND kind IN ('movie','show')`)
  const genres = db.prepare(`SELECT genre FROM media_genres WHERE media_item_id = ? ORDER BY genre`)
  const people = db.prepare(`SELECT name, role FROM media_people WHERE media_item_id = ? ORDER BY sort_order LIMIT 12`)
  for (const l of libs) {
    for (const r of q.all(l.id) as Array<Record<string, unknown>>) {
      items.push({ id: hid(String(r.id)), kind: r.kind, title: r.title, original: r.original_title, year: r.year, overview: r.overview, rating: r.content_rating,
        genres: (genres.all(r.id) as Array<{ genre: string }>).map((g) => g.genre), people: people.all(r.id) })
    }
  }
  // Owner-only permissions: the export holds private library metadata, so other local accounts must not read it,
  // and a symlinked directory must not carry it outside the gitignored data/ tree.
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 })
  const realOut = join(realpathSync(dirname(out)), relative(dirname(out), out))
  const realData = existsSync(dataDir) ? realpathSync(dataDir) : dataDir
  if (relative(realData, realOut).startsWith('..')) { console.error('Output resolves outside data/ (symlink); refusing.'); process.exit(2) }
  chmodSync(dirname(out), 0o700) // only after the destination is known to be inside data/
  writeFileSync(out, JSON.stringify({ exportedAt: new Date().toISOString(), note: 'LOCAL ONLY. Do not commit or transmit.', items }, null, 1), { mode: 0o600 })
  chmodSync(out, 0o600)
  console.log(`Exported ${items.length} items from ${libs.length} libraries to ${out}`)
}
main()
