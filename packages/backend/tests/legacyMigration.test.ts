/** Wave V Phase 2: operator view of legacy Home-wide credentials and their scoped replacements. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { eq } from 'drizzle-orm'
import { nodes } from '../src/db/schema'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'

let app: TestApp, db: TestDb, dir: string, adminCookie: string, user: { cookie: string }
const now = () => new Date().toISOString()
const get = (cookie: string) => app.inject({ method: 'GET', url: '/api/v1/nodes/legacy-migration', headers: { cookie } })
beforeAll(async () => {
  const h = await createTestApp('legacymig'); app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie
  user = await createUser(db, app, 'viewer')
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('legacy Trusted Home migration status', () => {
  it('is admin-only and empty when nothing is legacy', async () => {
    expect((await get(user.cookie)).statusCode).toBe(403)
    const r = (await get(adminCookie)).json().data
    expect(r.legacyCount).toBe(0); expect(r.warning).toBeNull(); expect(r.canRetireNow).toBe(false)
  })
  it('walks needs_repairing -> awaiting first use -> verified, and only then offers retirement; never exposes secrets', async () => {
    await db.insert(nodes).values({ id: 'legacy-peer-1', name: 'Aunt Home', kind: 'remote', status: 'unknown', federation_token_hash: 'SECRETHASH', created_at: now(), updated_at: now() })
    let r = (await get(adminCookie)).json().data
    expect(r.legacyCount).toBe(1); expect(r.peers[0].status).toBe('needs_repairing'); expect(r.warning).toMatch(/Home-wide/); expect(r.canRetireNow).toBe(false)
    await db.insert(nodes).values({ id: 'scoped-peer-1', name: 'aunt home', kind: 'remote', status: 'unknown', pairing_origin: 'inbound_invite', federation_token_hash: 'H2', created_at: now(), updated_at: now() })
    r = (await get(adminCookie)).json().data
    expect(r.peers[0].status).toBe('replacement_awaiting_first_use')
    await db.update(nodes).set({ credential_confirmed_at: Date.now() }).where(eq(nodes.id, 'scoped-peer-1'))
    r = (await get(adminCookie)).json().data
    expect(r.peers[0].status).toBe('replacement_verified_no_shares'); expect(r.canRetireNow).toBe(false)
    const raw = JSON.stringify(r)
    expect(raw).not.toContain('SECRETHASH'); expect(raw).not.toContain('H2')
    // The legacy credential is untouched by the report.
    const [n] = await db.select().from(nodes).where(eq(nodes.id, 'legacy-peer-1'))
    expect(n.federation_token_hash).toBe('SECRETHASH')
  })
})
