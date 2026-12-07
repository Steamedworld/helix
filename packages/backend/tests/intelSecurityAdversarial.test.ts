/**
 * Wave VIII-Q workstream H — adversarial negative tests added by the security review.
 * No model is downloaded or used: providers are throwaway loopback servers or the test hash provider.
 *
 *  S-1  a provider that returns huge or tiny magnitudes must not be able to store NaN/zero vectors
 *  S-2  a provider that returns inconsistent vector indexes must be refused (it decides which document a vector belongs to)
 *  S-3  a DISABLED engine performs no model work at all, however it is nudged (reindex, tick, search, every member route)
 *  S-4  endpoint guard: spellings and hostnames that must never receive model traffic
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { rebuildSearchIndex, reindexMediaItem } from '../src/services/library/searchIndex'
import { searchLibrary } from '../src/services/library/search'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'
import { guardEndpoint, EndpointRefused } from '../src/services/intel/providers/endpointGuard'
import { createHttpEmbeddingProvider, normalise } from '../src/services/intel/providers/httpEmbedding'
import { MODEL_PROFILES } from '../src/services/intel/providers/modelProfiles'

const e5 = MODEL_PROFILES['multilingual-e5-small']

function countingProvider(handler?: (body: string) => unknown): Promise<{ origin: string; hits: () => number; close: () => Promise<void> }> {
  let n = 0
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        n++
        const count = (JSON.parse(body).input as string[]).length
        const data = handler ? handler(body) : Array.from({ length: count }, (_, i) => ({ index: i, embedding: Array.from({ length: 384 }, (_, k) => (k === 0 ? 1 : 0.5)) }))
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ data }))
      })
    })
    server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => n, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()) }) }))
  })
}

describe('S-1 vector sanitation', () => {
  it('never produces NaN, zero or infinite components, whatever magnitudes a provider sends', () => {
    for (const v of [[1e200, 1e200], [3e38, 3e38], [1e-30, 1e-30], [1e-200, 5e-201], [Number.MAX_VALUE, -Number.MAX_VALUE], [1, 2, 3]]) {
      const out = normalise(v)
      expect(Array.from(out).every(Number.isFinite), JSON.stringify(v)).toBe(true)
      expect(Math.hypot(...Array.from(out))).toBeCloseTo(1, 5)
    }
    // direction is preserved at every scale
    const a = normalise([1e200, 2e200]), b = normalise([1, 2])
    expect(a[0]).toBeCloseTo(b[0], 6)
    expect(a[1]).toBeCloseTo(b[1], 6)
  })
  it('still refuses non-numbers and the zero vector', () => {
    expect(() => normalise([0, 0, 0])).toThrow()
    expect(() => normalise([1, NaN])).toThrow()
    expect(() => normalise([1, Infinity])).toThrow()
    expect(() => normalise([1, '2' as unknown as number])).toThrow()
  })
})

describe('S-2 response index integrity', () => {
  it('refuses duplicate, missing-out-of-range, fractional and partial indexes; accepts a permutation and absent indexes', async () => {
    const vecOf = (k: number) => Array.from({ length: 384 }, (_, i) => (i === k ? 1 : 0.1))
    let mode = 'dup'
    const srv = await countingProvider(() => {
      if (mode === 'dup') return [{ index: 0, embedding: vecOf(0) }, { index: 0, embedding: vecOf(1) }]
      if (mode === 'range') return [{ index: 0, embedding: vecOf(0) }, { index: 7, embedding: vecOf(1) }]
      if (mode === 'neg') return [{ index: -1, embedding: vecOf(0) }, { index: 1, embedding: vecOf(1) }]
      if (mode === 'frac') return [{ index: 0.5, embedding: vecOf(0) }, { index: 1, embedding: vecOf(1) }]
      if (mode === 'partial') return [{ index: 0, embedding: vecOf(0) }, { embedding: vecOf(1) }]
      if (mode === 'swap') return [{ index: 1, embedding: vecOf(1) }, { index: 0, embedding: vecOf(0) }]
      return [{ embedding: vecOf(0) }, { embedding: vecOf(1) }]
    })
    const db = { run: () => undefined } as unknown as TestDb
    try {
      const p = createHttpEmbeddingProvider(db, e5, { endpoint: srv.origin, model: 'm' })
      for (const m of ['dup', 'range', 'neg', 'frac', 'partial']) {
        mode = m
        await expect(p.embedDocuments(['a', 'b']), m).rejects.toMatchObject({ code: 'invalid_response' })
      }
      mode = 'swap'
      const swapped = await p.embedDocuments(['a', 'b'])
      expect(swapped[0][0]).toBeGreaterThan(swapped[0][1]) // vector 0 belongs to document 0 although it arrived second
      mode = 'absent'
      expect((await p.embedDocuments(['a', 'b'])).length).toBe(2)
    } finally { await srv.close() }
  })
})

describe('S-3 a disabled engine does no model work', () => {
  let app: TestApp, db: TestDb, localNodeId: string, testDir: string, alice: { id: string; cookie: string }
  let lib: string
  const ids: string[] = []

  beforeAll(async () => {
    ;({ app, db, localNodeId, testDir } = await createTestApp('intel-sec-off'))
    alice = await createUser(db, app, 'alice')
    lib = await createLocalLibrary(db, localNodeId, 'Lib', join(testDir, 'lib'))
    await grant(db, lib, alice.id)
    ids.push(...seedItems(db, Array.from({ length: 12 }, (_, i) => ({ library: lib, title: `Harbour ${i}`, overview: `A lighthouse keeper story number ${i} about grief.` }))))
    rebuildSearchIndex(db)
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  const embeddingTables = () => ({
    docs: db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_docs`)!.n,
    vecs: db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings`)!.n,
  })
  const nudge = async (rt: ReturnType<typeof getIntelRuntime>) => {
    reindexMediaItem(db, ids[0])
    rebuildSearchIndex(db)
    rt.noteChanged(null)
    rt.noteChanged([ids[1]])
    await rt.tick()
    await new Promise((r) => setTimeout(r, 700)) // longer than the 500 ms reindex debounce
    await rt.tick()
    await searchLibrary(db, { query: 'lighthouse grief', mode: 'hybrid', explain: true, limit: 10, offset: 0, viewableLibraryIds: [lib], userId: alice.id })
  }

  it('configured provider + enabled=false: no request is ever sent, nothing is indexed, every member route is 404', async () => {
    const srv = await countingProvider()
    try {
      writeSettings(db, { enabled: false, embedding: { profile: 'multilingual-e5-small', endpoint: srv.origin, model: 'm', lanApproval: null }, semanticWeight: 1 })
      const rt = getIntelRuntime(db)
      rt.pauseMs = 0
      rt.reconfigure()
      await nudge(rt)
      expect(srv.hits()).toBe(0)
      expect(embeddingTables()).toEqual({ docs: 0, vecs: 0 })
      expect(rt.status()).toMatchObject({ enabled: false, configured: false })
      const hybrid = await searchLibrary(db, { query: 'lighthouse', mode: 'hybrid', limit: 5, offset: 0, viewableLibraryIds: [lib], userId: alice.id })
      expect(hybrid.ids.length).toBeGreaterThan(0) // lexical still works: the fallback is silent, not an error
      const g = (url: string) => app.inject({ method: 'GET', url, headers: { cookie: alice.cookie } })
      const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { cookie: alice.cookie }, ...(payload ? { payload } : {}) })
      // 'similar' is deliberately always available (capabilities.similar = true): with the engine off it is the model-free metadata method.
      const sim = await g(`/api/v1/discover/similar/${ids[0]}`)
      expect(sim.statusCode).toBe(200)
      expect(JSON.parse(sim.body).data.method === 'metadata' || JSON.parse(sim.body).data.method === null).toBe(true)
      for (const url of ['/api/v1/discover/themes', `/api/v1/discover/constellation?focus=${ids[0]}`, '/api/v1/discover/curator', '/api/v1/discover/curator/profile']) {
        expect((await g(url)).statusCode, url).toBe(404)
      }
      expect((await send('PUT', '/api/v1/discover/curator/consent', { enabled: true })).statusCode).toBe(404)
      expect((await send('DELETE', '/api/v1/discover/curator/profile')).statusCode).toBe(404)
      expect((await send('POST', '/api/v1/discover/curator/programme', { minutes: 120 })).statusCode).toBe(404)
      expect((await send('POST', '/api/v1/discover/ask', { query: 'sad films' })).statusCode).toBe(404)
      expect((await send('DELETE', '/api/v1/discover/ask/anything')).statusCode).toBe(404)
      expect(embeddingTables()).toEqual({ docs: 0, vecs: 0 })
      expect(srv.hits()).toBe(0)
    } finally { await srv.close() }
  })

  it('control: the same server IS contacted once enabled, and goes silent again the moment it is disabled', async () => {
    const srv = await countingProvider()
    try {
      const rt = getIntelRuntime(db)
      writeSettings(db, { enabled: true, embedding: { profile: 'multilingual-e5-small', endpoint: srv.origin, model: 'm', lanApproval: null }, semanticWeight: 1 })
      // Deterministic governor input: the live load average of a busy test machine would (correctly) hold indexing.
      rt.setSignalsForTests(() => ({ now: new Date(), load1: 0, cores: 4, activeConversions: 0 }))
      rt.reconfigure()
      await rt.tick()
      expect(srv.hits()).toBeGreaterThan(0)
      expect(embeddingTables().vecs).toBe(ids.length)
      const before = srv.hits()
      writeSettings(db, { enabled: false, embedding: { profile: 'multilingual-e5-small', endpoint: srv.origin, model: 'm', lanApproval: null }, semanticWeight: 1 })
      rt.reconfigure()
      await nudge(rt)
      expect(srv.hits()).toBe(before)
      expect(rt.semanticAvailable).toBe(false)
      await expect(rt.embedQuery('anything')).rejects.toMatchObject({ code: 'unavailable' })
      expect(srv.hits()).toBe(before)
    } finally { getIntelRuntime(db).setSignalsForTests(null); await srv.close() }
  })
})

describe('S-4 endpoint guard: destinations that must never receive model traffic', () => {
  it('refuses wildcard, private, link-local, metadata, look-alike and scheme tricks', () => {
    const bad = [
      'http://0.0.0.0:8080', 'http://[::]:8080', 'http://10.1.2.3', 'http://172.16.0.1', 'http://192.168.0.1', 'http://100.64.0.1',
      'http://169.254.169.254', 'http://[fe80::1]', 'http://[fd00::1]', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example',
      'http://evil.example#@127.0.0.1', 'http://127.0.0.1@evil.example', 'http://evil.example@127.0.0.1', 'https://huggingface.co',
      'javascript:alert(1)', 'data:text/plain,hi', 'gopher://127.0.0.1', 'http://127.0.0.1/..%2f', 'http://127.0.0.1:99999',
    ]
    for (const b of bad) expect(() => guardEndpoint(b), b).toThrow(EndpointRefused)
  })
  it('accepts only genuine loopback spellings (WHATWG normalises numeric forms to 127.x)', () => {
    for (const ok of ['http://127.0.0.1:8089', 'http://localhost:8089', 'http://[::1]:8089', 'http://127.1:8089', 'http://2130706433:8089']) {
      expect(guardEndpoint(ok).mode, ok).toBe('loopback')
    }
  })
  it('a LAN approval cannot be borrowed by another host, port or scheme', () => {
    const approval = { endpoint: 'http://192.168.1.10:8080', ip: '192.168.1.10', disclosure: 'catalog-text-and-queries' as const, approvedAt: 'x' }
    for (const other of ['http://192.168.1.10:8081', 'https://192.168.1.10:8080', 'http://192.168.1.11:8080', 'http://192.168.1.10.evil.example:8080']) {
      expect(() => guardEndpoint(other, approval), other).toThrow(EndpointRefused)
    }
  })
})

describe('S-1b stored vectors are re-checked at query time', () => {
  it('a NaN or infinite vector already in the table can never appear in, or reorder, a ranking', async () => {
    const { scopedNearest, putEmbedding } = await import('../src/services/intel/embeddingStore')
    const { makeScope } = await import('../src/services/intel/scope')
    const t = await createTestApp('intel-sec-nan')
    try {
      const lib = await createLocalLibrary(t.db, t.localNodeId, 'L', join(t.testDir, 'l'))
      const [a, b, c] = seedItems(t.db, [{ library: lib, title: 'A', overview: 'x' }, { library: lib, title: 'B', overview: 'y' }, { library: lib, title: 'C', overview: 'z' }])
      const unit = (x: number, y: number) => Float32Array.from([x, y])
      putEmbedding(t.db, a, 'k', unit(1, 0), 'h')
      putEmbedding(t.db, b, 'k', Float32Array.from([NaN, NaN]), 'h')
      putEmbedding(t.db, c, 'k', Float32Array.from([Infinity, 0]), 'h')
      const hits = await scopedNearest(t.db, unit(1, 0), 'k', { scope: makeScope([lib]), k: 10 })
      expect(hits.map((h) => h.mediaItemId)).toEqual([a])
    } finally { await t.app.close(); rmSync(t.testDir, { recursive: true, force: true }) }
  })
})

describe('S-5 pathological question text stays cheap', () => {
  it('planning a maximum-length hostile question is bounded (no regex blow-up), for several shapes', async () => {
    const { planQuery, MAX_QUERY } = await import('../src/services/intel/ask/planner')
    const { makeScope } = await import('../src/services/intel/scope')
    const t = await createTestApp('intel-sec-redos')
    try {
      const lib = await createLocalLibrary(t.db, t.localNodeId, 'L', join(t.testDir, 'l'))
      seedItems(t.db, [{ library: lib, title: 'Harbour', overview: 'grief' }])
      const shapes = [
        'a'.repeat(5000), 'a '.repeat(2500), 'like ' + 'a '.repeat(2000), 'with ' + 'x'.repeat(5000), 'before ' + '1'.repeat(5000),
        '19'.repeat(2500) + 's', '(' .repeat(3000), '\\'.repeat(3000), 'é'.repeat(5000), ' '.repeat(5000) + 'x', 'between ' + '9 '.repeat(2000) + 'and',
        '1980s '.repeat(800), 'under ' + '9'.repeat(3000) + ' hours', 'not '.repeat(1200) + 'sad',
      ]
      planQuery(t.db, makeScope([lib]), 'grief films without violence under 2 hours like Harbour from the 1980s by someone') // first call pays one-time lexicon setup
      for (const q of shapes) {
        const t0 = performance.now()
        const plan = planQuery(t.db, makeScope([lib]), q)
        const ms = performance.now() - t0
        expect(ms, `${q.slice(0, 20)}… took ${ms | 0} ms`).toBeLessThan(250)
        expect(plan).toBeTruthy()
      }
      expect(MAX_QUERY).toBeLessThanOrEqual(300)
    } finally { await t.app.close(); rmSync(t.testDir, { recursive: true, force: true }) }
  })
})

describe('S-6 local embedding server: no telemetry', () => {
  it('forces ORT_DISABLE_TELEMETRY=1 (and offline hub) before onnxruntime is imported', async () => {
    const { readFileSync } = await import('fs')
    const src = readFileSync(join(__dirname, '../bench/embed-server/server.py'), 'utf8')
    const lines = src.split('\n')
    const setAt = lines.findIndex((l) => /^os\.environ\["ORT_DISABLE_TELEMETRY"\]\s*=\s*"1"/.test(l))
    // Wave VIII-R: onnxruntime is imported only inside the worker process (indented), never by the supervisor that owns the port.
    const importAt = lines.findIndex((l) => /^\s*(import onnxruntime|from onnxruntime)/.test(l))
    expect(lines.findIndex((l) => /^(import onnxruntime|from onnxruntime)/.test(l))).toBe(-1)
    expect(setAt).toBeGreaterThan(-1)
    expect(importAt).toBeGreaterThan(setAt)
    expect(lines.findIndex((l) => /^os\.environ\["HF_HUB_OFFLINE"\]\s*=\s*"1"/.test(l))).toBeLessThan(importAt)
    expect(src).not.toMatch(/setdefault\("ORT_DISABLE_TELEMETRY"/) // an inherited "0" must not re-enable it
    expect(src).toMatch(/HTTPServer\(\("127\.0\.0\.1"/) // loopback bind
  })
})
