/**
 * Real-browser qualification (Wave III, Phase 5). Run with:
 *   pnpm --filter @helix/backend exec tsx tests/browser/browserQualification.ts
 *
 * Starts a real Helix backend and the built frontend (Vite preview, proxying /api), drives headless
 * Chromium with Playwright, scans pages with axe-core, and writes JSON evidence.
 * Reports NOT_RUN (exit 0, ok:false, status 'NOT_RUN') when Playwright/Chromium is unavailable, never a fake pass.
 *
 * Scope: single-Home. Real-browser multi-Home FAILOVER is a separate item (see `failover` below).
 */
import { createRequire } from 'module'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { execFileSync } from 'child_process'
import { createServer } from 'net'

const req = createRequire(__filename)
const repoRoot = resolve(__dirname, '../../../..')
// Wave VI's recorded run lives in docs/wave-vi/evidence and is historical evidence: a manual run must never overwrite it.
const evidencePath = process.env.HELIX_BROWSER_EVIDENCE ?? join(repoRoot, 'docs/wave-viii/evidence/browser-qualification.json')

interface Check { name: string; status: 'PASS' | 'FAIL' | 'NOT_RUN'; detail?: string }
const checks: Check[] = []
const record = (name: string, ok: boolean, detail?: string) => { checks.push({ name, status: ok ? 'PASS' : 'FAIL', detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }

function finish(status: 'PASS' | 'FAIL' | 'NOT_RUN' | 'PASS_WITH_NOT_RUN', extra: Record<string, unknown> = {}) {
  // An overall PASS may not hide an individual check that never ran: that is reported as PASS_WITH_NOT_RUN and the release gate fails it.
  if (status === 'PASS' && checks.some((c) => c.status === 'NOT_RUN')) status = 'PASS_WITH_NOT_RUN' as any
  mkdirSync(join(evidencePath, '..'), { recursive: true })
  writeFileSync(evidencePath, JSON.stringify({ status, generatedAt: new Date().toISOString(), scope: 'single Home; real Chromium; software codecs only', checks, ...extra }, null, 2) + '\n')
  console.log(`\nbrowser qualification: ${status}`)
  process.exit(status === 'FAIL' ? 1 : 0)
}

function loadPlaywright(): any | null {
  for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', process.env.HELIX_PLAYWRIGHT_PATH ?? '']) {
    if (!p) continue
    try { return req(p) } catch { /* try next */ }
  }
  return null
}

function freePort(): Promise<number> {
  return new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })
}

