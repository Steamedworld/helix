/**
 * Wave XI-C..F: executable visual review of the web member cultural screens (Pathways, a pathway, a published entity,
 * the Cultural context tab, the published Constellation layer, Curator published reasons and switch).
 *   pnpm --filter @helix/backend exec tsx tests/browser/culturalVisualReview.ts [outDir]
 *
 * Starts a real backend on SYNTHETIC data with a Helix-authored package signed by a disposable key (no Aravien material),
 * imports it through the ordinary administrator actions, links titles as an administrator, then signs in through the real
 * UI as an ordinary member and captures each screen at desktop and phone sizes with an axe scan (serious/critical).
 * Writes PNGs and review.json to outDir. Exit 0 clean, 1 on any finding, 3 when Playwright is unavailable (NOT_RUN).
 * Evidence for a review, never an approval.
 */
import { createRequire } from 'module'
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'fs'
import { join, resolve } from 'path'
import { createServer } from 'net'
import { sql } from 'drizzle-orm'

const req = createRequire(__filename)
const repoRoot = resolve(__dirname, '../../../..')
const outDir = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(repoRoot, 'data/wave-xi/visual'))
// The web client's index.html loads its typefaces from Google Fonts (pre-existing since Wave VII, unrelated to culture). Recorded
// separately; any other off-Home request, above all to the publisher's URL, is a finding.
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])
const fontRequests = new Set<string>()
const freePort = (): Promise<number> => new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })

