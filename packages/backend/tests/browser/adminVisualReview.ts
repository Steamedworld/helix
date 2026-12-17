/**
 * Wave IX: executable visual review of the web Helix Control administration sections.
 *   pnpm --filter @helix/backend exec tsx tests/browser/adminVisualReview.ts [outDir]
 *
 * Starts a real backend on SYNTHETIC data and the built frontend, signs in through the real UI, captures the Overview before any check has
 * run (unknown, never healthy), starts a real check, then captures every Control section and the maintenance preview dialog at desktop and
 * phone sizes, each with an axe scan (serious/critical). Writes PNGs and review.json. Evidence for the owner's review, not an approval.
 */
import { createRequire } from 'module'
import { mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { createServer } from 'net'
import { sql } from 'drizzle-orm'

const req = createRequire(__filename)
const repoRoot = resolve(__dirname, '../../../..')
const outDir = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(repoRoot, 'data/wave-ix/visual'))
const freePort = (): Promise<number> => new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })

async function main() {
  const pw = (() => { try { return req('playwright') } catch { return null } })()
  if (!pw) { console.log('NOT_RUN: Playwright unavailable'); process.exit(3) }
  mkdirSync(outDir, { recursive: true })
  const { createTestApp, createLocalLibrary } = await import('../helpers/fixtures')
  const { seedItems } = await import('../helpers/intelFixtures')
  const { buildServer } = await import('../../src/server')

  const apiPort = await freePort()
  const h = await createTestApp('admin-visual', `http://127.0.0.1:${apiPort}`)
  await h.app.close()
  const lib = await createLocalLibrary(h.db, h.localNodeId, 'Films', join(h.testDir, 'films'))
  const ids = seedItems(h.db, Array.from({ length: 600 }, (_, i) => ({ library: lib, title: `Synthetic film ${i}` })))
  const t = Date.now() - 30 * 3600_000
  for (const id of ids) h.db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, created_at, updated_at) VALUES (${crypto.randomUUID()}, ${id}, 'pending', 0, 3, ${t}, ${t})`)
  // Wave XI: a synthetic Cultural Bridge in the isolated qualification profile (Helix-authored package, disposable key),
  // with two generations, a pending reinstatement and unreviewed identity proposals, so the section shows real states.
  process.env.HELIX_CULTURAL_PROFILE = 'development-qualification'
  {
    const cf = await import('../helpers/culturalFixtures')
    const br = await import('../../src/services/cultural/bridge')
    const { bridgePaths } = await import('../../src/services/cultural/store')
    const c = { db: h.db, dataDir: h.testDir, now: () => new Date('2026-12-10T00:00:00Z') }
    const k1 = cf.devKey(), k2 = cf.devKey()
    const st = cf.standardStream(k1, k2)
    const inbox = bridgePaths(h.testDir).inbox
    mkdirSync(inbox, { recursive: true })
    writeFileSync(join(inbox, 'synthetic-trust-root.json'), JSON.stringify(cf.trustRoot([{ k: k1 }])))
    br.setEnabled(c, true)
    const tp = br.previewPinTrustRoot(c, 'synthetic-trust-root.json'); if ('refuse' in tp) throw new Error(tp.refuse.code)
    br.pinTrustRoot(c, tp, null)
    for (const [n, g] of [['synthetic-g1', st.g1], ['synthetic-g3', st.g3], ['synthetic-g4', st.g4]] as const) {
      cf.writePackage(join(inbox, n), g.files)
      const p = br.previewImport(c, n, null); if ('refuse' in p) throw new Error(p.refuse.code)
      br.stageImport(c, g.files, p.fingerprint)
      const r = br.executeImport(c, n, p.fingerprint, null); if (!r.ok) throw new Error(r.code)
    }
    cf.writePackage(join(inbox, 'synthetic-g5-new-key'), st.g5.files)
    seedItems(h.db, [{ library: lib, title: 'The Lantern Keeper', year: 1961 }, { library: lib, kind: 'show', title: 'Tides of Orrin', year: 1998 }, { library: lib, title: 'Glass Orchard', year: 1979 }])
  }
  const app = buildServer(h.db, h.localNodeId, `http://127.0.0.1:${apiPort}`, h.testDir)
  await app.listen({ port: apiPort, host: '127.0.0.1' })
  const frontendRoot = join(repoRoot, 'packages/frontend')
  const vite = createRequire(join(frontendRoot, 'package.json'))('vite')
  const webPort = await freePort()
  const server = await vite.preview({ root: frontendRoot, configFile: false, preview: { port: webPort, host: '127.0.0.1', strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } } } })
  const base = `http://127.0.0.1:${webPort}`
  // vite.preview sets NODE_ENV=production for this whole process; the Home under review is a qualification Home, so restore it.
  // Section 14 below switches it back on purpose to record what a production process shows for the same data.
  const nodeEnv = process.env.NODE_ENV; process.env.NODE_ENV = 'test'
  const axeSource = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8')
  const browser = await pw.chromium.launch()
  const results: Array<{ shot: string; viewport: string; overflowPx: number; axe: Array<{ id: string; impact: string; nodes: number; targets: string[] }>; errors: string[] }> = []
  const settle = async (page: any) => {
    await page.waitForLoadState('networkidle')
    const ok = await page.evaluate(async () => {
      await document.fonts.ready
      const deadline = performance.now() + 10000
      while (document.getAnimations().some((a) => a.playState === 'running' || a.pending)) { if (performance.now() > deadline) return false; await new Promise((r) => requestAnimationFrame(r)) }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    })
    if (!ok) throw new Error('page never settled')
  }
  let checked = false
  try {
    for (const vp of [{ name: 'desktop', width: 1280, height: 900, scale: 2 }, { name: 'phone', width: 390, height: 844, scale: 2 }]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale })
      const page = await ctx.newPage()
      const errors: string[] = []
      page.on('pageerror', (e: Error) => errors.push(e.message))
      await page.goto(`${base}/`)
      await page.waitForSelector('input[type="password"]')
      await page.fill('input[type="text"]', 'testadmin'); await page.fill('input[type="password"]', 'testpassword123'); await page.keyboard.press('Enter')
      await page.waitForSelector('main', { timeout: 15000 })
      const shoot = async (name: string, full = true) => {
        await settle(page); if (name.startsWith('10')) { const onTop = await page.evaluate(() => { const d = document.querySelector('[role=alertdialog]') as HTMLElement | null; if (!d) return false; const r = d.getBoundingClientRect(); return d.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 24)) }); if (!onTop) throw new Error('the dialog is covered by the page: it is not on top') }
        const file = `${vp.name}-${name}.png`
        await page.screenshot({ path: join(outDir, file), fullPage: full })
        await page.evaluate(axeSource)
        const res = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }))
        const axe = res.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical').map((v: any) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 4).map((n: any) => n.target.join(' ')) }))
        const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        results.push({ shot: file, viewport: vp.name, overflowPx, axe, errors: [...errors] }); errors.length = 0
        console.log(`${axe.length || overflowPx > 1 ? 'FAIL' : 'ok  '} ${file}${axe.length ? ' ' + JSON.stringify(axe) : ''}${overflowPx > 1 ? ` page scrolls sideways by ${overflowPx}px` : ''}`)
      }
      const section = async (label: RegExp, name: string) => { await page.getByRole('button', { name: label }).first().click(); await shoot(name) }

      await page.goto(`${base}/control`)
      if (!checked) await shoot('01-overview-before-first-check')
      if (!checked) {
        const r = await page.request.post(`${base}/api/v1/admin/health/probes/run`, { data: {} })
        if (!r.ok()) throw new Error(`probes/run ${r.status()}`)
        for (let i = 0; i < 60; i++) { const s = await (await page.request.get(`${base}/api/v1/admin/health/summary`)).json(); if (s.data.lastCheck?.finishedAt) { checked = true; break } await new Promise((r) => setTimeout(r, 500)) }
        if (!checked) throw new Error('health check never finished')
      }
      await page.goto(`${base}/control`); await shoot('02-overview-after-check')
      await section(/^Attention/, '03-attention')
      await section(/^Libraries/, '04-libraries')
      await section(/^Storage/, '05-storage')
      await section(/^Playback/, '06-playback')
      await section(/^Trusted Homes/, '07-trusted-homes')
      await section(/^Protection/, '08-protection')
      await section(/^Maintenance/, '09-maintenance')
      await page.getByRole('button', { name: 'Preview…' }).first().click()
      await page.getByText('STEP 1 OF 3 · PREVIEW').waitFor({ timeout: 10000 }); await page.waitForTimeout(600); console.log('dialog-before-shoot', await page.locator('[role=alertdialog]').count())
      await shoot('10-maintenance-preview-dialog', false)
      await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => undefined)
      await page.goto(`${base}/control`)
      await section(/^Intelligence/, '11-intelligence')
      await section(/^Activity/, '12-activity')
      await section(/^Cultural Bridge/, '13-cultural-bridge')
      if (vp.name === 'desktop') { process.env.NODE_ENV = 'production'; await page.goto(`${base}/control`); await section(/^Cultural Bridge/, '14-cultural-bridge-production-process'); process.env.NODE_ENV = 'test' }
      await ctx.close()
    }
  } finally {
    await browser.close(); await new Promise((r) => server.httpServer.close(r)); await app.close(); process.env.NODE_ENV = nodeEnv
  }
  writeFileSync(join(outDir, 'review.json'), JSON.stringify({ generatedAt: new Date().toISOString(), data: 'synthetic catalogue and queue; no real Home', results }, null, 2))
  const bad = results.filter((r) => r.axe.length || r.errors.length || r.overflowPx > 1)
  console.log(`\n${results.length} screens captured; ${bad.length} with serious/critical axe findings or page errors`)
  process.exit(bad.length ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
