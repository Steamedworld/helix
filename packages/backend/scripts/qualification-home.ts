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
import { users } from '../src/db/schema'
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
  await app.listen({ port, host: '127.0.0.1' })
  console.log(JSON.stringify({ url, admin, user: 'qalice', other: 'qbob', password }))
  const stop = async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); process.exit(0) }
  process.on('SIGTERM', stop); process.on('SIGINT', stop); process.stdin.on('close', stop); process.stdin.resume()
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
