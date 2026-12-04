/** The benchmark itself is under test: frozen inputs, metrics, and the preregistered decision rule's negative control. */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { frozenManifest } from '../bench/freeze'
import { ndcgAt, recallAt, reciprocalRank, pairedBootstrap, kendallTau } from '../bench/metrics'
import { runBenchmark } from '../bench/runner'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'

describe('frozen benchmark inputs', () => {
  it('regenerates byte-identically (bump the version to change them)', () => {
    const m = frozenManifest()
    const frozen = JSON.parse(readFileSync(join(__dirname, '../bench/data/frozen.v1.json'), 'utf8'))
    expect(m.corpusSha256).toBe(frozen.corpusSha256)
    expect(m.queriesSha256).toBe(frozen.queriesSha256)
    expect(m.queries).toBeGreaterThanOrEqual(150)
    expect(Object.keys(m.bySplit).sort()).toEqual(['calibration', 'dev', 'heldout'])
    const published = JSON.parse(readFileSync(join(__dirname, '../bench/data/queries.v1.json'), 'utf8'))
    expect(published.length).toBe(m.queries)
  })
  it('covers the required categories, languages and traps', () => {
    const m = frozenManifest()
    for (const c of ['thematic', 'known_item', 'original_title', 'ambiguous_title', 'sparse_title', 'permission_trap', 'injection', 'negation', 'similar']) expect(m.byCategory[c], c).toBeGreaterThan(0)
    const langs = new Set(m.queriesJson.filter((q) => q.category === 'thematic').map((q) => q.lang))
    expect([...langs].sort()).toEqual(['de', 'en', 'es', 'fr'])
  })
})

describe('metrics', () => {
  it('computes graded nDCG, recall, reciprocal rank and Kendall tau', () => {
    const j = { a: 3, b: 2, c: 1 }
    expect(ndcgAt(['a', 'b', 'c'], j)).toBeCloseTo(1, 10)
    expect(ndcgAt(['x', 'y'], j)).toBe(0)
    expect(ndcgAt(['b', 'a', 'c'], j) as number).toBeLessThan(1)
    expect(ndcgAt(['a'], {})).toBeNull()
    expect(recallAt(['a', 'x', 'b'], j, 3)).toBeCloseTo(2 / 3)
    expect(reciprocalRank(['x', 'a'], j)).toBe(0.5)
    expect(kendallTau(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(1)
    expect(kendallTau(['a', 'b', 'c'], ['c', 'b', 'a'])).toBe(-1)
  })
  it('bootstrap is seeded and excludes zero for a consistent gain', () => {
    const a = Array.from({ length: 30 }, () => 0.8)
    const b = Array.from({ length: 30 }, () => 0.5)
    const r = pairedBootstrap(a, b)
    expect(r.diff).toBeCloseTo(0.3)
    expect(r.lo).toBeGreaterThan(0)
    expect(pairedBootstrap(a, b)).toEqual(r)
  })
})

describe('benchmark run', () => {
  it('B0/B1 baselines run without a provider and report semantic as NOT_RUN', async () => {
    const r = await runBenchmark({ provider: 'none' })
    expect(r.heldoutDecision.status).toBe('NOT_RUN')
    expect(Object.keys(r.systems)).toEqual(['B0', 'B1'])
    expect(r.systems.B1.overall.all.ndcg10).toBeGreaterThan(r.systems.B0.overall.all.ndcg10)
    expect(r.systems.B0.leakedHidden + r.systems.B1.leakedHidden).toBe(0)
    for (const o of r.oracle ?? []) expect(o.exactMatches).toBe(o.queries)
  }, 120_000)

  it('the test hashing embedder passes isolation but must NOT be admitted (negative control)', async () => {
    const r = await runBenchmark({ provider: 'plumbing-test-hash', embedder: createTestHashProvider(64, 'plumbing-test-hash') })
    expect(r.heldoutDecision.status).toBe('PLUMBING_ONLY')
    expect(r.provider.note).toMatch(/not evidence/)
    for (const s of Object.values(r.systems)) expect(s.leakedHidden).toBe(0)
    for (const o of r.oracle ?? []) { expect(o.exactMatches, o.system).toBe(o.queries); expect(o.meanTau).toBe(1) }
    // the rule itself must reject a non-semantic embedder if it were presented as real
    const t = r.heldoutDecision.thematicDelta!
    expect(t.diff >= 0.10 && t.lo > 0).toBe(false)
  }, 180_000)
})
