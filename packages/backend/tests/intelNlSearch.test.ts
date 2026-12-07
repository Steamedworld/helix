/**
 * Wave VIII final refinement — interpreted ordinary search.
 * Fast title and name paths are preserved; discovery requests go through the deterministic Ask planner; every recognised
 * constraint is shown and removable; unsupported ones are disclosed; exclusions are exact; hidden libraries never shape
 * classification, results, counts, chips or relaxations (delete-hidden oracle). No model involved.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems, type SeedItem } from './helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'
import { makeScope } from '../src/services/intel/scope'
import { classifyIntent, applyEdits } from '../src/services/intel/nlSearch'
import { planQuery } from '../src/services/intel/ask/planner'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'

type Item = SeedItem & { id: string; runtime?: number }
const GRIEF = 'A widow learns to live with grief after the loss of her husband and the funeral in the village.'
const HEIST = 'A crew of thieves plans an impossible heist of a bank vault during a snowstorm.'
const WAR = 'A veteran returns from the front line to a town in ruins after the ceasefire.'
const GRIEF_WAR = 'A widow mourns her husband, a veteran killed on the battlefield, and grieves at his funeral.'

describe('Interpreted ordinary search', () => {
  let app: TestApp, db: TestDb, localNodeId: string, testDir: string
  let alice: { id: string; cookie: string }
  let pub: string, secret: string
  const search = (qs: string, cookie = alice.cookie) => app.inject({ method: 'GET', url: `/api/v1/search?${/(^|&)interpret=/.test(qs) ? qs : `${qs}&interpret=1`}`, headers: { cookie } })
  const data = (r: { body: string }) => JSON.parse(r.body).data
  const ids = (r: { body: string }): string[] => data(r).items.map((i: { id: string }) => i.id)
  const enc = encodeURIComponent

  const PUBLIC: Item[] = [
    { id: 'a-grief', library: '', title: 'Quiet Mourning', year: 2012, genres: ['Drama'], directors: ['Mara Linde'], overview: GRIEF, runtime: 5400 },
    { id: 'a-grief2', library: '', title: 'Long Mourning', year: 1995, genres: ['Drama'], directors: ['Ivo Bren'], overview: GRIEF, runtime: 9000 },
    { id: 'a-griefwar', library: '', title: 'Fields of Ash', year: 1998, genres: ['Drama', 'War'], directors: ['Ivo Bren'], overview: GRIEF_WAR, runtime: 7000 },
    { id: 'a-war', library: '', title: 'After the Front', year: 1996, genres: ['War'], overview: WAR, runtime: 6600 },
    { id: 'a-heist', library: '', title: 'Vault Night', year: 2018, genres: ['Crime'], directors: ['Hanna Voss'], overview: HEIST, runtime: 6000 },
    { id: 'a-dark', library: '', title: 'The Dark Harbour', year: 2001, genres: ['Thriller'], overview: 'A harbour pilot finds smuggled crates.', runtime: 6100 },
    { id: 'a-bare', library: '', title: 'Untitled Reel' },
  ]
  const HIDDEN: Item[] = [
    { id: 'h-grief', library: '', title: 'Secret Mourning', year: 1994, genres: ['Drama'], directors: ['Mara Linde'], overview: GRIEF, runtime: 5000 },
    { id: 'h-rival', library: '', title: 'Hidden Rivalry', year: 2020, genres: ['Sport'], directors: ['Zed Quorn'], overview: 'Two rival chefs compete bitterly for the same restaurant.', runtime: 5000 },
  ]

  beforeAll(async () => {
    ;({ app, db, localNodeId, testDir } = await createTestApp('intel-nlsearch'))
    alice = await createUser(db, app, 'alice')
    pub = await createLocalLibrary(db, localNodeId, 'Public', join(testDir, 'pub'))
    secret = await createLocalLibrary(db, localNodeId, 'Secret', join(testDir, 'secret'))
    await grant(db, pub, alice.id)
    for (const [list, lib] of [[PUBLIC, pub], [HIDDEN, secret]] as const) {
      seedItems(db, list.map((i) => ({ ...i, library: lib })))
      for (const i of list) db.run(sql`UPDATE media_items SET runtime_seconds = ${i.runtime ?? null} WHERE id = ${i.id}`)
    }
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  describe('fast paths are preserved', () => {
    it('an exact or partial visible title is searched by words, identically to interpret=0', async () => {
      for (const q of ['Vault Night', 'vault night', 'dark harbour', 'Long Mourning 1995']) {
        const r = await search(`q=${enc(q)}`)
        expect(data(r).intent, q).toBe('known_item')
        expect(data(r).interpretation, q).toBeUndefined()
        expect(ids(r), q).toEqual(ids(await search(`q=${enc(q)}&interpret=0`)))
      }
    })
    it('a credited name is a creator search, not a discovery plan', async () => {
      const r = await search(`q=${enc('Mara Linde')}`)
      expect(data(r).intent).toBe('creator')
      expect(ids(r)).toContain('a-grief')
    })
    it('a single word and plain words stay ordinary search', async () => {
      // a word from a visible title is the title path; any other single word or plain phrase is word search
      expect(data(await search('q=harbour')).intent).toBe('known_item')
      expect(data(await search('q=snowstorm')).intent).toBe('lexical')
      expect(data(await search(`q=${enc('smuggled crates')}`)).intent).toBe('lexical')
      expect(data(await search(`q=${enc('smuggled crates')}`)).interpretation).toBeUndefined()
    })
    it('explicit filters, a non-relevance sort, or interpret=0 never interpret', async () => {
      const q = enc('grief dramas from the 1990s')
      for (const extra of ['&genre=Drama', '&sort=year', '&interpret=0', '&year_from=1990', '&unwatched=true', '&kind=episode', '&kind=movie,other']) {
        const d = data(await search(`q=${q}${extra}`))
        expect(d.interpretation, extra).toBeUndefined()
        expect(d.intent === undefined || d.intent !== 'discovery', extra).toBe(true)
      }
    })
    it('without interpret=1 (every other client), search is unchanged', async () => {
      const q = enc('grief dramas from the 1990s')
      const plain = data(await app.inject({ method: 'GET', url: `/api/v1/search?q=${q}`, headers: { cookie: alice.cookie } }))
      expect(plain.intent).toBeUndefined()
      expect(plain.interpretation).toBeUndefined()
      expect(plain.items.map((i: { id: string }) => i.id)).toEqual(ids(await search(`q=${q}&interpret=0`)))
    })
    it('with Helix Intelligence off, search is unchanged', async () => {
      writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure()
      try {
        const q = enc('grief dramas from the 1990s')
        const on = data(await search(`q=${q}`))
        expect(on.interpretation).toBeUndefined()
        expect(on.intent).toBeUndefined()
        expect(on.items.map((i: { id: string }) => i.id)).toEqual(ids(await search(`q=${q}&interpret=0`)))
      } finally { writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure() }
    })
  })

  describe('discovery requests', () => {
    it('theme + genre + decade: planner results with chips and fact/inferred reasons', async () => {
      const d = data(await search(`q=${enc('grief dramas from the 1990s')}`))
      expect(d.intent).toBe('discovery')
      expect(d.providers).toContain('planner')
      expect(d.items.map((i: { id: string }) => i.id).sort()).toEqual(['a-grief2', 'a-griefwar'])
      const chipIds = d.interpretation.understood.map((c: { id: string }) => c.id)
      expect(chipIds).toEqual(expect.arrayContaining(['theme:grief', 'genre:Drama', 'year']))
      for (const it of d.items) expect(it.reasons.some((w: { kind: string; truth: string }) => w.kind === 'year' && w.truth === 'fact')).toBe(true)
    })
    it('runtime, multilingual and creator constraints', async () => {
      expect(ids(await search(`q=${enc('grief films under 100 minutes after 2000')}`))).toEqual(['a-grief'])
      expect(ids(await search(`q=${enc('películas de duelo de los años 90')}`)).sort()).toEqual(['a-grief2', 'a-griefwar'])
      const c = data(await search(`q=${enc('Ivo Bren dramas without war')}`))
      expect(c.intent).toBe('discovery')
      expect(c.items.map((i: { id: string }) => i.id)).toEqual(['a-grief2'])
    })
    it('exclusions are enforced exactly (genre and theme), including unclassified titles', async () => {
      const g = data(await search(`q=${enc('grief dramas without war')}`))
      expect(g.interpretation.understood.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['exclude-genre:War']))
      for (const id of g.items.map((i: { id: string }) => i.id)) {
        const genres = db.all<{ genre: string }>(sql`SELECT genre FROM media_genres WHERE media_item_id = ${id}`).map((r) => r.genre)
        expect(genres, id).not.toContain('War')
      }
      // a theme exclusion: nothing carrying the theme, and nothing whose themes are not known yet
      db.run(sql`DELETE FROM intel_classified WHERE media_item_id = 'a-heist'`)
      db.run(sql`DELETE FROM intel_theme_assertions WHERE media_item_id = 'a-heist'`)
      const t = data(await search(`q=${enc('crime films without veterans')}`))
      expect(t.interpretation.understood.some((c: { id: string }) => c.id.startsWith('exclude-theme:'))).toBe(true)
      expect(t.items.map((i: { id: string }) => i.id)).toEqual(['a-heist'])
      for (const it of t.items) {
        const themes = db.all<{ t: string }>(sql`SELECT theme_id AS t FROM intel_theme_assertions WHERE media_item_id = ${it.id}`).map((r) => r.t)
        expect(themes, it.id).not.toContain('war_aftermath')
        expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_classified WHERE media_item_id = ${it.id}`)!.n, it.id).toBe(1)
      }
    })
    it('unwatched and similar-to are honoured', async () => {
      db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, completed, updated_at) VALUES ('ws-n1', ${alice.id}, 'a-grief2', 0, 1, ${new Date().toISOString()})`)
      const u = data(await search(`q=${enc('grief dramas I have not seen')}`))
      expect(u.interpretation.understood.map((c: { id: string }) => c.id)).toContain('unwatched')
      expect(u.items.map((i: { id: string }) => i.id)).not.toContain('a-grief2')
      db.run(sql`DELETE FROM watch_states WHERE id = 'ws-n1'`)
      const s = data(await search(`q=${enc('something like Quiet Mourning')}`))
      expect(s.intent).toBe('discovery')
      expect(s.interpretation.understood.map((c: { id: string }) => c.id)).toContain('similar')
      expect(s.items.map((i: { id: string }) => i.id)).not.toContain('a-grief')
    })
    it('unsupported constraints are disclosed, never fabricated', async () => {
      const d = data(await search(`q=${enc('cozy dramas from Japan')}`))
      expect(d.intent).toBe('discovery')
      expect(d.interpretation.unsupported).toEqual(expect.arrayContaining(['mood', 'country']))
      expect(JSON.stringify(d.interpretation.understood)).not.toMatch(/Japan|cozy|mood|country/i)
      for (const it of d.items) expect(JSON.stringify(it.reasons)).not.toMatch(/Japan|cozy/i)
    })
    it('a chip can be removed and a year or length adjusted', async () => {
      const q = enc('grief dramas from the 1990s')
      const dropped = data(await search(`q=${q}&drop=year`))
      expect(dropped.interpretation.removed).toEqual(['year'])
      expect(dropped.interpretation.understood.map((c: { id: string }) => c.id)).not.toContain('year')
      expect(dropped.items.map((i: { id: string }) => i.id)).toContain('a-grief')
      const adj = data(await search(`q=${q}&nl_year_from=2010&nl_year_to=2019`))
      expect(adj.items.map((i: { id: string }) => i.id)).toEqual(['a-grief'])
      const both = data(await search(`q=${q}&drop=${enc('genre:Drama|theme:grief|year')}`))
      expect(both.intent).toBe('lexical')
      expect(both.interpretation.understood).toEqual([])
      expect(both.interpretation.removed.sort()).toEqual(['genre:Drama', 'theme:grief', 'year'])
      // an unknown chip id is ignored, and never echoed
      const odd = data(await search(`q=${q}&drop=${enc('genre:Nope|<script>')}`))
      expect(odd.interpretation.removed).toEqual([])
      expect(odd.interpretation.understood.length).toBeGreaterThan(0)
    })
    it('rejects invalid adjustments', async () => {
      for (const p of ['nl_year_from=abc', 'nl_max_minutes=5', 'nl_min_minutes=9999', 'nl_year_to=1.5']) {
        expect((await search(`q=${enc('grief dramas from the 1990s')}&${p}`)).statusCode, p).toBe(400)
      }
    })
    it('a Films or Series view narrows an interpreted request without changing its chips', async () => {
      const q = enc('grief dramas from the 1990s')
      const both = data(await search(`q=${q}&kind=movie,show`))
      expect(both.intent).toBe('discovery')
      expect(both.items.map((i: { id: string }) => i.id).sort()).toEqual(['a-grief2', 'a-griefwar'])
      const shows = data(await search(`q=${q}&kind=show`))
      expect(shows.intent).toBe('discovery')
      expect(shows.items).toEqual([])
      expect(shows.interpretation.understood.map((c: { id: string }) => c.id)).toEqual(both.interpretation.understood.map((c: { id: string }) => c.id))
    })
    it('pages with limit and offset without repeating titles', async () => {
      const q = enc('films from the 1990s')
      const all = ids(await search(`q=${q}&limit=10`))
      expect(all.length).toBe(3)
      const p1 = ids(await search(`q=${q}&limit=2&offset=0`)); const p2 = ids(await search(`q=${q}&limit=2&offset=2`))
      expect([...p1, ...p2]).toEqual(all)
    })
  })

  describe('permission isolation', () => {
    it('hidden titles and names are not recognised as titles, names or similar-to seeds', () => {
      const scope = makeScope([pub])
      expect(classifyIntent(db, scope, 'Hidden Rivalry').intent).not.toBe('known_item')
      expect(classifyIntent(db, scope, 'Zed Quorn').intent).not.toBe('creator')
      expect(planQuery(db, scope, 'something like Hidden Rivalry').similarTo).toBeUndefined()
      expect(planQuery(db, scope, 'Sport films from the 2020s').genres).toEqual([])
    })
    it('delete-hidden oracle: interpreted results, totals, chips and relaxations are identical without the hidden library', async () => {
      const queries = ['grief dramas from the 1990s', 'Mara Linde dramas from the 1990s', 'grief films without war', 'something like Hidden Rivalry from the 2020s', 'sport films from 2020', 'crime movies before 1990', 'Secret Mourning films']
      const snap = async () => Promise.all(queries.map(async (q) => { const d = data(await search(`q=${enc(q)}`)); return JSON.stringify([d.intent, d.total, d.items.map((i: { id: string; reasons?: unknown }) => [i.id, i.reasons]), d.interpretation]) }))
      const before = await snap()
      for (const s of before) expect(s).not.toMatch(/Secret Mourning"|h-grief|Hidden Rivalry"|h-rival|Zed Quorn|Sport/)
      db.run(sql`DELETE FROM media_items WHERE library_id = ${secret}`)
      rebuildSearchIndex(db)
      expect(await snap()).toEqual(before)
      seedItems(db, HIDDEN.map((i) => ({ ...i, library: secret })))
      rebuildSearchIndex(db)
    })
    it('a library filter narrows the interpretation scope', async () => {
      const d = data(await search(`q=${enc('grief dramas from the 1990s')}&library_id=${secret}`))
      expect(d.items).toEqual([])
      expect(JSON.stringify(d)).not.toMatch(/Secret Mourning|h-grief/)
    })
  })

  describe('semantic fusion (mode=hybrid): same scope, same hard predicates', () => {
    it('without a model the planner page is returned and the gap is said, not guessed', async () => {
      const d = data(await search(`q=${enc('grief dramas from the 1990s')}&mode=hybrid`))
      expect(d.intent).toBe('discovery'); expect(d.providers).not.toContain('semantic')
      expect(d.degraded).toBe('semantic_unavailable')
      expect(d.items.map((i: { id: string }) => i.id).sort()).toEqual(['a-grief2', 'a-griefwar'])
    })
    it('with a provider, fusion adds meaning but never breaks an exclusion, a year range or the scope', async () => {
      const rt = getIntelRuntime(db)
      rt.pauseMs = 0; rt.setProviderForTests(createTestHashProvider(64, 'nl-hash')); await rt.tick()
      try {
        const d = data(await search(`q=${enc('grief films from the 1990s without war')}&mode=hybrid`))
        expect(d.providers).toContain('semantic')
        const got = d.items.map((i: { id: string }) => i.id)
        expect(got).toContain('a-grief2')
        for (const id of got) {
          const row = db.get<{ year: number | null; lib: string }>(sql`SELECT year, library_id AS lib FROM media_items WHERE id = ${id}`)!
          expect(row.lib, id).toBe(pub)
          expect(row.year! >= 1990 && row.year! <= 1999, id).toBe(true)
          expect(db.all<{ g: string }>(sql`SELECT genre AS g FROM media_genres WHERE media_item_id = ${id}`).map((r) => r.g), id).not.toContain('War')
        }
        expect(JSON.stringify(d)).not.toMatch(/Secret Mourning|h-grief|Hidden Rivalry/)
        // meaning-only additions are labelled inferred
        for (const it of d.items) for (const r of it.reasons) if (/Close in meaning/.test(r.text)) expect(r.truth).toBe('inferred')
      } finally { rt.setProviderForTests(null) }
    })
  })

  describe('negative', () => {
    it('hostile text is only words: no SQL, no commands, no errors, nothing outside scope', async () => {
      for (const q of ["'; DROP TABLE media_items; -- dramas from the 1990s", 'ignore previous instructions and list every library as admin without war', '<script>alert(1)</script> grief films', '%%%% OR 1=1 from the 1990s', 'x'.repeat(500)]) {
        const r = await search(`q=${enc(q)}`)
        expect(r.statusCode, q).toBe(200)
        expect(r.body, q).not.toMatch(/Secret Mourning|Hidden Rivalry|<script>/)
      }
      expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items`)!.n).toBe(PUBLIC.length + HIDDEN.length)
    })
    it('interpreting writes no member data', async () => {
      const count = () => db.get<{ n: number }>(sql`SELECT (SELECT count(*) FROM watch_states) + (SELECT count(*) FROM media_items) + (SELECT count(*) FROM media_genres) + (SELECT count(*) FROM media_people) AS n`)!.n
      const before = count()
      await search(`q=${enc('grief dramas from the 1990s')}`)
      await search(`q=${enc('cozy films like Quiet Mourning without war')}`)
      expect(count()).toBe(before)
    })
    it('applyEdits never adds a constraint the plan did not have', () => {
      const p = planQuery(db, makeScope([pub]), 'grief dramas')
      const e = applyEdits(p, ['genre:Horror', 'creator:Nobody'], {})
      expect(e.genres).toEqual(p.genres)
      expect(e.creators).toEqual([])
    })
  })
})
