/**
 * ISOLATED synthetic Home for the Wave VIII-R soak. Synthetic only: the frozen benchmark corpus as catalogue rows, synthetic accounts,
 * random per-run credentials, loopback only, data confined to --dir. Never point it at real data (it refuses a --dir that already holds
 * a database it did not create). Prints ONE JSON line on start; then reads control commands on stdin (soak harness only):
 *   edit <n> | revoke | restore | integrity | stats | quit      -> one JSON line per command on stdout.
 * Usage: tsx bench/soak/home.ts --dir DIR --port 18480 [--embed-endpoint http://127.0.0.1:18089 --embed-profile multilingual-e5-small --embed-model NAME]
 */
import { mkdirSync, existsSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { randomBytes } from 'crypto'
import readline from 'readline'
import { sql } from 'drizzle-orm'
import { createDb } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { bootstrap } from '../../src/bootstrap'
import { buildServer } from '../../src/server'
import { users } from '../../src/db/schema'
import { hashPassword } from '../../src/services/auth/password'
import { createLocalLibrary, grant } from '../../tests/helpers/fixtures'
import { seedItems } from '../../tests/helpers/intelFixtures'
import { rebuildSearchIndex } from '../../src/services/library/searchIndex'
import { reindexMediaItem } from '../../src/services/library/searchIndex'
import { generateCorpus } from '../corpus'
import { writeSettings } from '../../src/services/intel/settings'
import { getIntelRuntime } from '../../src/services/intel/runtime'

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }

async function main() {
  const dir = resolve(arg('dir') ?? ''); const port = Number(arg('port'))
  if (!arg('dir') || !Number.isInteger(port) || port < 1024) throw new Error('--dir and --port (>=1024) are required')
  const fresh = !existsSync(join(dir, 'soak.db'))
  if (fresh && existsSync(join(dir, 'helix.db'))) throw new Error('refusing: --dir holds a database this tool did not create')
  mkdirSync(dir, { recursive: true })
  const db = createDb(join(dir, 'soak.db'))
  runMigrations(db, join(__dirname, '../../drizzle'))
  const nodeId = await bootstrap(db, dir)
  const url = `http://127.0.0.1:${port}`
  const credFile = join(dir, 'credentials.json')
  const creds = existsSync(credFile) ? JSON.parse((await import('fs')).readFileSync(credFile, 'utf8')) as { password: string } : { password: randomBytes(12).toString('base64url') }
  const app = buildServer(db, nodeId, url, dir, { stream: { write() { /* quiet */ } } as unknown as NodeJS.WritableStream, level: 'silent' })
  const idsFile = join(dir, 'fixtures.json')

  if (fresh) {
    const setup = await app.inject({ method: 'POST', url: '/api/v1/auth/setup', payload: { username: 'soakadmin', password: creds.password } })
    if (setup.statusCode !== 200) throw new Error('setup failed')
    const now = new Date().toISOString()
    for (const name of ['soaka', 'soakb']) await db.insert(users).values({ id: crypto.randomUUID(), display_name: name, role: 'user', username: name, password_hash: await hashPassword(creds.password), disabled: 0, created_at: now, updated_at: now })
    const pub = await createLocalLibrary(db, nodeId, 'Public', join(dir, 'media', 'pub'), 'movies')
    const hid = await createLocalLibrary(db, nodeId, 'Private', join(dir, 'media', 'hid'), 'movies')
    const corpus = generateCorpus()
    const ids = seedItems(db, corpus.map((i) => ({ id: i.id, library: i.visibility === 'public' ? pub : hid, title: i.title, original: i.original, year: i.year, overview: i.overview, kind: i.kind, genres: i.genres, directors: i.directors, cast: i.cast })))
    rebuildSearchIndex(db)
    const rows = await db.select().from(users)
    const a = rows.find((r) => r.username === 'soaka')!, b = rows.find((r) => r.username === 'soakb')!
    await grant(db, pub, a.id); await grant(db, hid, a.id); await grant(db, pub, b.id)
    writeFileSync(idsFile, JSON.stringify({ pub, hid, a: a.id, b: b.id, hiddenIds: corpus.filter((i) => i.visibility === 'hidden').map((i) => i.id), publicIds: corpus.filter((i) => i.visibility === 'public').map((i) => i.id), count: ids.length }), { mode: 0o600 })
    writeFileSync(credFile, JSON.stringify(creds), { mode: 0o600 })
  }
  const fx = JSON.parse((await import('fs')).readFileSync(idsFile, 'utf8')) as { pub: string; hid: string; a: string; b: string; hiddenIds: string[]; publicIds: string[] }

  const endpoint = arg('embed-endpoint')
  writeSettings(db, { enabled: true, semanticWeight: 1, embedding: endpoint ? { profile: arg('embed-profile') ?? 'multilingual-e5-small', endpoint, model: arg('embed-model') ?? 'local', lanApproval: null } : null })
  getIntelRuntime(db).reconfigure()
  await app.listen({ port, host: '127.0.0.1' })
  console.log(JSON.stringify({ url, admin: 'soakadmin', a: 'soaka', b: 'soakb', password: creds.password, hiddenIds: fx.hiddenIds, publicCount: fx.publicIds.length, pid: process.pid }))

  const out = (o: unknown) => console.log(JSON.stringify(o))
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', async (line) => {
    const [cmd, n] = line.trim().split(/\s+/)
    try {
      if (cmd === 'edit') { // metadata edits on public items: the documents are re-hashed and re-embedded incrementally
        const pick = fx.publicIds.slice(0, Number(n) || 20)
        for (const id of pick) { db.run(sql`UPDATE media_items SET overview = coalesce(overview, '') || ' Restored print.' , updated_at = ${new Date().toISOString()} WHERE id = ${id}`); reindexMediaItem(db, id) }
        getIntelRuntime(db).noteChanged(pick); out({ cmd, edited: pick.length })
      } else if (cmd === 'revoke') { db.run(sql`DELETE FROM library_permissions WHERE user_id = ${fx.a} AND library_id = ${fx.hid}`); out({ cmd, ok: true })
      } else if (cmd === 'restore') { await grant(db, fx.hid, fx.a); out({ cmd, ok: true })
      } else if (cmd === 'integrity') { out({ cmd, integrity: db.get<{ integrity_check: string }>(sql`PRAGMA integrity_check`)?.integrity_check, dupEmbeddings: db.get<{ n: number }>(sql`SELECT count(*) AS n FROM (SELECT media_item_id, model_key FROM intel_embeddings GROUP BY 1, 2 HAVING count(*) > 1)`)?.n ?? 0 })
      } else if (cmd === 'stats') { const s = getIntelRuntime(db).status(); out({ cmd, coverage: s.coverage, indexing: s.indexing, breaker: s.breaker })
      } else if (cmd === 'quit') { await app.close(); process.exit(0)
      } else out({ cmd, error: 'unknown' })
    } catch (e) { out({ cmd, error: String((e as Error).message) }) }
  })
  process.on('SIGTERM', async () => { await app.close(); process.exit(0) })
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
