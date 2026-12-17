/**
 * Wave X (D-5): the one-time production setup token. A fresh Home must not be claimable by whoever reaches it first.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, rmSync, readFileSync, existsSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { bootstrap } from '../src/bootstrap'
import { buildServer } from '../src/server'
import { provisionSetupToken, checkSetupToken, resetSetupTokenForTests, MIN_TOKEN_LENGTH } from '../src/services/auth/setupToken'

let dir: string, app: ReturnType<typeof buildServer>
const body = (extra: object = {}) => ({ username: 'owner', password: 'a-good-passphrase', ...extra })
const setup = (payload: object, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url: '/api/v1/auth/setup', payload, headers })
const saved = { ...process.env }

beforeEach(async () => {
  resetSetupTokenForTests()
  delete process.env.HELIX_SETUP_TOKEN
  process.env.HELIX_REQUIRE_SETUP_TOKEN = '1'
  dir = join(tmpdir(), `helix-setuptoken-${crypto.randomUUID()}`); mkdirSync(dir, { recursive: true })
  const db = createDb(join(dir, 'h.db')); runMigrations(db, join(__dirname, '../drizzle'))
  const node = await bootstrap(db, dir)
  app = buildServer(db, node, 'http://localhost:3001', dir); await app.ready()
})
afterEach(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); resetSetupTokenForTests() })

describe('setup token', () => {
  it('is not required outside production unless asked, so development and the existing suites are unchanged', async () => {
    delete process.env.HELIX_REQUIRE_SETUP_TOKEN; process.env.NODE_ENV = 'test'
    expect(checkSetupToken(undefined)).toBe('not_required')
    expect((await setup(body())).statusCode).toBe(200)
  })

  it('is required in production, and cannot be switched off by the opt-in flag', () => {
    delete process.env.HELIX_REQUIRE_SETUP_TOKEN; process.env.NODE_ENV = 'production'; process.env.HELIX_REQUIRE_SETUP_TOKEN = '0'
    expect(checkSetupToken(undefined)).toBe('unprovisioned')
  })

  it('fails closed when none was provisioned, and status tells clients a token is needed', async () => {
    expect((await setup(body())).statusCode).toBe(403)
    const st = (await app.inject({ method: 'GET', url: '/api/v1/auth/status' })).json().data
    expect(st).toMatchObject({ setupRequired: true, setupTokenRequired: true })
  })

  it('generates an owner-only token file, never logs or returns the value, and accepts it exactly once', async () => {
    const t = provisionSetupToken(dir)!
    expect(t.source).toBe('file')
    expect(statSync(t.file!).mode & 0o077).toBe(0)
    const token = readFileSync(t.file!, 'utf8').trim()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect((await setup(body())).statusCode).toBe(403)                       // missing
    const wrong = await setup(body({ setupToken: 'x'.repeat(64) }))
    expect(wrong.statusCode).toBe(403); expect(wrong.body).not.toContain(token)
    const ok = await setup(body({ setupToken: token }))
    expect(ok.statusCode).toBe(200)
    expect(existsSync(t.file!)).toBe(false)                                  // consumed
    expect((await setup(body({ username: 'second', setupToken: token }))).statusCode).toBe(409) // setup already complete
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/status' })).json().data.setupTokenRequired).toBe(false)
  })

  it('accepts the token in a header, and an operator-supplied HELIX_SETUP_TOKEN', async () => {
    process.env.HELIX_SETUP_TOKEN = 'operator-chosen-token-0123456789'
    expect(provisionSetupToken(dir)).toEqual({ source: 'env' })
    expect(existsSync(join(dir, 'setup-token'))).toBe(false)
    expect((await setup(body(), { 'x-helix-setup-token': 'operator-chosen-token-0123456789' })).statusCode).toBe(200)
  })

  it('refuses a short operator token', () => {
    process.env.HELIX_SETUP_TOKEN = 'short'
    expect(() => provisionSetupToken(dir)).toThrow(new RegExp(String(MIN_TOKEN_LENGTH)))
  })

  it('throttles repeated wrong tokens, even when the right one follows, until the window passes', async () => {
    process.env.HELIX_SETUP_TOKEN = 'operator-chosen-token-0123456789'; provisionSetupToken(dir)
    for (let i = 0; i < 5; i++) expect((await setup(body({ setupToken: `wrong-${i}` }))).statusCode).toBe(403)
    expect((await setup(body({ setupToken: 'operator-chosen-token-0123456789' }))).statusCode).toBe(429)
    expect(checkSetupToken('operator-chosen-token-0123456789', Date.now() + 11 * 60_000)).toBe('ok')
  })

  it('does not reveal anything about the token to a wrong or missing guess, and a failed guess creates no account', async () => {
    process.env.HELIX_SETUP_TOKEN = 'operator-chosen-token-0123456789'; provisionSetupToken(dir)
    const r = await setup(body({ setupToken: 'operator-chosen-token-012345678X' }))
    expect(r.body).not.toContain('operator-chosen')
    const st = (await app.inject({ method: 'GET', url: '/api/v1/auth/status' })).json().data
    expect(st.setupRequired).toBe(true)
  })
})
