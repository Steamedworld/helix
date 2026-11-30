import { describe, it, expect, beforeEach, vi } from 'vitest'
import { upsertWatchState, resolveProgressConflict, resetProgressState, onProgressConflict, isProgressConflicted } from './watchstate'

type Call = { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[]
let server: { revision: number; position: number; writer: string }

function ws(over: Record<string, unknown> = {}) {
  return { id: 'w', user_id: 'u', media_item_id: 'm1', position_seconds: server.position, duration_seconds: 100, completed: false, updated_at: 'x', revision: server.revision, ...over }
}
beforeEach(() => {
  resetProgressState(); calls = []; server = { revision: 3, position: 50, writer: 'web' }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'; const body = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ url, method, body })
    if (method === 'GET') return { json: async () => ({ ok: true, data: ws() }) }
    // PUT: emulate the Home's revision rules
    if (typeof body.base_revision === 'number' && !body.force && body.base_revision !== server.revision && server.writer !== 'web') {
      return { json: async () => ({ ok: false, error: 'conflict', code: 'progress_conflict', current: ws() }) }
    }
    server.revision++; server.position = body.position_seconds; server.writer = 'web'
    return { json: async () => ({ ok: true, data: ws() }) }
  }))
})

describe('web progress revisions', () => {
  it('learns the current revision before its first write and then sends base_revision', async () => {
    const r = await upsertWatchState('m1', { position_seconds: 60 })
    expect(r.ok).toBe(true)
    expect(calls[0].method).toBe('GET')
    expect(calls[1].body?.base_revision).toBe(3)
    await upsertWatchState('m1', { position_seconds: 70 })
    expect(calls.at(-1)!.body?.base_revision).toBe(4)
  })
  it('a conflict keeps the newer progress, latches, and never retries automatically', async () => {
    await upsertWatchState('m1', { position_seconds: 60 })
    server = { revision: 9, position: 900, writer: 'dev:tv' } // another device advanced it
    const seen: number[] = []; onProgressConflict((c) => seen.push(c.current.position_seconds))
    const r = await upsertWatchState('m1', { position_seconds: 65 })
    expect(r.ok).toBe(false); expect('conflict' in r && r.conflict.current.position_seconds).toBe(900)
    expect(server.position).toBe(900); expect(seen).toEqual([900]); expect(isProgressConflicted('m1')).toBe(true)
    const n = calls.length
    await upsertWatchState('m1', { position_seconds: 66 }); await upsertWatchState('m1', { position_seconds: 67 })
    expect(calls.length).toBe(n) // no network traffic while latched: no retry storm
    expect(server.position).toBe(900)
  })
  it('adopting the newer progress resumes writes from the new revision', async () => {
    await upsertWatchState('m1', { position_seconds: 60 })
    server = { revision: 9, position: 900, writer: 'dev:tv' }
    await upsertWatchState('m1', { position_seconds: 65 })
    resolveProgressConflict('m1', 'adopt')
    const r = await upsertWatchState('m1', { position_seconds: 910 })
    expect(r.ok).toBe(true); expect(calls.at(-1)!.body?.base_revision).toBe(9)
  })
  it('keeping this device is an explicit overwrite sent once as force', async () => {
    await upsertWatchState('m1', { position_seconds: 60 })
    server = { revision: 9, position: 900, writer: 'dev:tv' }
    await upsertWatchState('m1', { position_seconds: 65 })
    resolveProgressConflict('m1', 'keep')
    const r = await upsertWatchState('m1', { position_seconds: 65 })
    expect(r.ok).toBe(true); expect(calls.at(-1)!.body?.force).toBe(true)
    await upsertWatchState('m1', { position_seconds: 70 })
    expect(calls.at(-1)!.body?.force).toBeUndefined()
  })
  it('mark-watched / reset are deliberate and bypass conflict detection', async () => {
    await upsertWatchState('m1', { position_seconds: 60 })
    server = { revision: 9, position: 900, writer: 'dev:tv' }
    await upsertWatchState('m1', { position_seconds: 100, completed: true }, 'deliberate')
    expect(calls.at(-1)!.body?.force).toBe(true); expect(calls.at(-1)!.body?.base_revision).toBeUndefined()
    expect(server.position).toBe(100)
  })
})
