/**
 * Wave III Phase 5: native-client API contract inventory.
 * Every route is classified; authentication is enforced as classified (probed for real);
 * the documented native contract exists; and the written inventory lists every route.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { rmSync } from 'fs'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { buildInventory, type RouteInfo } from './helpers/apiInventory'

let app: TestApp, db: TestDb, dir: string, inv: RouteInfo[], adminCookie: string, userCookie: string
const ID = '00000000-0000-4000-8000-000000000001'
const fill = (p: string) => p.replace(/:[A-Za-z]+(\|:[A-Za-z]+)?/g, ID)

beforeAll(async () => {
  const h = await createTestApp('nativeapi')
  app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie
  userCookie = (await createUser(db, app, 'plainuser')).cookie
  inv = buildInventory(app)
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

const PUBLIC = new Set([
  'GET /api/v1/health', 'GET /api/v1/config', 'POST /api/v1/webhooks/:integrationId/:token', 'GET /api/v1/auth/status', 'POST /api/v1/auth/setup', 'POST /api/v1/auth/login',
  'POST /api/v1/auth/native/login', 'POST /api/v1/auth/native/refresh', 'GET /api/v1/auth/native/capabilities', 'POST /api/v1/auth/pair/start', 'POST /api/v1/auth/pair/poll',
  'POST /api/v1/federation/invites/consume', 'POST /api/v1/federation/invites/verify',
])

describe('route inventory', () => {
  it('finds the API surface and classifies every route', () => {
    expect(inv.length).toBeGreaterThan(120)
    expect(new Set(inv.map((r) => r.auth))).toEqual(new Set(['public', 'session', 'admin', 'signed_token', 'federation_credential']))
  })
  it('only the documented routes are public', () => {
    expect(new Set(inv.filter((r) => r.auth === 'public').map((r) => `${r.method} ${r.path}`))).toEqual(PUBLIC)
  })
  it('the written inventory (docs/wave-iii/NATIVE_API.md) lists every route', () => {
    const doc = ['wave-iii', 'wave-iv', 'wave-v', 'wave-vi', 'wave-viii', 'wave-ix', 'wave-xi'].map((w) => readFileSync(join(__dirname, `../../../docs/${w}/NATIVE_API.md`), 'utf8')).join('\n')
    const missing = inv.filter((r) => !doc.includes(`\`${r.method} ${r.path}\``)).map((r) => `${r.method} ${r.path}`)
    expect(missing).toEqual([])
  })
})

describe('authentication is enforced as classified (probed without credentials)', () => {
  it('no session/admin/federation/signed-token route answers an anonymous request with data', async () => {
    const leaks: string[] = []
    for (const r of inv.filter((x) => x.auth !== 'public')) {
      const res = await app.inject({ method: r.method as 'GET', url: fill(r.path), ...(r.method !== 'GET' ? { payload: {} } : {}) })
      if (![400, 401, 403].includes(res.statusCode) && !(r.auth === 'signed_token' && res.statusCode === 404)) leaks.push(`${r.method} ${r.path} → ${res.statusCode}`)
    }
    expect(leaks).toEqual([])
  }, 60000)

  it('admin routes refuse an ordinary signed-in user and accept an admin', async () => {
    for (const r of inv.filter((x) => x.auth === 'admin' && x.method === 'GET')) {
      const asUser = await app.inject({ method: 'GET', url: fill(r.path), headers: { cookie: userCookie } })
      expect(asUser.statusCode, r.path).toBe(403)
      const asAdmin = await app.inject({ method: 'GET', url: fill(r.path), headers: { cookie: adminCookie } })
      expect(asAdmin.statusCode, r.path).toBeLessThan(500)
      expect(asAdmin.statusCode, r.path).not.toBe(403)
    }
  })
})

describe('regression: metadata match/search were reachable without signing in', () => {
  it('anonymous and ordinary users cannot search providers or rewrite an item\'s metadata; admins can reach them', async () => {
    const { mediaItems, libraries } = await import('../src/db/schema')
    const { eq } = await import('drizzle-orm')
    const now = new Date().toISOString()
    const libId = crypto.randomUUID(); const itemId = crypto.randomUUID()
    const [node] = await db.select({ id: (await import('../src/db/schema')).nodes.id }).from((await import('../src/db/schema')).nodes).limit(1)
    await db.insert(libraries).values({ id: libId, node_id: node.id, name: 'L', kind: 'movies', root_path: dir, scan_status: 'idle', created_at: now, updated_at: now })
    await db.insert(mediaItems).values({ id: itemId, library_id: libId, node_id: node.id, kind: 'movie', title: 'Secret Title', created_at: now, updated_at: now } as never)
    const call = (cookie?: string) => Promise.all([
      app.inject({ method: 'GET', url: `/api/v1/media/${itemId}/metadata/search`, headers: cookie ? { cookie } : {} }),
      app.inject({ method: 'POST', url: `/api/v1/media/${itemId}/metadata/match`, headers: cookie ? { cookie } : {}, payload: { providerId: 'tmdb', externalId: '1' } }),
    ])
    const anon = await call(); expect(anon.map((r) => r.statusCode)).toEqual([401, 401])
    expect(JSON.stringify(anon.map((r) => r.body))).not.toContain('Secret Title')
    const user = await call(userCookie); expect(user.map((r) => r.statusCode)).toEqual([403, 403])
    const admin = await call(adminCookie); expect(admin[0].statusCode).toBe(200)
    const [row] = await db.select().from(mediaItems).where(eq(mediaItems.id, itemId)); expect(row.title).toBe('Secret Title')
  })
})

describe('native-client contract', () => {
  const NATIVE: Array<[string, string]> = [
    ['GET', '/api/v1/auth/status'], ['POST', '/api/v1/auth/login'], ['POST', '/api/v1/auth/logout'],
    ['GET', '/api/v1/home'], ['GET', '/api/v1/libraries'], ['GET', '/api/v1/search'],
    ['POST', '/api/v1/media/:id/playback-decision'], ['GET', '/api/v1/media-files/:id/stream'],
    ['GET', '/api/v1/media-files/:id/transcode'], ['GET', '/api/v1/media-files/:id/subtitles/:streamId'],
    ['GET', '/api/v1/media/:id/sources'], ['POST', '/api/v1/media/:id/failover'],
  ]
  it('every documented native endpoint exists', () => {
    const have = new Set(inv.map((r) => `${r.method} ${r.path}`))
    expect(NATIVE.filter(([m, p]) => !have.has(`${m} ${p}`))).toEqual([])
  })
  it('success and error envelopes are uniform: {ok:true,data} / {ok:false,error}', async () => {
    const good = (await app.inject({ method: 'GET', url: '/api/v1/home', headers: { cookie: userCookie } })).json()
    expect(good.ok).toBe(true); expect(good).toHaveProperty('data')
    const bad = (await app.inject({ method: 'GET', url: '/api/v1/home' })).json()
    expect(bad.ok).toBe(false); expect(typeof bad.error).toBe('string')
    const bad2 = (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'x', password: 'y' } })).json()
    expect(bad2.ok).toBe(false)
  })
  it('auth responses carry the user shape native clients rely on (displayName, not display_name)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'plainuser', password: 'password123' } })
    expect(res.json().data.user).toMatchObject({ username: 'plainuser', role: 'user' })
    expect(res.json().data.user).toHaveProperty('displayName')
  })
  it('a cookie session token presented as Bearer is not a credential (native clients use device sessions: see nativeAuth.test.ts)', async () => {
    const cookie = userCookie.split('=')[1]
    const res = await app.inject({ method: 'GET', url: '/api/v1/home', headers: { authorization: `Bearer ${cookie}` } })
    expect(res.statusCode).toBe(401)
  })
})
