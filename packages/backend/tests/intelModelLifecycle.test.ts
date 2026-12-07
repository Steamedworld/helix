/**
 * Wave VIII-R: the Helix side of the model-server lifecycle. A model server that loads on demand answers 503 while it loads
 * and 429 when its bounded queue is full. Those are normal states: search falls back to lexical at once and says why, and the
 * circuit breaker is NOT tripped (it is for real faults). Real HTTP over loopback; no model, no onnxruntime.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import { createHttpEmbeddingProvider } from '../src/services/intel/providers/httpEmbedding'
import { MODEL_PROFILES } from '../src/services/intel/providers/modelProfiles'
import { ProviderError } from '../src/services/intel/providers/types'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { createTestApp, type TestApp, type TestDb } from './helpers/fixtures'
import { rmSync } from 'fs'

const profile = MODEL_PROFILES['multilingual-e5-small']

describe('model server lifecycle states (Helix side)', () => {
  let srv: http.Server, endpoint: string
  let mode: 'loading' | 'busy' | 'ok' | 'broken' = 'loading'
  let hits = 0
  beforeAll(async () => {
    srv = http.createServer((req, res) => {
      req.resume(); hits++
      req.on('end', () => {
        if (mode === 'loading') { res.writeHead(503, { 'retry-after': '2' }).end('{"error":"loading"}'); return }
        if (mode === 'busy') { res.writeHead(429).end('{"error":"busy"}'); return }
        if (mode === 'broken') { res.writeHead(500).end('{}'); return }
        const v = Array.from({ length: profile.dims }, (_, i) => (i === 0 ? 1 : 0))
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ index: 0, embedding: v }] }))
      })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    endpoint = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  })
  afterAll(() => { srv.close() })

  const provider = (db: TestDb) => createHttpEmbeddingProvider(db as never, profile, { endpoint, model: 'm' })

  describe('provider', () => {
    let app: TestApp, db: TestDb, testDir: string
    beforeAll(async () => { ;({ app, db, testDir } = await createTestApp('intel-lifecycle')) })
    afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

    it('503 becomes ProviderError "loading" and 429 becomes "busy"; a 500 stays "unavailable"', async () => {
      const p = provider(db)
      mode = 'loading'
      await expect(p.embedQuery('x')).rejects.toMatchObject({ code: 'loading' })
      mode = 'busy'
      await expect(p.embedQuery('x')).rejects.toMatchObject({ code: 'busy' })
      mode = 'broken'
      await expect(p.embedQuery('x')).rejects.toMatchObject({ code: 'unavailable' })
    })

    it('a model that is still loading never opens the circuit breaker, however often it is asked', async () => {
      const rt = getIntelRuntime(db)
      rt.setProviderForTests(provider(db), true)
      rt.stop()
      mode = 'loading'
      for (let i = 0; i < 8; i++) await expect(rt.embedQuery('q')).rejects.toBeInstanceOf(ProviderError)
      expect(rt.breaker.isOpen).toBe(false)
      expect(rt.semanticAvailable).toBe(true)
      // control: real faults DO open it
      mode = 'broken'
      for (let i = 0; i < 3; i++) await expect(rt.embedQuery('q')).rejects.toMatchObject({ code: 'unavailable' })
      expect(rt.breaker.isOpen).toBe(true)
      rt.breaker.reset()
      // and once the model is ready, queries work again immediately
      mode = 'ok'
      const v = await rt.embedQuery('q')
      expect(v.length).toBe(profile.dims)
    })
  })
})
