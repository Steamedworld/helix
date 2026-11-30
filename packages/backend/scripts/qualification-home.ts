/**
 * Starts an ISOLATED, throw-away Helix Home for native-client qualification and prints one JSON line:
 *   {"url":"http://127.0.0.1:PORT","admin":"…","user":"…","other":"…","password":"…"}
 * Credentials are random per run and exist only in this process's temp database. The process runs until
 * killed (or stdin closes). Never point it at real data.
 */
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { randomBytes } from 'crypto'
import { createServer } from 'net'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { bootstrap } from '../src/bootstrap'
import { buildServer } from '../src/server'
import { users, libraries, libraryPermissions } from '../src/db/schema'
import { eq } from 'drizzle-orm'
import { scanLibrary } from '../src/services/scanner'
import { createLocalLibrary, grant, makeMp4, makeMultiTrackMkv } from '../tests/helpers/fixtures'
import { hashPassword } from '../src/services/auth/password'

function freePort(): Promise<number> {
  return new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })
}

async function main() {
  const dir = join(tmpdir(), `helix-qualhome-${randomBytes(6).toString('hex')}`)
  mkdirSync(dir, { recursive: true })
  const db = createDb(join(dir, 'q.db'))
  runMigrations(db, join(__dirname, '../drizzle'))
  const nodeId = await bootstrap(db, dir)
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const app = buildServer(db, nodeId, url, dir, { stream: { write() { /* quiet */ } } as unknown as NodeJS.WritableStream, level: 'silent' })
  const password = randomBytes(12).toString('base64url')
  const admin = 'qadmin'
  const setup = await app.inject({ method: 'POST', url: '/api/v1/auth/setup', payload: { username: admin, password } })
  if (setup.statusCode !== 200) throw new Error('setup failed')
  const now = new Date().toISOString()
  for (const name of ['qalice', 'qbob']) {
    await db.insert(users).values({ id: crypto.randomUUID(), display_name: name, role: 'user', username: name, password_hash: await hashPassword(password), disabled: 0, created_at: now, updated_at: now })
  }
  // Real (synthetic) media: two movies and a two-episode show, so clients exercise browse/search/play for real.
  const movies = await createLocalLibrary(db, nodeId, 'Movies', join(dir, 'media', 'movies'), 'movies')
  makeMp4(join(dir, 'media', 'movies', 'Qualification Movie (2020)', 'Qualification Movie (2020).mp4'), 8)
  makeMultiTrackMkv(join(dir, 'media', 'movies', 'Tracks Movie (2021)', 'Tracks Movie (2021).mkv'), 8)
  const tv = await createLocalLibrary(db, nodeId, 'Shows', join(dir, 'media', 'tv'), 'tv')
  for (const e of [1, 2]) makeMp4(join(dir, 'media', 'tv', 'Qual Show (2019)', 'Season 01', `Qual Show - S01E0${e}.mp4`), 6)
  for (const id of [movies, tv]) {
    const [l] = await db.select().from(libraries).where(eq(libraries.id, id))
    await scanLibrary(l as never, nodeId, db)
  }
  const rows = await db.select().from(users)
  for (const u of rows.filter((r) => r.role !== 'admin')) for (const id of [movies, tv]) await grant(db, id, u.id)
  // Only qalice may keep offline copies of the movies library (qbob has play only): exercises the download permission split.
  const qalice = rows.find((r) => r.username === 'qalice')!
  await db.update(libraryPermissions).set({ can_download: true }).where(eq(libraryPermissions.user_id, qalice.id))
  await app.listen({ port, host: '127.0.0.1' })
  console.log(JSON.stringify({ url, admin, user: 'qalice', other: 'qbob', password }))
  const stop = async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); process.exit(0) }
  process.on('SIGTERM', stop); process.on('SIGINT', stop)
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
