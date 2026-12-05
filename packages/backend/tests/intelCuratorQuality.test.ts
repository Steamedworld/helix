/**
 * Phase 3 recommendation-quality measurement on the synthetic benchmark corpus (ground truth by construction):
 * synthetic members who watched titles expressing two themes. Compares the shipped recommender (B0: genres and credits)
 * with the Personal Curator on theme-match precision@10, diversity and no-leak. Floors guard regressions; they are
 * not a claim about real viewers. The corpus's own themes, not a model, define "relevant".
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, createLocalLibrary, grant, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { generateCorpus, type BenchItem } from '../bench/corpus'
import { THEMES } from '../bench/vocab'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'
import { makeScope } from '../src/services/intel/scope'
import { curate } from '../src/services/intel/curator'
import { recommend } from '../src/services/viewer/recommendations'
import { updatePreferences } from '../src/services/viewer/preferences'
import '../src/services/intel/curator'

describe('Personal Curator quality on the synthetic corpus', () => {
  let app: TestApp, db: TestDb, lib: string, testDir: string
  const items: BenchItem[] = generateCorpus().filter((i) => i.visibility === 'public')
  const idOf = (i: BenchItem) => i.id
  const byId = new Map(items.map((i) => [i.id, i]))
  beforeAll(async () => {
    let localNodeId: string
    ;({ app, db, localNodeId, testDir } = await createTestApp('intel-curator-quality'))
    lib = await createLocalLibrary(db, localNodeId, 'Bench', join(testDir, 'b'))
    seedItems(db, items.map((i) => ({ id: i.id, library: lib, title: i.title, year: i.year, kind: i.kind, overview: i.overview, genres: i.genres, directors: i.directors, cast: i.cast })))
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  it('beats the shipped recommender on theme precision@10 without collapsing diversity, and never leaks', async () => {
    const themeIds = THEMES.map((t) => t.id).filter((t) => !['rivalry', 'redemption'].includes(t))
    const rich = (t: string) => items.filter((i) => i.completeness === 'rich' && i.expressed.some((e) => e.theme === t && e.primary))
    const rows: Array<{ b0: number; cur: number; b0Themes: number; curThemes: number; top: number }> = []
    for (let m = 0; m < 10; m++) {
      const a = themeIds[(m * 3) % themeIds.length], b = themeIds[(m * 3 + 7) % themeIds.length]
      const seeds = [...rich(a).slice(0, 3), ...rich(b).slice(0, 2)]
      const u = await createUser(db, app, `member${m}`)
      await grant(db, lib, u.id)
      for (const s of seeds) db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at, revision) VALUES (${randomUUID()}, ${u.id}, ${idOf(s)}, 0, 6000, 1, ${new Date().toISOString()}, 1)`)
      await updatePreferences(db, u.id, { curatorUsesHistory: true })
      const sc = makeScope([lib])
      const c = await curate(db, sc, u.id, { limit: 10 })
      const base = recommend(db, { userId: u.id, viewableLibraryIds: [lib], limit: 10 })
      const hit = (id: string) => byId.get(id)!.expressed.some((e) => e.theme === a || e.theme === b)
      const themesOf = (ids: string[]) => new Set(ids.flatMap((id) => byId.get(id)!.expressed.map((e) => e.theme)))
      const cids = c.picks.map((p) => p.mediaItemId), bids = base.map((r) => r.mediaItemId)
      expect(cids.every((i) => !seeds.some((s) => s.id === i))).toBe(true)
      const counts = new Map<string, number>()
      for (const id of cids) for (const e of byId.get(id)!.expressed) counts.set(e.theme, (counts.get(e.theme) ?? 0) + 1)
      rows.push({ b0: bids.length ? bids.filter(hit).length / 10 : 0, cur: cids.length ? cids.filter(hit).length / 10 : 0, b0Themes: themesOf(bids).size, curThemes: themesOf(cids).size, top: Math.max(0, ...counts.values()) / Math.max(1, cids.length) })
    }
    const mean = (f: (r: (typeof rows)[number]) => number) => rows.reduce((x, r) => x + f(r), 0) / rows.length
    const out = { members: rows.length, b0_precision_at_10: +mean((r) => r.b0).toFixed(3), curator_precision_at_10: +mean((r) => r.cur).toFixed(3), b0_distinct_themes: +mean((r) => r.b0Themes).toFixed(2), curator_distinct_themes: +mean((r) => r.curThemes).toFixed(2), curator_top_theme_share: +mean((r) => r.top).toFixed(2) }
    console.log('CURATOR_QUALITY', JSON.stringify(out))
    expect(out.curator_precision_at_10).toBeGreaterThanOrEqual(1.5 * out.b0_precision_at_10)
    expect(out.curator_precision_at_10).toBeGreaterThanOrEqual(0.4)
    expect(out.curator_top_theme_share).toBeLessThanOrEqual(0.9)
  }, 120000)
})
