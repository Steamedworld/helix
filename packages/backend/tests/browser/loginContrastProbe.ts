/**
 * Wave VIII-Q diagnostic: why does `axe: login` fail intermittently?
 *
 *   HELIX_PROBE_OUT=/tmp/probe.json pnpm --filter @helix/backend exec tsx tests/browser/loginContrastProbe.ts
 *
 * For each configuration (ordinary / reduced-motion) and each repetition it opens the signed-out login screen in a
 * fresh context, then:
 *   1. runs axe colour-contrast IMMEDIATELY after the password field exists (what the old gate did),
 *   2. records, for the failing nodes, computed colours, the effective opacity of the ancestor chain, and the
 *      Web Animations state (document.getAnimations()),
 *   3. waits for an explicit observable condition (no running animations, fonts ready, two animation frames),
 *   4. runs axe colour-contrast again and screenshots the stable page.
 *
 * Evidence is JSON written to HELIX_PROBE_OUT. Nothing here suppresses or filters a contrast violation.
 */
import { createRequire } from 'module'
import { mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join, resolve, dirname } from 'path'
import { createServer } from 'net'
import { loadavg, cpus } from 'os'

const req = createRequire(__filename)
const repoRoot = resolve(__dirname, '../../../..')
const out = process.env.HELIX_PROBE_OUT ?? join(repoRoot, 'data/login-probe.json')
const reps = Number(process.env.HELIX_PROBE_REPS ?? 10)

const freePort = (): Promise<number> => new Promise((ok, bad) => { const s = createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const a = s.address(); const p = typeof a === 'object' && a ? a.port : 0; s.close(() => ok(p)) }) })

/** Runs in the page: serious/critical colour-contrast nodes with evidence. */
const AUDIT = `(async () => {
  const res = await window.axe.run(document, { runOnly: ['color-contrast'], resultTypes: ['violations'] })
  const chain = (el) => { const o = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.opacity !== '1' || e.getAnimations().length) o.push({ tag: e.tagName.toLowerCase(), opacity: Number(cs.opacity), anim: e.getAnimations().map(a => ({ name: a.animationName, state: a.playState, t: Math.round(a.currentTime ?? 0) })) }) } return o }
  const nodes = []
  for (const v of res.violations) for (const n of v.nodes) {
    const el = document.querySelector(n.target[0])
    const d = n.any[0]?.data ?? {}
    nodes.push({ target: n.target.join(' '), ratio: d.contrastRatio, fg: d.fgColor, bg: d.bgColor, expected: d.expectedContrastRatio, opacityChain: el ? chain(el) : [] })
  }
  const anims = document.getAnimations().map(a => ({ name: a.animationName, state: a.playState }))
  return { violationNodes: nodes, runningAnimations: anims.filter(a => a.state === 'running').length, totalAnimations: anims.length }
})()`

const STABLE = `(async () => {
  await document.fonts.ready
  const deadline = performance.now() + 10000
  while (document.getAnimations().some(a => a.playState === 'running' || a.playState === 'pending')) {
    if (performance.now() > deadline) return { stable: false }
    await new Promise(r => requestAnimationFrame(r))
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  return { stable: true }
})()`

async function main() {
  let pw: any = null
  for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', process.env.HELIX_PLAYWRIGHT_PATH ?? '']) { if (!p) continue; try { pw = req(p); break } catch { /* next */ } }
  if (!pw) throw new Error('Playwright unavailable')
  const { createTestApp } = await import('../helpers/fixtures')
  const { buildServer } = await import('../../src/server')

  const apiPort = await freePort()
  const h = await createTestApp('loginprobe', `http://127.0.0.1:${apiPort}`)
  await h.app.close()
  const app = buildServer(h.db, h.localNodeId, `http://127.0.0.1:${apiPort}`, h.testDir)
  await app.listen({ port: apiPort, host: '127.0.0.1' })
  const frontendRoot = join(repoRoot, 'packages/frontend')
  const vite = createRequire(join(frontendRoot, 'package.json'))('vite')
  const webPort = await freePort()
  const server = await vite.preview({ root: frontendRoot, configFile: false, preview: { port: webPort, host: '127.0.0.1', strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } } } })
  const base = `http://127.0.0.1:${webPort}`
  const axeSource = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8')
  const browser = await pw.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], executablePath: process.env.HELIX_CHROMIUM_PATH || undefined })

  const results: any[] = []
  for (const mode of ['ordinary', 'reduced-motion'] as const) {
    for (let i = 0; i < reps; i++) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: mode === 'reduced-motion' ? 'reduce' : 'no-preference' })
      const page = await ctx.newPage()
      const load0 = loadavg()[0]
      await page.goto(`${base}/`)
      await page.waitForSelector('input[type="password"]')
      await page.evaluate(axeSource)
      const early = await page.evaluate(AUDIT)
      const stable = await page.evaluate(STABLE)
      const settled = await page.evaluate(AUDIT)
      if (i === 0) await page.screenshot({ path: join(dirname(out), `login-${mode}-stable.png`) })
      results.push({ mode, rep: i, loadavg1: load0, cores: cpus().length, early: { nodes: early.violationNodes, running: early.runningAnimations, total: early.totalAnimations }, stable, settled: { nodes: settled.violationNodes.length, detail: settled.violationNodes } })
      await ctx.close()
    }
  }
  const summarize = (mode: string) => { const r = results.filter((x) => x.mode === mode); return { mode, runs: r.length, earlyFailures: r.filter((x) => x.early.nodes.length > 0).length, earlyNodeCounts: r.map((x) => x.early.nodes.length), settledFailures: r.filter((x) => x.settled.nodes > 0).length, settledNodeCounts: r.map((x) => x.settled.nodes), stableAlways: r.every((x) => x.stable.stable) } }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ chromium: browser.version(), generatedAt: new Date().toISOString(), summary: [summarize('ordinary'), summarize('reduced-motion')], results }, null, 2) + '\n')
  console.log(JSON.stringify([summarize('ordinary'), summarize('reduced-motion')], null, 1))
  await browser.close(); await server.close(); await app.close()
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
