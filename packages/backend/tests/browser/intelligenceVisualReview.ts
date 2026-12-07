/**
 * Wave VIII-Q workstream G: executable visual review of the web Cinema OS intelligence screens.
 *   pnpm --filter @helix/backend exec tsx tests/browser/intelligenceVisualReview.ts [outDir]
 *
 * Starts a real backend (intelligence enabled, deterministic: no model) on SYNTHETIC catalogue data and the built
 * frontend, signs in through the real UI, then captures every intelligence screen at desktop and phone sizes after an
 * explicit settle condition, with an axe scan (serious/critical) of each. Writes PNGs and review.json to outDir.
 * Nothing here is an owner approval: it is evidence for one.
 *
 * Wave VIII-R: also captures collections, viewing programme, creator exploration, relationship evidence Inspector and the
 * semantic-unavailable state, and `--serve` keeps the synthetic Home + built frontend running for the owner to browse:
 *   pnpm --filter @helix/backend exec tsx tests/browser/intelligenceVisualReview.ts --serve   (Ctrl+C to stop; loopback only)
 */
import { createRequire } from 'module'
import { mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { createServer } from 'net'
import { sql } from 'drizzle-orm'

const req = createRequire(__filename)
const repoRoot = resolve(__dirname, '../../../..')
const SERVE = process.argv.includes('--serve')
const outDir = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(repoRoot, 'data/wave-viii-q/visual'))

const freePort = (): Promise<number> => new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })

