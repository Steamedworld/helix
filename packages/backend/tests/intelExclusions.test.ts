/**
 * Wave VIII closeout — excluded-genre leakage. Supported explicit exclusions are deterministic predicates applied before ranking
 * and selection, in ordinary search, Ask Helix, conversation refinement and intelligent collections; an exclusion that cannot be
 * read is disclosed and never lets inferred (semantic) results through; titles that cannot be checked are left out and the gap is said.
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
import { planQuery } from '../src/services/intel/ask/planner'
import { mergePlans, _resetConversations } from '../src/services/intel/ask/conversation'
import { runPlan } from '../src/services/intel/ask/execute'
import { warmScope } from '../src/services/intel/constellation'
import { evaluateIntelligent } from '../src/services/intel/intelligentCollections'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'

type Item = SeedItem & { id: string }
const GHOST = 'A family is haunted by a ghost in an old house, and the haunting grows worse each night.'
const GHOST_SCARY = 'A haunted house, a ghost and a curse: a terrifying haunting that no one survives unharmed.'
const WAR = 'A veteran returns from the front line to a town in ruins after the ceasefire and the battle.'
const GRIEF = 'A widow learns to live with grief after the loss of her husband and the funeral in the village.'
const GRIEF_WAR = 'A widow mourns her husband, a veteran killed on the battlefield, and grieves at his funeral.'
const HEIST = 'A crew of thieves plans an impossible heist of a bank vault during a snowstorm.'

describe('Excluded genres and themes', () => {
  let app: TestApp, db: TestDb, localNodeId: string, testDir: string
  let alice: { id: string; cookie: string }
  let pub: string, secret: string
  const search = (q: string, extra = '') => app.inject({ method: 'GET', url: `/api/v1/search?q=${encodeURIComponent(q)}&interpret=1${extra}`, headers: { cookie: alice.cookie } })
  const data = (r: { body: string }) => JSON.parse(r.body).data
  const ids = (r: { body: string }): string[] => data(r).items.map((i: { id: string }) => i.id)
  const ask = (payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/discover/ask', headers: { cookie: alice.cookie }, payload: payload as object })
  const askIds = (r: { body: string }): string[] => data(r).matches.map((m: { mediaItemId: string }) => m.mediaItemId)
  const genresOf = (id: string) => db.all<{ g: string }>(sql`SELECT genre AS g FROM media_genres WHERE media_item_id = ${id}`).map((r) => r.g)
  const scope = () => makeScope([pub])

  const PUBLIC: Item[] = [
    { id: 'g-ghost', library: '', title: 'The Quiet House', year: 1985, genres: ['Drama'], overview: GHOST },
    { id: 'g-ghost-h', library: '', title: 'Night Wards', year: 1987, genres: ['Horror'], overview: GHOST_SCARY },
    { id: 'g-ghost-hw', library: '', title: 'Battlefield Spirits', year: 1989, genres: ['Horror', 'War'], overview: GHOST_SCARY + ' ' + WAR },
    { id: 'g-grief', library: '', title: 'Quiet Mourning', year: 1995, genres: ['Drama'], overview: GRIEF },
    { id: 'g-grief-war', library: '', title: 'Fields of Ash', year: 1998, genres: ['Drama', 'War'], overview: GRIEF_WAR },
    { id: 'g-grief-rom', library: '', title: 'Letters in Winter', year: 1999, genres: ['Drama', 'Romance'], overview: GRIEF },
    { id: 'g-grief-com', library: '', title: 'Wake and Laugh', year: 1996, genres: ['Comedy'], overview: GRIEF },
    { id: 'g-war', library: '', title: 'After the Front', year: 1996, genres: ['War'], overview: WAR },
    { id: 'g-heist', library: '', title: 'Vault Night', year: 2018, genres: ['Crime'], overview: HEIST },
    { id: 'g-heist-com', library: '', title: 'Safe Hands', year: 2016, genres: ['Comedy', 'Crime'], overview: HEIST },
    { id: 'g-nogenre', library: '', title: 'Grief Reel', year: 1997, overview: GRIEF }, // no genre metadata at all
  ]
  const HIDDEN: Item[] = [
    { id: 'h-ghost', library: '', title: 'Secret Haunting', year: 1986, genres: ['Drama'], overview: GHOST },
    { id: 'h-war', library: '', title: 'Hidden Front', year: 1990, genres: ['War'], overview: WAR },
  ]

  beforeAll(async () => {
    ;({ app, db, localNodeId, testDir } = await createTestApp('intel-exclusions'))
    alice = await createUser(db, app, 'alice')
    pub = await createLocalLibrary(db, localNodeId, 'Public', join(testDir, 'pub'))
    secret = await createLocalLibrary(db, localNodeId, 'Secret', join(testDir, 'secret'))
    await grant(db, pub, alice.id)
    for (const [list, lib] of [[PUBLIC, pub], [HIDDEN, secret]] as const) seedItems(db, list.map((i) => ({ ...i, library: lib })))
    rebuildSearchIndex(db)
    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
    getIntelRuntime(db).reconfigure()
    await warmScope(db, scope())
  })
  afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(testDir, { recursive: true, force: true }) })

  describe('reading the exclusion', () => {
    it.each([
      ['grief films without war', ['War']],
      ['grief films, no war', ['War']],
      ['films about grief that are not war films', ['War']],
      ["ghost stories that aren't horror", ['Horror']],
      ["ghost stories that aren’t horror", ['Horror']],
      ['grief stories nothing set in a war', ['War']],
      ['grief films but not romance', ['Romance']],
      ['grief films excluding comedies', ['Comedy']],
      ['grief films minus the war', ['War']],
    ])('%s', (q, genres) => {
      const p = planQuery(db, scope(), q)
      expect(p.excludeGenres, q).toEqual(genres)
      expect(p.genres, q).not.toContain(genres[0])
      expect(p.unapplied, q).toEqual([])
    })
    it('several exclusions, in one phrase or in several', () => {
      for (const q of ['grief films without war or romance', 'grief films without war and without romance', 'grief films no war, no romance', 'grief films not war nor romance']) {
        expect(planQuery(db, scope(), q).excludeGenres.sort(), q).toEqual(['Romance', 'War'])
      }
      const p = planQuery(db, scope(), 'ghost films without horror and without war')
      expect(p.excludeGenres.sort()).toEqual(['Horror', 'War'])
    })
    it('what follows an exclusion is a new request, not part of it', () => {
      const p = planQuery(db, scope(), 'no horror but comedies')
      expect(p.excludeGenres).toEqual(['Horror'])
      expect(p.genres).toEqual(['Comedy'])
    })
    it('multilingual exclusion expressions (Spanish, French, German)', () => {
      expect(planQuery(db, scope(), 'peliculas sobre duelo sin guerra ni romance').excludeGenres.sort()).toEqual(['Romance', 'War'])
      expect(planQuery(db, scope(), 'films de deuil sans guerre').excludeGenres).toEqual(['War'])
      expect(planQuery(db, scope(), 'films de deuil pas de guerre').excludeGenres).toEqual(['War'])
      expect(planQuery(db, scope(), 'Filme über Trauer ohne Krieg').excludeGenres).toEqual(['War'])
      expect(planQuery(db, scope(), 'Filme über Trauer kein Krieg').excludeGenres).toEqual(['War'])
      expect(planQuery(db, scope(), 'peliculas de duelo nada de comedia').excludeGenres).toEqual(['Comedy'])
    })
    it('theme exclusions are read the same way', () => {
      const p = planQuery(db, scope(), 'family secrets, but nothing with ghosts or hauntings')
      expect(p.excludeThemes.length).toBeGreaterThan(0)
      expect(p.unapplied).toEqual([])
    })
    it('an exclusion that cannot be read is recorded as unapplied, never dropped silently', () => {
      const p = planQuery(db, scope(), 'grief films without clowns')
      expect(p.excludeGenres).toEqual([])
      expect(p.unapplied!.length).toBe(1)
      expect(p.unsupported).toContain('exclusion')
    })
  })

  describe('ordinary search enforces exclusions before ranking', () => {
    it('single exclusion: no result carries the excluded genre', async () => {
      const r = await search('grief films without war')
      expect(data(r).intent).toBe('discovery')
      const got = ids(r)
      expect(got.length).toBeGreaterThan(0)
      for (const id of got) expect(genresOf(id), id).not.toContain('War')
      expect(got).toContain('g-grief')
    })
    it('the stated example: ghost stories that are not horror', async () => {
      const r = await search("ghost stories that aren't horror")
      const got = ids(r)
      expect(got).toContain('g-ghost')
      for (const id of got) expect(genresOf(id), id).not.toContain('Horror')
      expect(data(r).interpretation.understood.some((c: { id: string }) => c.id === 'exclude-genre:Horror')).toBe(true)
    })
    it('multiple exclusions', async () => {
      const got = ids(await search('grief films without war or romance or comedies'))
      expect(got.length).toBeGreaterThan(0)
      for (const id of got) for (const g of genresOf(id)) expect(['War', 'Romance', 'Comedy'], `${id}:${g}`).not.toContain(g)
    })
    it('combined genre and thematic requests', async () => {
      const got = ids(await search('heist movies, no comedies'))
      expect(got).toContain('g-heist'); expect(got).not.toContain('g-heist-com')
      const g2 = ids(await search('ghost films without horror and without war'))
      for (const id of g2) for (const g of genresOf(id)) expect(['Horror', 'War']).not.toContain(g)
    })
    it('a Films view or a page offset cannot bring an excluded title back', async () => {
      for (const extra of ['&kinds=movie', '&limit=2&offset=0', '&limit=2&offset=2', '&limit=50']) {
        for (const id of ids(await search('grief films without war', extra))) expect(genresOf(id), `${extra} ${id}`).not.toContain('War')
      }
    })
    it('missing metadata: a title with no genre cannot be checked, so it is left out and the gap is disclosed', async () => {
      const r = await search('grief films without war')
      expect(ids(r)).not.toContain('g-nogenre')
      expect(data(r).interpretation.unsupported).toContain('genre_gaps')
    })
    it('removing the exclusion chip is the member’s choice and is honoured; nothing else relaxes it', async () => {
      const r = await search('grief films without war', '&drop=exclude-genre%3AWar')
      expect(ids(r)).toContain('g-grief-war')
      expect(ids(await search('grief films without war', '&nl_year_from=1990'))).not.toContain('g-grief-war')
    })
    it('candidate starvation: when few titles pass, the page is short and honest, never padded with excluded titles', async () => {
      const r = await search('ghost stories without horror without drama')
      for (const id of ids(r)) for (const g of genresOf(id)) expect(['Horror', 'Drama']).not.toContain(g)
      expect(data(r).total).toBe(ids(r).length)
      const none = await search('heist films from the 1950s without comedies')
      expect(ids(none)).toEqual([]); expect(data(none).total).toBe(0)
    })
    it('an unreadable exclusion is disclosed and adds no semantic results', async () => {
      const rt = getIntelRuntime(db)
      rt.pauseMs = 0; rt.setProviderForTests(createTestHashProvider(64, 'ex-hash')); await rt.tick()
      try {
        const r = await search('grief films without clowns', '&mode=hybrid')
        expect(data(r).interpretation.unsupported).toContain('exclusion')
        expect(data(r).providers).not.toContain('semantic')
        for (const it of data(r).items) for (const w of it.reasons) expect(w.text).not.toMatch(/Close in meaning/)
      } finally { rt.setProviderForTests(null) }
    })
    it('with a model serving, fusion never returns an excluded genre or anything outside the scope', async () => {
      const rt = getIntelRuntime(db)
      rt.pauseMs = 0; rt.setProviderForTests(createTestHashProvider(64, 'ex-hash2')); await rt.tick()
      try {
        for (const q of ["ghost stories that aren't horror", 'grief films without war', 'grief films nothing set in a war', 'heist movies, no comedies']) {
          const d = data(await search(q, '&mode=hybrid&limit=60'))
          const bad = /horror|war|comed/i
          for (const it of d.items) {
            expect(genresOf(it.id).join(','), `${q}: ${it.id}`).not.toMatch(q.match(/horror/i) ? /Horror/ : q.match(/comed/i) ? /Comedy/ : /War/)
            expect(['h-ghost', 'h-war']).not.toContain(it.id)
          }
          void bad
        }
      } finally { rt.setProviderForTests(null) }
    })
    it('permission-restricted libraries: the hidden library never changes the answer or the counts', async () => {
      const before = await search('ghost stories without horror')
      db.run(sql`UPDATE media_items SET overview = 'A baker opens a shop.' WHERE id IN ('h-ghost', 'h-war')`)
      const after = await search('ghost stories without horror')
      expect(after.body).toBe(before.body)
      expect(before.body).not.toMatch(/Secret Haunting|Hidden Front|h-ghost|h-war/)
      db.run(sql`UPDATE media_items SET overview = ${GHOST} WHERE id = 'h-ghost'`)
      db.run(sql`UPDATE media_items SET overview = ${WAR} WHERE id = 'h-war'`)
    })
  })

  describe('Ask Helix', () => {
    it('uses the same predicates and the same reading', async () => {
      for (const q of ["ghost stories that aren't horror", 'grief films without war', 'grief films nothing set in a war', 'grief films sin guerra']) {
        const r = await ask({ query: q })
        expect(r.statusCode, q).toBe(200)
        const got = askIds(r)
        expect(got.length, q).toBeGreaterThan(0)
        for (const id of got) expect(genresOf(id).join(','), `${q}: ${id}`).not.toMatch(q.match(/horror/i) ? /Horror/ : /War/)
        expect(r.body).not.toMatch(/Secret Haunting|Hidden Front/)
      }
    })
    it('discloses an exclusion it cannot read and the titles it could not check', async () => {
      const r = data(await ask({ query: 'grief films without clowns' }))
      expect(r.unsupported).toContain('exclusion')
      const g = data(await ask({ query: 'grief films without war' }))
      expect(g.unsupported).toContain('genre_gaps')
      expect(g.matches.map((m: { mediaItemId: string }) => m.mediaItemId)).not.toContain('g-nogenre')
    })
    it('conversation refinement keeps earlier exclusions, adds new ones, and lets the member take one back', async () => {
      let r = data(await ask({ query: 'grief films without war' }))
      const cid = r.conversationId
      r = data(await ask({ query: 'and not romance', conversationId: cid }))
      expect(r.understood.map((c: { label: string }) => c.label).filter((l: string) => /^Without /.test(l)).sort()).toEqual(['Without Romance', 'Without War'])
      for (const m of r.matches) for (const g of genresOf(m.mediaItemId)) expect(['War', 'Romance']).not.toContain(g)
      r = data(await ask({ query: 'actually war is fine', conversationId: cid }))
      void r
      const p1 = planQuery(db, scope(), 'grief films without war')
      const merged = mergePlans(mergePlans(p1, planQuery(db, scope(), 'also without comedies')), planQuery(db, scope(), 'more war films please'))
      expect(merged.excludeGenres).toEqual(['Comedy'])
      expect(merged.genres).toContain('War')
      _resetConversations()
    })
    it('an unreadable exclusion survives a refinement and keeps being disclosed', () => {
      const merged = mergePlans(planQuery(db, scope(), 'grief films without clowns'), planQuery(db, scope(), 'from the 1990s'))
      expect(merged.unapplied!.length).toBe(1)
      expect(merged.unsupported).toContain('exclusion')
    })
    it('runPlan is strict by default: an unchecked title is never shown as free of an exclusion', async () => {
      const p = planQuery(db, scope(), 'grief films without war')
      const a = await runPlan(db, scope(), alice.id, p)
      expect(a.matches.map((m) => m.mediaItemId)).not.toContain('g-nogenre')
      const old = await runPlan(db, scope(), alice.id, p, { strictExclusions: false })
      expect(old.matches.map((m) => m.mediaItemId)).toContain('g-nogenre')
    })
  })

  describe('intelligent collections', () => {
    it('theme exclusions leave out titles that are not yet classified', async () => {
      const rules = { themes: ['grief'], excludeThemes: ['haunting'] }
      const got = evaluateIntelligent(db, scope(), alice.id, rules, 50, 0).ids
      expect(got).toContain('g-grief')
      expect(got).not.toContain('g-ghost')
      db.run(sql`DELETE FROM intel_classified WHERE media_item_id = 'g-grief-rom'`)
      expect(evaluateIntelligent(db, scope(), alice.id, rules, 50, 0).ids).not.toContain('g-grief-rom')
      await warmScope(db, scope())
    })
  })
})
