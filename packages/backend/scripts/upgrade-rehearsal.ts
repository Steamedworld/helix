/**
 * Staging upgrade rehearsal on throw-away Homes, over real HTTP: `seed <state.json>` on the old build, copy the Home
 * folders as the backup, `verify <state.json>` on the new build, then restore the copy and `verify` on the old one.
 * Set TMPDIR to the folder that should hold the Homes. Never point it at a real Home.
 */
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import { eq, sql } from 'drizzle-orm'
import { createLocalLibrary, makeMp4, grant } from '../tests/helpers/fixtures'
import { startHome, scanHome, inject, http, type Home } from '../tests/helpers/twoHomes'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { buildServer } from '../src/server'
import { users, mediaItems, libraryPermissions, nodes } from '../src/db/schema'
import { hashPassword } from '../src/services/auth/password'

const [mode, statePath] = process.argv.slice(2)
const PASSWORD = 'rehearsal-only-' + 'password'
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` })
const fail: string[] = []
const check = (name: string, ok: boolean, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) fail.push(name) }
const COUNTED = ['users', 'libraries', 'library_permissions', 'media_items', 'media_files', 'watch_states', 'device_sessions', 'download_leases', 'nodes', 'peer_library_grants', 'trusted_home_audit_events']
const counts = (db: any) => Object.fromEntries(COUNTED.map((t) => [t, db.get(sql.raw(`SELECT count(*) AS n FROM ${t}`)).n]))

async function native(h: Home, username: string, platform: string) {
  const r = await http(h, 'POST', '/api/v1/auth/native/login', {}, { username, password: PASSWORD, device: { name: platform, platform } })
  if (r.status !== 200) throw new Error('native login ' + r.status)
  return r.json.data as { accessToken: string; refreshToken: string }
}

async function seed() {
  const S = await startHome('rehearseS', 'Cabin'); const A = await startHome('rehearseA', 'House A')
  const now = new Date().toISOString(); const bob = crypto.randomUUID()
  await S.db.insert(users).values({ id: bob, display_name: 'Bob', role: 'user', username: 'bob', password_hash: await hashPassword(PASSWORD), disabled: 0, created_at: now, updated_at: now })
  makeMp4(join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4'), 6)
  const films = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films'))
  await scanHome(S, films); await grant(S.db, films, bob)
  await S.db.update(libraryPermissions).set({ can_download: true }).where(eq(libraryPermissions.user_id, bob))
  const item = (await S.db.select().from(mediaItems).where(eq(mediaItems.title, 'Solaris')))[0].id
  const inv = await inject(S, 'POST', '/api/v1/trusted-home-invites', { cookie: S.adminCookie, payload: { label: 'House A' } })
  const acc = await inject(A, 'POST', '/api/v1/trusted-homes/accept-invite', { cookie: A.adminCookie, payload: { invite: inv.json().data.compact, syncNow: true } })
  const source = acc.json().data.node_id
  await inject(S, 'PUT', `/api/v1/nodes/${A.localNodeId}/sharing/libraries/${films}`, { cookie: S.adminCookie, payload: { canPlay: true } })
  await inject(A, 'POST', `/api/v1/nodes/${source}/sync`, { cookie: A.adminCookie })
  const phone = await native(S, 'bob', 'android_phone'); const tv = await native(S, 'bob', 'android_tv')
  const ws = await http(S, 'PUT', `/api/v1/watchstate/${item}`, bearer(phone.accessToken), { position_seconds: 3, duration_seconds: 6, completed: false })
  const rx = await http(S, 'POST', '/api/v1/cast/receiver', bearer(tv.accessToken), { enabled: true })
  const lease = await http(S, 'POST', '/api/v1/downloads/authorize', bearer(phone.accessToken), { mediaItemId: item })
  if (ws.status !== 200 || rx.status !== 200 || lease.status !== 200) throw new Error(`seed ${ws.status} ${rx.status} ${lease.status}`)
  const state = { S: { dir: S.testDir, port: S.port, url: S.url }, A: { dir: A.testDir, port: A.port, url: A.url }, source, films, item, phone, lease: lease.json.data,
    countsS: counts(S.db), countsA: counts(A.db) }
  await S.app.close(); await A.app.close()
  writeFileSync(statePath, JSON.stringify(state))
  console.log('seeded', JSON.stringify(state.countsS), JSON.stringify(state.countsA))
}

async function open(h: { dir: string; port: number; url: string }) {
  const db = createDb(join(h.dir, 'test.db'))
  runMigrations(db, join(__dirname, '../drizzle'))
  const node = (await db.select().from(nodes).where(eq(nodes.kind, 'local')))[0]
  const app = buildServer(db, node.id, h.url, h.dir); await app.ready(); await app.listen({ port: h.port, host: '127.0.0.1' })
  return { app, db, localNodeId: node.id, url: h.url, port: h.port, testDir: h.dir, name: '', adminCookie: '' } as unknown as Home
}

async function verify() {
  const st = JSON.parse(readFileSync(statePath, 'utf8'))
  const S = await open(st.S); const A = await open(st.A)
  check('backend starts on the data', true)
  for (const [h, before, label] of [[S, st.countsS, 'source'], [A, st.countsA, 'viewer']] as const) {
    const now = counts(h.db); check(`${label}: rows preserved`, JSON.stringify(now) === JSON.stringify(before), JSON.stringify(now))
    check(`${label}: integrity`, (h.db as any).get(sql`PRAGMA integrity_check`).integrity_check === 'ok')
  }
  const login = await http(S, 'POST', '/api/v1/auth/login', {}, { username: 'bob', password: PASSWORD }); check('member can sign in', login.status === 200)
  const fresh = await http(S, 'POST', '/api/v1/auth/native/refresh', {}, { refreshToken: st.phone.refreshToken }); check('existing device session refreshes', fresh.status === 200)
  const tok = fresh.json?.data?.accessToken
  const libs = await http(S, 'GET', '/api/v1/libraries', bearer(tok)); check('library visible to the member', libs.status === 200 && libs.text.includes('Films'))
  const ws = await http(S, 'GET', `/api/v1/watchstate/${st.item}`, bearer(tok)); check('watch progress kept', ws.json?.data?.position_seconds === 3, JSON.stringify(ws.json?.data?.position_seconds))
  const rx = await http(S, 'GET', '/api/v1/cast/receivers', bearer(tok)); check('TV receiver setting kept', rx.status === 200 && rx.json.data.length === 1)
  const file = await fetch(`${S.url}/api/v1/downloads/${st.lease.leaseId}/file`, { headers: bearer(tok) })
  const bytes = Buffer.from(await file.arrayBuffer())
  check('earlier download lease still serves the exact file', file.status === 200 && createHash('sha256').update(bytes).digest('hex') === st.lease.sha256)
  const adm = await http(A, 'POST', '/api/v1/auth/login', {}, { username: 'testadmin', password: 'testpassword123' })
  const cookie = adm.status === 200
  check('viewer Home admin signs in', cookie)
  const login2 = await inject(A, 'POST', '/api/v1/auth/login', { payload: { username: 'testadmin', password: 'testpassword123' } })
  const c = String(login2.headers['set-cookie']).split(';')[0]
  const sync = await inject(A, 'POST', `/api/v1/nodes/${st.source}/sync`, { cookie: c }); check('Trusted Home relationship still syncs', sync.statusCode === 200, String(sync.statusCode))
  await S.app.close(); await A.app.close()
  console.log(fail.length ? `REHEARSAL FAIL (${fail.length})` : 'REHEARSAL PASS')
  process.exit(fail.length ? 1 : 0)
}

;(mode === 'seed' ? seed() : verify()).then(() => mode === 'seed' && process.exit(0)).catch((e) => { console.error(String(e?.stack ?? e)); process.exit(1) })