const CATALOGUE: Array<{ title: string; year: number; genres: string[]; directors?: string[]; cast?: string[]; overview: string; original?: string; minutes: number }> = [
  { title: 'The Quiet Harbour', year: 2011, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Ana Ruiz'], minutes: 104, overview: 'A widow learns to live with grief and loss after her husband drowns, finding a fragile new family in a remote fishing village.' },
  { title: 'Night Vault', year: 2015, genres: ['Crime', 'Thriller'], directors: ['Ivo Bren'], cast: ['Tomas Hale'], minutes: 118, overview: 'A crew of thieves plans an impossible heist of a bank vault during a snowstorm, and loyalty cracks under pressure.' },
  { title: 'Solitude Station', year: 2019, genres: ['Science Fiction', 'Drama'], directors: ['Mara Linde'], cast: ['Ana Ruiz'], minutes: 97, overview: 'An astronaut alone on a distant station confronts loneliness, isolation and the memory of home.' },
  { title: 'El último verano', original: 'El último verano', year: 2008, genres: ['Drama'], directors: ['Lucía Ferrer'], minutes: 92, overview: 'Una familia enfrenta el duelo y la pérdida durante un verano en la costa, entre secretos y reconciliación.' },
  { title: 'La Grande Évasion', original: 'La Grande Évasion', year: 1999, genres: ['Crime'], directors: ['Ivo Bren'], minutes: 126, overview: 'Un cambriolage audacieux tourne mal; une bande de voleurs doit fuir à travers les Alpes.' },
  { title: 'Der lange Winter', original: 'Der lange Winter', year: 2016, genres: ['Drama', 'History'], directors: ['Jonas Weber'], minutes: 141, overview: 'Eine Familie kämpft im Krieg ums Überleben; Trauer, Verlust und Hoffnung in einem eisigen Dorf.' },
  { title: 'Signal Lost', year: 2021, genres: ['Science Fiction', 'Thriller'], cast: ['Tomas Hale'], minutes: 99, overview: 'A lonely radio operator at the edge of the world hears a signal that should not exist. Isolation and paranoia grow.' },
  { title: 'Paper Crowns', year: 2013, genres: ['Comedy', 'Family'], directors: ['Lucía Ferrer'], minutes: 88, overview: 'Siblings rebuild their bond during a chaotic road trip to their grandmother, a story of family and reconciliation.' },
  { title: 'Iron Coast', year: 2004, genres: ['Action', 'Crime'], directors: ['Jonas Weber'], cast: ['Tomas Hale'], minutes: 112, overview: 'A former thief is forced into one last heist on a coastal freight line, chased by a relentless detective.' },
  { title: 'Small Hours', year: 2018, genres: ['Drama'], cast: ['Ana Ruiz'], minutes: 84, overview: 'Two night-shift nurses share loneliness, grief and unexpected friendship across one winter.' },
  { title: 'Orbit of Ash', year: 2023, genres: ['Science Fiction'], directors: ['Mara Linde'], minutes: 131, overview: 'A colony ship drifts after a disaster; survivors face isolation, sacrifice and a hard choice about home.' },
  { title: 'The Long Con', year: 1987, genres: ['Crime', 'Comedy'], directors: ['Ivo Bren'], minutes: 101, overview: 'Two grifters attempt an elaborate heist on a casino, a comedy of betrayal and second chances.' },
]

async function main() {
  const pw = (() => { try { return req('playwright') } catch { return null } })()
  if (!pw && !SERVE) { console.log('NOT_RUN: Playwright unavailable'); process.exit(0) }
  if (!SERVE) mkdirSync(outDir, { recursive: true })

  const { createTestApp, createLocalLibrary } = await import('../helpers/fixtures')
  const { seedItems } = await import('../helpers/intelFixtures')
  const { buildServer } = await import('../../src/server')
  const { rebuildSearchIndex } = await import('../../src/services/library/searchIndex')
  const { writeSettings } = await import('../../src/services/intel/settings')
  const { getIntelRuntime } = await import('../../src/services/intel/runtime')

  const apiPort = await freePort()
  const h = await createTestApp('intel-visual', `http://127.0.0.1:${apiPort}`)
  await h.app.close()
  const lib = await createLocalLibrary(h.db, h.localNodeId, 'Films', join(h.testDir, 'films'))
  const ids = seedItems(h.db, CATALOGUE.map((c) => ({ library: lib, title: c.title, year: c.year, genres: c.genres, directors: c.directors, cast: c.cast, overview: c.overview, original: c.original })))
  CATALOGUE.forEach((c, i) => h.db.run(sql`UPDATE media_items SET runtime_seconds = ${c.minutes * 60} WHERE id = ${ids[i]}`))
  rebuildSearchIndex(h.db)
  writeSettings(h.db, { enabled: true, embedding: null, semanticWeight: 1 }) // deterministic intelligence, no model
  getIntelRuntime(h.db).reconfigure()
  const admin = h.db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!
  const now = new Date().toISOString()
  for (const i of [0, 2, 9]) h.db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at) VALUES (${`ws-${i}`}, ${admin.id}, ${ids[i]}, 6000, 6000, 1, ${now})`)

  // Collections for the review: one intelligent (a rule over themes), one manual. Made through the real service, as a member would.
  const { createCollection } = await import('../../src/services/library/collections')
  const adminUser = { id: admin.id, role: 'admin' } as never
  const quiet = await createCollection(h.db, adminUser, { name: 'Quiet nights: loss and loneliness', kind: 'intelligent', visibility: 'private', rules: { themes: ['grief', 'loneliness'], match: 'any', sort: 'strength', limit: 12 } } as never).catch(() => null)
  const heists = await createCollection(h.db, adminUser, { name: 'Heists, not too long', kind: 'intelligent', visibility: 'private', rules: { themes: ['heist'], unwatched: true, sort: 'year' } } as never).catch(() => null)
  void quiet; void heists
  const app = buildServer(h.db, h.localNodeId, `http://127.0.0.1:${apiPort}`, h.testDir)
  await app.listen({ port: apiPort, host: '127.0.0.1' })
  const frontendRoot = join(repoRoot, 'packages/frontend')
  const vite = createRequire(join(frontendRoot, 'package.json'))('vite')
  const webPort = await freePort()
  const server = await vite.preview({ root: frontendRoot, configFile: false, preview: { port: webPort, host: '127.0.0.1', strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } } } })
  const base = `http://127.0.0.1:${webPort}`
  if (SERVE) {
    console.log(`\nHelix intelligence owner review (SYNTHETIC data, loopback only)\n  open:      ${base}/\n  sign in:   testadmin / testpassword123\n  try:       /explore  /search  /constellation  /curator  /ask  /library?sec=collections  /control (Intelligence)\n  stop:      Ctrl+C\n`)
    await new Promise<void>((r) => { process.on('SIGINT', () => r()); process.on('SIGTERM', () => r()) })
    await new Promise((r) => server.httpServer.close(r)); await app.close(); process.exit(0)
  }
  const axeSource = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8')
  const browser = await pw.chromium.launch()
  const results: Array<{ shot: string; viewport: string; axe: Array<{ id: string; impact: string; nodes: number; targets: string[]; summary: string }>; errors: string[] }> = []

  const settle = async (page: any) => {
    await page.waitForLoadState('networkidle')
    const ok = await page.evaluate(async () => {
      await document.fonts.ready
      const deadline = performance.now() + 10000
      while (document.getAnimations().some((a) => a.playState === 'running' || a.pending)) {
        if (performance.now() > deadline) return false
        await new Promise((r) => requestAnimationFrame(r))
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    })
    if (!ok) throw new Error('page never settled')
  }

  try {
    for (const vp of [{ name: 'desktop', width: 1280, height: 800, scale: 2 }, { name: 'phone', width: 390, height: 844, scale: 2 }]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale })
      const page = await ctx.newPage()
      const errors: string[] = []
      page.on('pageerror', (e: Error) => errors.push(e.message))
      await page.goto(`${base}/`)
      await page.waitForSelector('input[type="password"]')
      await page.fill('input[type="text"]', 'testadmin')
      await page.fill('input[type="password"]', 'testpassword123')
      await page.keyboard.press('Enter')
      await page.waitForSelector('main', { timeout: 15000 })

      const shoot = async (name: string, full = true) => {
        await settle(page)
        const file = `${vp.name}-${name}.png`
        await page.screenshot({ path: join(outDir, file), fullPage: full })
        await page.evaluate(axeSource)
        const res = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }))
        const axe = res.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical').map((v: any) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 4).map((n: any) => n.target.join(' ')), summary: (v.nodes[0]?.failureSummary ?? '').slice(0, 200) }))
        results.push({ shot: file, viewport: vp.name, axe, errors: [...errors] })
        errors.length = 0
        console.log(`${axe.length ? 'AXE ' : 'ok  '} ${file}${axe.length ? ' ' + JSON.stringify(axe) : ''}`)
      }

      await page.goto(`${base}/explore`); await shoot('01-explore')
      await page.goto(`${base}/search`)
      const box = page.locator('main input').first()
      await box.fill('lonely astronaut far from home'); await box.press('Enter'); await shoot('02-search-natural-language')
      await page.goto(`${base}/constellation`); await shoot('03-themes')
      const firstTheme = page.locator('main li button').first()
      if (await firstTheme.count()) { await firstTheme.click(); await shoot('04-constellation-theme') }
      await page.goto(`${base}/constellation?focus=${encodeURIComponent(`title:${ids[0]}`)}`); await shoot('05-constellation-title')
      await page.goto(`${base}/title/${ids[0]}`); await shoot('06-detail-similar')
      await page.goto(`${base}/curator`); await shoot('07-curator-consent-off')
      await page.request.put(`${base}/api/v1/discover/curator/consent`, { data: { enabled: true } })
      await page.goto(`${base}/curator`); await shoot('08-curator-consent-on')
      await page.goto(`${base}/ask`)
      const ask = page.getByLabel('Ask Helix')
      await ask.fill('dramas about grief under two hours'); await ask.press('Enter'); await shoot('09-ask-answer')
      await ask.fill('only after 2010'); await ask.press('Enter'); await shoot('10-ask-refined')
      await page.goto(`${base}/control`)
      const intel = page.getByRole('button', { name: 'Intelligence' })
      if (await intel.count()) { await intel.first().click(); await shoot('11-control-intelligence') }
      // Wave VIII-R additions
      await page.goto(`${base}/curator`)
      const build = page.getByRole('button', { name: 'Build programme' })
      await build.waitFor({ timeout: 10000 }); await build.click()
      const save = page.getByRole('button', { name: 'Save as a collection' }); await save.waitFor({ timeout: 10000 }); await save.scrollIntoViewIfNeeded(); await shoot('12-viewing-programme')
      await page.goto(`${base}/library?sec=collections`); await shoot('13-collections-intelligent')
      await page.goto(`${base}/constellation?focus=${encodeURIComponent('creator:Mara Linde')}`); await shoot('14-constellation-creator')
      await page.goto(`${base}/constellation?focus=${encodeURIComponent(`title:${ids[0]}`)}`)
      await page.getByRole('button', { name: 'List' }).click()
      const row = page.locator('main li button').nth(3)       // a related title: opens the Inspector with the evidence for that relationship
      await row.waitFor({ timeout: 10000 }); await row.click(); await shoot('15-relationship-evidence-inspector')
      await page.goto(`${base}/search`)
      const sbox = page.locator('main input').first()
      await sbox.fill('a quiet film about letting go'); await sbox.press('Enter'); await page.getByText(/Matching by meaning is not available/).first().waitFor({ timeout: 8000 }).catch(() => undefined); await shoot('16-search-semantic-unavailable')
      await page.request.put(`${base}/api/v1/discover/curator/consent`, { data: { enabled: false } })
      await ctx.close()
    }
  } finally {
    await browser.close()
    await new Promise((r) => server.httpServer.close(r))
    await app.close()
  }
  writeFileSync(join(outDir, 'review.json'), JSON.stringify({ generatedAt: new Date().toISOString(), data: 'synthetic catalogue; intelligence enabled without a model', results }, null, 2))
  const bad = results.filter((r) => r.axe.length || r.errors.length)
  console.log(`\n${results.length} screens captured; ${bad.length} with serious/critical axe findings or page errors`)
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