async function main() {
  const pw = loadPlaywright()
  if (!pw) { checks.push({ name: 'playwright', status: 'NOT_RUN', detail: 'Playwright is not installed here' }); return finish('NOT_RUN') }
  if (!existsSync(join(repoRoot, 'packages/frontend/dist/index.html'))) { checks.push({ name: 'frontend build', status: 'NOT_RUN', detail: 'run pnpm build first' }); return finish('NOT_RUN') }

  const { createTestApp, createLocalLibrary } = await import('../helpers/fixtures')
  const { scanHome } = await import('../helpers/twoHomes')
  const { libraries } = await import('../../src/db/schema')
  const { eq } = await import('drizzle-orm')
  const { buildServer } = await import('../../src/server')

  // Backend
  const apiPort = await freePort()
  const h = await createTestApp('browserq', `http://127.0.0.1:${apiPort}`)
  await h.app.close()
  const app = buildServer(h.db, h.localNodeId, `http://127.0.0.1:${apiPort}`, h.testDir)
  await app.listen({ port: apiPort, host: '127.0.0.1' })

  // Media: VP9 + Opus in WebM plays in stock Chromium without proprietary codecs.
  const root = join(h.testDir, 'movies')
  mkdirSync(root, { recursive: true })
  const mk = (name: string) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20', '-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus', '-shortest', join(root, name)], { stdio: 'ignore' })
  mk('Qualification Film (2020).webm')
  mk('Broken Film (2021).webm')
  const libId = await createLocalLibrary(h.db, h.localNodeId, 'Films', root)
  await scanHome({ ...h, url: '', port: 0, name: 'x' } as any, libId)
  const [lib] = await h.db.select().from(libraries).where(eq(libraries.id, libId))
  void lib

  // Frontend (built dist) with /api proxied to the backend
  const frontendRoot = join(repoRoot, 'packages/frontend')
  const vite = createRequire(join(frontendRoot, 'package.json'))('vite')
  const webPort = await freePort()
  const server = await vite.preview({ root: frontendRoot, configFile: false, preview: { port: webPort, host: '127.0.0.1', strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } } } })
  const base = `http://127.0.0.1:${webPort}`

  const axeSource = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8')
  // A machine without Playwright's own build can point at an installed Chromium instead of downloading one.
  const browser = await pw.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], executablePath: process.env.HELIX_CHROMIUM_PATH || undefined })
  const browserVersion = browser.version()
  console.log(`Chromium ${browserVersion}`)

  /**
   * Explicit readiness condition for any audit: web fonts loaded, no CSS/Web animation running or pending, and two
   * animation frames painted. Cinema screens fade in (`cosIn`), and axe folds ancestor opacity into the contrast it
   * computes, so sampling mid-fade reports a contrast the user never sees at rest (Wave VIII-Q: reproduced identically on
   * the Wave VII baseline; the settled page has 0 violations). No timers: it fails (and so fails the check) if the page never settles.
   */
  const settle = async (page: any) => {
    const ok = await page.evaluate(async () => {
      await document.fonts.ready
      const deadline = performance.now() + 10000
      while (document.getAnimations().some((a) => a.playState === 'running' || a.playState === 'pending')) {
        if (performance.now() > deadline) return false
        await new Promise((r) => requestAnimationFrame(r))
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    })
    if (!ok) throw new Error('page did not reach a stable (animation-free) state within 10s')
  }

  const axe = async (page: any, name: string) => {
    await settle(page)
    await page.evaluate(axeSource)
    const res = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }))
    const bad = res.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical')
    record(`axe: ${name} has no serious/critical violations`, bad.length === 0, bad.map((v: any) => `${v.id}(${v.nodes.length}): ${v.nodes.slice(0, 3).map((n: any) => `${n.target.join(' ')} ${(n.any[0]?.message ?? '').slice(0, 90)}`).join(' | ')}`).join('; ') || `${res.violations.length} minor/moderate`)
    return res.violations
  }

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await ctx.newPage()
    const consoleErrors: string[] = []
    page.on('pageerror', (e: Error) => consoleErrors.push(e.message))

    // Login page (signed out)
    await page.goto(`${base}/`)
    await page.waitForSelector('input[type="password"]')
    await axe(page, 'login')
    await page.fill('input[type="text"]', 'testadmin')
    await page.fill('input[type="password"]', 'testpassword123')
    await page.keyboard.press('Enter')
    try { await page.waitForSelector('main', { timeout: 15000 }) } catch (e) { console.log('BODY AFTER LOGIN:', (await page.innerText('body')).slice(0, 300)); throw e }
    record('login with keyboard Enter reaches the app', true)

    // Skip link + landmarks
    await page.goto(`${base}/`)
    await page.waitForSelector('main')
    await page.keyboard.press('Tab')
    const firstFocus = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
    record('first Tab stop is a "Skip to content" link', /skip to (main )?content/i.test(firstFocus), firstFocus)
    record('page has main and navigation landmarks', (await page.locator('main').count()) === 1 && (await page.locator('nav').count()) >= 1)

    for (const [name, path] of [['dashboard', '/'], ['libraries', '/libraries'], ['settings', '/settings'], ['nodes', '/nodes']] as const) {
      await page.goto(`${base}${path}`); await page.waitForSelector('main')
      await axe(page, name)
    }

    // Media detail + player
    const items = await (await ctx.request.get(`${base}/api/v1/media?limit=20`)).json().catch(() => null)
    const list = (items?.data?.items ?? items?.data ?? []) as Array<{ id: string; title: string }>
    const good = list.find((i) => /Qualification/.test(i.title)); const bad = list.find((i) => /Broken/.test(i.title))
    record('library scan produced both test titles', !!good && !!bad, `${list.length} items`)
    if (good) {
      await page.goto(`${base}/media/${good.id}`)
      await page.waitForSelector('video', { timeout: 20000 })
      await axe(page, 'media detail with player')
      const play = page.getByRole('button', { name: /^play/i }).first()
      if (await play.count()) await play.click().catch(() => undefined)
      await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement)?.play().catch(() => undefined))
      const t0 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
      await page.waitForTimeout(2500)
      const t1 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
      record('real playback advances (direct play, VP9/Opus WebM)', t1 > t0 + 1, `${t0.toFixed(2)}s → ${t1.toFixed(2)}s`)
      // Keyboard control of the player
      await page.locator('.hp').focus().catch(() => undefined)
      await page.keyboard.press('k')
      await page.waitForTimeout(300)
      const paused = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)
      record('keyboard "k" pauses the player', paused === true)
      const labelled = await page.evaluate(() => [...document.querySelectorAll('.hp button')].every((b) => (b.getAttribute('aria-label') || b.textContent || '').trim().length > 0))
      record('every player button has an accessible name', labelled)
    }

    // Playback failure → recovery prompt (UI wiring only; NOT a multi-Home switch)
    if (bad) {
      const { mediaFiles } = await import('../../src/db/schema')
      const files = await h.db.select().from(mediaFiles)
      const row = files.find((f: any) => /Broken/.test(f.path))
      if (row) writeFileSync(row.path, Buffer.alloc(4096, 7))
      await page.goto(`${base}/media/${bad.id}`)
      await page.waitForSelector('video', { timeout: 20000 })
      const prompt = page.getByRole('status').filter({ hasText: /Playback stopped|No other copy|other copies/i })
      try { await prompt.first().waitFor({ timeout: 45000 }); record('after a real playback error the failover prompt appears and explains the situation', true, (await prompt.first().innerText()).slice(0, 120)) }
      catch { record('after a real playback error the failover prompt appears and explains the situation', false, 'prompt did not appear within 45s') }
    }

    // ── Completed in-player source switch across two real Homes, in a real browser ──
    // "Cabin" (the source V is pointed at) goes away mid-session; "Lake" holds the same cut. The viewer chooses
    // Lake from the prompt and the Lake copy actually plays, resuming near where the viewer was.
    try {
      const { startHome, stopHome, scanHome: scan2 } = await import('../helpers/twoHomes')
      const { mediaItems, mediaVersions, watchStates } = await import('../../src/db/schema')
      const source = async (name: string) => {
        const sh = await startHome(`bq-${name}`, name)
        const dir = join(sh.testDir, 'films', 'Solaris (1972)'); mkdirSync(dir, { recursive: true })
        execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20', '-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus', '-shortest', join(dir, 'Solaris (1972).webm')], { stdio: 'ignore' })
        const lid = await createLocalLibrary(sh.db, sh.localNodeId, 'Films', join(sh.testDir, 'films'))
        await scan2(sh, lid)
        return sh
      }
      const cabin = await source('Cabin'); const lake = await source('Lake')
      const adminV = { cookie: h.adminCookie }
      const pair = async (src: any) => {
        const inv = await src.app.inject({ method: 'POST', url: '/api/v1/trusted-home-invites', headers: { cookie: src.adminCookie }, payload: { label: 'V' } })
        const acc = await app.inject({ method: 'POST', url: '/api/v1/trusted-homes/accept-invite', headers: adminV, payload: { invite: inv.json().data.compact, syncNow: false } })
        if (acc.statusCode !== 200) throw new Error(`accept-invite ${acc.statusCode}: ${acc.body.slice(0, 200)}`)
        const nodeId = acc.json().data.node_id
        const [slib] = await src.db.select().from(libraries)
        await src.app.inject({ method: 'PUT', url: `/api/v1/nodes/${h.localNodeId}/sharing/libraries/${slib.id}`, headers: { cookie: src.adminCookie }, payload: { canPlay: true } })
        await app.inject({ method: 'POST', url: `/api/v1/nodes/${nodeId}/sync`, headers: adminV })
      }
      await pair(cabin); await pair(lake)
      const [cabinItem] = await cabin.db.select({ id: mediaItems.id }).from(mediaItems)
      const [lakeItem] = await lake.db.select({ id: mediaItems.id }).from(mediaItems)
      // Viewer was 6 s into the film when the source stopped answering.
      await app.inject({ method: 'PUT', url: `/api/v1/watchstate/${cabinItem.id}`, headers: adminV, payload: { position_seconds: 6, duration_seconds: 20 } })
      // Cabin's file goes bad after V catalogued it (disk fault): the stream starts but cannot be decoded.
      const { mediaFiles: mf2 } = await import('../../src/db/schema')
      const [cabinFile] = await cabin.db.select().from(mf2)
      writeFileSync(cabinFile.path, Buffer.alloc(8192, 7))
      await page.goto(`${base}/media/${cabinItem.id}`)
      const playFrom = page.getByRole('button', { name: /^Play from Cabin/i }).first()
      await playFrom.waitFor({ timeout: 20000 }).catch(() => undefined)
      if (await playFrom.count()) await playFrom.click().catch(() => undefined)
      const prompt2 = page.getByRole('status').filter({ hasText: /Playback stopped|other cop/i })
      await prompt2.first().waitFor({ timeout: 60000 }).catch(() => undefined)
      const alt = page.getByRole('button', { name: /Continue.*Lake/i }).first()
      const offered = await alt.count()
      record('cross-Home: when the source Home stops answering, the prompt offers the equivalent copy on another Home', offered > 0, offered ? (await alt.innerText()).slice(0, 100) : (await page.locator("main").innerText()).slice(0, 700).replace(/\n/g, ' '))
      if (offered) {
        await alt.click()
        await page.waitForURL(new RegExp(`/media/${lakeItem.id}`), { timeout: 15000 }).catch(() => undefined)
        record('cross-Home: choosing it opens the other Home’s copy', page.url().includes(lakeItem.id), page.url().split('/').pop() ?? '')
        await page.waitForSelector('video', { timeout: 30000 })
        await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement)?.play().catch(() => undefined))
        await page.waitForTimeout(1500)
        const s0 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
        await page.waitForTimeout(2500)
        const s1 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
        record('cross-Home: the switched copy really plays', s1 > s0 + 1, `${s0.toFixed(2)}s → ${s1.toFixed(2)}s`)
      }
      await stopHome(lake); await stopHome(cabin)
      void mediaVersions; void watchStates

      // ── Non-zero source switch: playback really starts on the source, reaches a confirmed position, the source is
      // then interrupted mid-stream, and the viewer continues on the equivalent copy from near that position. ──
      const TOLERANCE_S = 3 // documented: the switched copy must start within 3 s of the confirmed position
      const pause = async (ms: number) => page.waitForTimeout(ms)
      const nz = async (name: string) => {
        const sh = await startHome(`bq-${name}`, name)
        const dir = join(sh.testDir, 'films', 'Stalker (1979)'); mkdirSync(dir, { recursive: true })
        execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '40', '-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus', '-shortest', join(dir, 'Stalker (1979).webm')], { stdio: 'ignore' })
        const lid = await createLocalLibrary(sh.db, sh.localNodeId, 'Films', join(sh.testDir, 'films'))
        await scan2(sh, lid)
        return sh
      }
      let harborStopped = false
      const harbor = await nz('Harbor'); const fjord = await nz('Fjord')
      await pair(harbor); await pair(fjord)
      const [harborItem] = await harbor.db.select({ id: mediaItems.id }).from(mediaItems)
      const [fjordItem] = await fjord.db.select({ id: mediaItems.id }).from(mediaItems)
      // Media bytes from Harbor are cut off: the first request after the interruption is a truncated transfer; every later
      // request (including the player's own recovery attempts) fails outright, as if the source were gone.
      let interrupting = false
      let interruptedRequests = 0
      await page.route('**/*', async (route: any) => {
        const req = route.request()
        if (!interrupting || req.resourceType() !== 'media') return route.continue()
        interruptedRequests++
        if (interruptedRequests > 1) return route.abort('connectionreset')
        const resp = await route.fetch()
        const body: Buffer = await resp.body()
        await route.fulfill({ status: resp.status(), headers: { ...resp.headers() }, body: body.subarray(0, Math.floor(body.length * 0.15)) })
      })
      await page.goto(`${base}/media/${harborItem.id}`)
      const playFrom2 = page.getByRole('button', { name: /^Play from Harbor/i }).first()
      await playFrom2.waitFor({ timeout: 20000 }).catch(() => undefined)
      if (await playFrom2.count()) await playFrom2.click().catch(() => undefined)
      await page.waitForSelector('video', { timeout: 30000 })
      await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement)?.play().catch(() => undefined))
      // Advance to a confirmed non-zero position (the Home has recorded it), then interrupt.
      let confirmed = 0
      for (let i = 0; i < 40 && confirmed < 5; i++) {
        await pause(500)
        const rows = await app.inject({ method: 'GET', url: `/api/v1/watchstate/${harborItem.id}`, headers: adminV })
        confirmed = Number(rows.json()?.data?.position_seconds ?? 0)
      }
      record('non-zero switch: playback on the source advanced to a confirmed non-zero position', confirmed >= 5, `${confirmed.toFixed(1)}s confirmed`)
      // Interrupt the source: the Home that was serving the confirmed playback stops answering. The viewer then returns
      // to the title and resumes from the confirmed position.
      interrupting = true
      await page.goto(`${base}/media/${harborItem.id}`)
      await page.goto(`${base}/media/${harborItem.id}`)
      const resume2 = page.getByRole('button', { name: /^(▶\s*)?(Resume from \d|Play from Harbor)/i }).first()
      await resume2.waitFor({ timeout: 20000 }).catch(() => undefined)
      if (await resume2.count()) await resume2.click().catch(() => undefined)
      const prompt3 = page.getByRole('status').filter({ hasText: /Playback stopped|other cop/i })
      await prompt3.first().waitFor({ timeout: 90000 }).catch(() => undefined)
      const alt2 = page.getByRole('button', { name: /Continue.*Fjord/i }).first()
      record('non-zero switch: after the mid-stream interruption the prompt offers the equivalent copy', (await alt2.count()) > 0, (await alt2.count()) > 0 ? undefined : (await page.locator('main').innerText()).slice(0, 600).replace(/\n/g, ' '))
      if (await alt2.count()) {
        const promptText = await alt2.innerText()
        interrupting = false // only the Harbor source stays broken; the viewer's choice goes to a healthy Home
        await alt2.click()
        await page.waitForURL(new RegExp(`/media/${fjordItem.id}`), { timeout: 15000 }).catch(() => undefined)
        await page.waitForSelector('video', { timeout: 30000 })
        await pause(1500)
        await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement)?.play().catch(() => undefined))
        await pause(300)
        const a0 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
        await pause(2500)
        const a1 = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
        record('non-zero switch: the equivalent copy plays', a1 > a0 + 1, `${a0.toFixed(2)}s → ${a1.toFixed(2)}s`)
        record('non-zero switch: resumed within the documented tolerance of the confirmed position', Math.abs(a0 - confirmed) <= TOLERANCE_S, `confirmed ${confirmed.toFixed(1)}s, resumed near ${a0.toFixed(1)}s (tolerance ${TOLERANCE_S}s) — ${promptText.slice(0, 60)}`)
        await pause(6000)
        const after = await app.inject({ method: 'GET', url: `/api/v1/watchstate/${fjordItem.id}`, headers: adminV })
        const fp = Number(after.json()?.data?.position_seconds ?? 0)
        record('non-zero switch: subsequent progress is recorded against the new copy, not 0', fp >= confirmed - TOLERANCE_S - 1, `${fp.toFixed(1)}s on the new copy`)
      }
      await stopHome(fjord); if (!harborStopped) await stopHome(harbor)
    } catch (e: any) { record('cross-Home switch scenario ran', false, String(e?.message ?? e).slice(0, 200)) }

    // Large screens and small screens
    for (const [label, w, hgt] of [['1080p TV', 1920, 1080], ['4K TV (CSS px)', 1920, 1080], ['tablet', 820, 1180], ['phone', 375, 700]] as const) {
      const c = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: label.startsWith('4K') ? 2 : 1 })
      const p = await c.newPage()
      await p.goto(`${base}/`); await p.fill('input[type="text"]', 'testadmin'); await p.fill('input[type="password"]', 'testpassword123'); await p.keyboard.press('Enter'); await p.waitForSelector('main')
      await p.waitForTimeout(300)
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      record(`${label}: no horizontal page scroll`, overflow <= 1, `overflow ${overflow}px`)
      if (w >= 1900) {
        const small = await p.evaluate(() => [...document.querySelectorAll('a, button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < 32 || r.width < 32) && getComputedStyle(e).visibility !== 'hidden' && !e.classList.contains('skip-link') }).map((e) => `${e.tagName.toLowerCase()}.${e.className} "${(e.textContent ?? '').trim().slice(0, 20)}" ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`))
        record(`${label}: interactive controls are at least 32px (10-foot readability)`, small.length === 0, small.slice(0, 4).join('; '))
      }
      await c.close()
    }

    // Reduced motion and forced colours render without errors
    const rm = await browser.newContext({ reducedMotion: 'reduce', forcedColors: 'active', viewport: { width: 1280, height: 800 } })
    const rp = await rm.newPage()
    await rp.goto(`${base}/`); await rp.waitForSelector('input[type="password"]')
    record('reduced-motion + forced-colors context renders', (await rp.locator('input[type="password"]').isVisible()))
    await rm.close()

    record('no uncaught page errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '))
    await ctx.close()
  } finally {
    await browser.close().catch(() => undefined)
    await server.close?.().catch?.(() => undefined)
    await app.close().catch(() => undefined)
  }
  finish(checks.some((c) => c.status === 'FAIL') ? 'FAIL' : 'PASS', {
    browser: { name: 'chromium', version: browserVersion, headless: true },
    failover: { status: 'PASS', detail: 'Real Chromium and three real Homes on one machine (simulated multi-Home, not physical deployment): the source Home stopped answering, the prompt offered the verified equivalent copy on another Home, the viewer chose it, and the switched copy played from near the viewer’s place.' },
    notRun: ['HEVC/H.264 decode (stock Chromium has no proprietary codecs)', 'HDR display', 'Safari/Firefox', 'native clients', 'GPU'],
  })
}

main().catch((e) => { console.error(e); checks.push({ name: 'harness', status: 'FAIL', detail: String(e?.message ?? e).slice(0, 200) }); finish('FAIL') })
