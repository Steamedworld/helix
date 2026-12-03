import { describe, it, expect, vi, afterEach } from 'vitest'
import { apiFetch } from './client'

afterEach(() => { vi.restoreAllMocks() })
const spy = () => vi.spyOn(globalThis, 'fetch').mockResolvedValue({ json: async () => ({ ok: true, data: {} }) } as Response)

describe('apiFetch content type', () => {
  it('omits Content-Type on bodiless requests (DELETE, empty POST) which the server rejects with 400', async () => {
    const f = spy()
    await apiFetch('/x', { method: 'DELETE' })
    expect((f.mock.calls[0][1]!.headers as Record<string, string>)['Content-Type']).toBeUndefined()
  })
  it('sends JSON content type when there is a body, and keeps an explicit header', async () => {
    const f = spy()
    await apiFetch('/x', { method: 'POST', body: '{}' })
    expect((f.mock.calls[0][1]!.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    await apiFetch('/x', { method: 'POST', body: 'a', headers: { 'Content-Type': 'text/plain' } })
    expect((f.mock.calls[1][1]!.headers as Record<string, string>)['Content-Type']).toBe('text/plain')
  })
})
