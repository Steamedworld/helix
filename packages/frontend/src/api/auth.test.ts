import { describe, it, expect, vi, afterEach } from 'vitest'
import { login, getAuthStatus, normalizeUser } from './auth'

afterEach(() => { vi.unstubAllGlobals() })
const respond = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: body }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

describe('auth user shape (regression: real-browser sign-in crashed the sidebar)', () => {
  it('maps the server\'s displayName onto display_name after login', async () => {
    respond({ user: { id: 'u', username: 'alice', displayName: 'Alice A', role: 'admin' } })
    const r = await login('alice', 'x')
    expect(r.ok && r.data.user.display_name).toBe('Alice A')
  })
  it('maps it on the status call, and tolerates a signed-out null user', async () => {
    respond({ setupRequired: false, authenticated: true, user: { id: 'u', username: 'alice', displayName: 'Alice A', role: 'user' } })
    const s = await getAuthStatus()
    expect(s.ok && s.data.user?.display_name).toBe('Alice A')
    respond({ setupRequired: false, authenticated: false, user: null })
    const out = await getAuthStatus()
    expect(out.ok && out.data.user).toBeNull()
  })
  it('falls back to the username when no name is present', () => {
    expect(normalizeUser({ username: 'bob' }).display_name).toBe('bob')
    expect(normalizeUser({ username: 'bob', display_name: 'Bob' }).display_name).toBe('Bob')
  })
})