async function main() {
  const pw = (() => { try { return req('playwright') } catch { return null } })()
  if (!pw) { console.log('NOT_RUN: Playwright unavailable'); process.exit(3) }
  mkdirSync(outDir, { recursive: true })
  process.env.HELIX_CULTURAL_PROFILE = 'development-qualification'

  const { createTestApp, createLocalLibrary, createUser, grant } = await import('../helpers/fixtures')
  const { seedItems } = await import('../helpers/intelFixtures')
  const { buildServer } = await import('../../src/server')
  const { rebuildSearchIndex } = await import('../../src/services/library/searchIndex')
  const { writeSettings } = await import('../../src/services/intel/settings')
  const { getIntelRuntime } = await import('../../src/services/intel/runtime')
  const { makeContext } = await import('../../src/services/admin/context')
  const { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow } = await import('../../src/services/admin/actions')
  await import('../../src/services/admin/registry')
  const { bridgePaths } = await import('../../src/services/cultural/store')
  const { PX, EX, W, WI, devKey, experienceStream, trustRoot, writePackage } = await import('../helpers/culturalFixtures')

  const apiPort = await freePort()
  const h = await createTestApp('cultural-visual', `http://127.0.0.1:${apiPort}`)
  const db = h.db, dir = h.testDir
  const alice = await createUser(db, h.app, 'alice')
  await h.app.close()
  const pub = await createLocalLibrary(db, h.localNodeId, 'Shared films', join(dir, 'pub'))
  await grant(db, pub, alice.id)
  const ov = 'A keeper tends a lonely lighthouse on a stormy coast, haunted by grief and loss.'
  seedItems(db, [
    { id: 'p-lantern', library: pub, title: 'The Lantern Keeper', year: 1961, directors: ['Ama Lindqvist-Oduya'], overview: ov, genres: ['Drama'] },
    { id: 'p-remake', library: pub, title: 'The Lantern Keeper', year: 2004, directors: ['Ama Lindqvist-Oduya'], overview: ov, genres: ['Drama'] },
    { id: 'p-orchard', library: pub, title: 'Glass Orchard', year: 1979, overview: 'An orchard of glass trees and a family secret.', genres: ['Drama'] },
    { id: 'p-salt', library: pub, title: 'Salt', year: 1950, overview: 'A salt works on a grey shore, and the family who keep it.', genres: ['Drama'] },
  ])
  rebuildSearchIndex(db)
  writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 })
  getIntelRuntime(db).reconfigure()

  const admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  const S1 = { userId: admin, contextRef: 'visual-review' }
  const ctx = () => makeContext(db, dir, h.localNodeId, { now: () => new Date(), busy: () => false })
  async function run(actionId: string, target: unknown) {
    const p = await createPreview(ctx(), { userId: admin }, actionId, target)
    if (!p.ok) throw new Error(`${actionId}: ${p.reason ?? p.code}`)
    const a = approvePreview(ctx(), S1, p.previewId, p.confirmPhrase ?? undefined)
    if (!a.ok) throw new Error(`${actionId}: ${a.code}`)
    const e = await executeApproved(ctx(), S1, p.previewId, a.approvalId, a.token)
    if (!e.ok) throw new Error(`${actionId}: ${e.code}`)
    await actionsIdle()
    const row = getActionRow(db, p.previewId)!
    if (row.status !== 'succeeded') throw new Error(`${actionId}: ${row.errorCode}`)
  }
  const k = devKey()
  const xs = experienceStream(k)
  const inbox = bridgePaths(dir).inbox
  await run('cultural.set_enabled', { enabled: true })
  mkdirSync(inbox, { recursive: true }); writeFileSync(join(inbox, 'trust.json'), JSON.stringify(trustRoot([{ k }])))
  await run('cultural.pin_trust_root', { entry: 'trust.json' })
  rmSync(join(inbox, 'x1'), { recursive: true, force: true }); writePackage(join(inbox, 'x1'), xs.g1.files)
  await run('cultural.import_package', { entry: 'x1' })
  for (const [w, i] of [[W.lantern, 'p-lantern'], [W.lanternRemake, 'p-remake'], [WI.salt1950, 'p-salt']] as const) await run('cultural.confirm_mapping', { workId: w, mediaItemId: i })
  const now = new Date().toISOString()
  db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, duration_seconds, completed, updated_at) VALUES ('ws-a', ${alice.id}, 'p-salt', 6000, 6000, 1, ${now})`)

  const app = buildServer(db, h.localNodeId, `http://127.0.0.1:${apiPort}`, dir)
  await app.listen({ port: apiPort, host: '127.0.0.1' })
  const st = await app.inject({ method: 'GET', url: '/api/v1/cultural/status', headers: { cookie: alice.cookie } })
  if (st.statusCode !== 200) throw new Error(`cultural status ${st.statusCode}: ${st.body}`)
  const frontendRoot = join(repoRoot, 'packages/frontend')
  const vite = createRequire(join(frontendRoot, 'package.json'))('vite')
  const webPort = await freePort()
  // vite.preview sets NODE_ENV=production in this process, which (correctly) makes the Home withhold development cultural
  // content as PROFILE_REFUSED. Restore the qualification environment the Home was started in.
  const nodeEnv = process.env.NODE_ENV
  const server = await vite.preview({ root: frontendRoot, configFile: false, preview: { port: webPort, host: '127.0.0.1', strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } } } })
  process.env.NODE_ENV = nodeEnv
  const base = `http://127.0.0.1:${webPort}`
  const axeSource = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8')
  const browser = await pw.chromium.launch()
  const results: Array<{ shot: string; viewport: string; axe: Array<{ id: string; impact: string; nodes: number; targets: string[]; summary: string }>; errors: string[]; requests: string[] }> = []

  const settle = async (page: any) => {
    await page.waitForLoadState('networkidle')
    await page.evaluate(async () => {
      await document.fonts.ready
      const deadline = performance.now() + 10000
      while (document.getAnimations().some((a) => a.playState === 'running' || a.pending) && performance.now() < deadline) await new Promise((r) => requestAnimationFrame(r))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
  }

  try {
    for (const vp of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'phone', width: 390, height: 844 }]) {
      const c = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2 })
      const page = await c.newPage()
      const errors: string[] = []
      // Every request the page makes must stay on the Home: the publisher's URL is shown, never fetched.
      const offHome: string[] = []
      page.on('pageerror', (e: Error) => errors.push(e.message))
      page.on('request', (r: any) => { const u = new URL(r.url()); if (u.hostname !== '127.0.0.1' && !u.protocol.startsWith('data') && !FONT_HOSTS.has(u.hostname)) offHome.push(r.url()); else if (FONT_HOSTS.has(u.hostname)) fontRequests.add(u.hostname) })
      await page.goto(`${base}/`)
      await page.waitForSelector('input[type="password"]')
      await page.fill('input[type="text"]', 'alice')
      await page.fill('input[type="password"]', 'password123')
      await page.keyboard.press('Enter')
      await page.waitForSelector('main', { timeout: 15000 })

      const shoot = async (name: string) => {
        await settle(page)
        const file = `${vp.name}-${name}.png`
        await page.screenshot({ path: join(outDir, file), fullPage: true })
        await page.evaluate(axeSource)
        const res = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }))
        const axe = res.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical').map((v: any) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 4).map((n: any) => n.target.join(' ')), summary: (v.nodes[0]?.failureSummary ?? '').slice(0, 200) }))
        results.push({ shot: file, viewport: vp.name, axe, errors: [...errors], requests: [...offHome] })
        errors.length = 0; offHome.length = 0
        console.log(`${axe.length || results.at(-1)!.requests.length ? 'FIND' : 'ok  '} ${file}${axe.length ? ' ' + JSON.stringify(axe) : ''}`)
      }

      await page.goto(`${base}/explore`); await shoot('01-explore-pathways-entry')
      await page.goto(`${base}/pathways`); await page.getByText('The Lamp Years').first().waitFor({ timeout: 10000 }); await shoot('02-pathways')
      await page.goto(`${base}/pathways/${PX.lamp}`); await page.getByText('Watch next stop').first().waitFor({ timeout: 10000 }).catch(() => undefined); await shoot('03-pathway')
      await page.goto(`${base}/culture/${EX.era}`); await shoot('04-entity-era')
      await page.goto(`${base}/title/p-lantern`)
      const tab = page.getByRole('tab', { name: 'Cultural context' }).or(page.getByRole('button', { name: 'Cultural context' })).first()
      await tab.waitFor({ timeout: 10000 }); await tab.click(); await shoot('05-detail-cultural-context')
      await page.goto(`${base}/constellation?focus=${encodeURIComponent('title:p-lantern')}`)
      const layer = page.getByRole('button', { name: /Published relationships/ }).first()
      await layer.waitFor({ timeout: 10000 }); await layer.click(); await shoot('06-constellation-published-layer')
      await page.goto(`${base}/curator`); await page.getByText(/Published context/i).first().waitFor({ timeout: 10000 }).catch(() => undefined); await shoot('07-curator-published-reasons')
      await c.close()
    }
  } finally {
    await browser.close()
    await new Promise((r) => server.httpServer.close(r))
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
  writeFileSync(join(outDir, 'review.json'), JSON.stringify({ generatedAt: new Date().toISOString(), data: 'synthetic catalogue; Helix-authored development package (disposable key); ordinary member', preExistingFontHosts: [...fontRequests], results }, null, 2))
  const bad = results.filter((r) => r.axe.length || r.errors.length || r.requests.length)
  console.log(`\n${results.length} screens captured; ${bad.length} with serious/critical axe findings, page errors or off-Home requests`)
  process.exit(bad.length ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
