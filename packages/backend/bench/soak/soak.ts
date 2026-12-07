/**
 * Wave VIII-R soak orchestrator: an ISOLATED, SYNTHETIC Home, a scripted workload, aggregate evidence. It is run INSIDE confine.py
 * (so every process it starts shares the CPU/memory/disk limits) and ONLY after the owner has authorised a start window.
 *
 *   python3 -I bench/soak/confine.py --cpus 1 --mem-mb 2048 --disk-dir DATA --disk-mb 3072 -- \
 *       node_modules/.bin/tsx bench/soak/soak.ts --dir DATA/home --evidence DATA/evidence --authorization AUTH.json [--embed --model-dir M --pooling mean]
 *
 * Refuses to start without a current authorisation file, or without --shakeout (a <= 6 real-minute harness check on a compressed clock that is labelled
 * "SHAKEOUT, NOT A SOAK" everywhere and can never produce a 24-hour verdict). Signals only processes it started.
 * Operational stability and performance are kept apart: this reports stability (recovery, isolation, leaks, errors, resource
 * trends); latency figures are descriptive of THIS confined run and are not a performance qualification.
 */
import { spawn, type ChildProcess } from 'child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, statfsSync, readdirSync, readlinkSync } from 'fs'
import { join, resolve } from 'path'
import { createServer } from 'net'
import readline from 'readline'

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const flag = (k: string) => process.argv.includes(`--${k}`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const now = () => new Date().toISOString()

const SHAKEOUT = flag('shakeout')
// HOURS is the SCALED duration. In a shakeout the clock runs SCALE times faster, so 7 scaled hours at 240x is under 2 real minutes.
const HOURS = Number(arg('hours', SHAKEOUT ? '7' : '24'))
const SCALE = Number(arg('scale', SHAKEOUT ? '240' : '1'))
const DIR_ARG = arg('dir', '') ?? '', EVID_ARG = arg('evidence', '') ?? ''
const DIR = resolve(DIR_ARG), EVID = resolve(EVID_ARG)
const HOME_PORT = Number(arg('home-port', '18480')), EMBED_PORT = Number(arg('embed-port', '18089'))
const MIN_AVAIL_MB = Number(arg('min-avail-mb', '4096')), MIN_FREE_GB = Number(arg('min-free-gb', '10'))
const USE_EMBED = flag('embed')
const BACKEND = resolve(__dirname, '../..')

function refuse(msg: string): never { console.error(`REFUSED: ${msg}`); process.exit(98) }
function portFree(p: number) { return new Promise<boolean>((r) => { const s = createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))) }) }
const memAvail = () => { try { return Math.floor(Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))![1]) / 1024) } catch { return Infinity } }
const swapIO = () => { try { const t = readFileSync('/proc/vmstat', 'utf8'); return { in: Number(/pswpin (\d+)/.exec(t)![1]), out: Number(/pswpout (\d+)/.exec(t)![1]) } } catch { return { in: 0, out: 0 } } }
const rssMb = (pid: number) => { try { return Math.floor(Number(readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) * 4096 / 1048576) } catch { return 0 } }
/** Every pid in the tree below `root` (root included), from /proc. */
function tree(root: number): number[] {
  const kids = new Map<number, number[]>()
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try { const st = readFileSync(`/proc/${d}/stat`, 'utf8'); const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); kids.set(ppid, [...(kids.get(ppid) ?? []), Number(d)]) } catch { /* gone */ }
  }
  const out: number[] = [], stack = [root]
  while (stack.length) { const p = stack.pop()!; out.push(p); stack.push(...(kids.get(p) ?? [])) }
  return out
}
/**
 * Non-loopback TCP sockets that belong to the soak's own processes. /proc/<pid>/net/tcp lists the whole network namespace, so
 * sockets are attributed by inode through each process's own file descriptors; other projects' connections are never counted.
 */
function nonLoopback(roots: number[]): string[] {
  const inodes = new Set<string>()
  for (const r of roots) for (const pid of tree(r)) {
    let fds: string[] = []
    try { fds = readdirSync(`/proc/${pid}/fd`) } catch { continue }
    for (const fd of fds) { try { const l = readlinkSync(`/proc/${pid}/fd/${fd}`); const m = /^socket:\[(\d+)\]$/.exec(l); if (m) inodes.add(m[1]) } catch { /* closed */ } }
  }
  const out: string[] = []
  for (const f of ['tcp', 'tcp6']) {
    let t = ''
    try { t = readFileSync(`/proc/net/${f}`, 'utf8') } catch { continue }
    for (const l of t.split('\n').slice(1)) {
      const c = l.trim().split(/\s+/); if (c.length < 10 || !inodes.has(c[9])) continue
      const rem = c[2], st = c[3]; if (st === '0A' || st === '06') continue            // LISTEN / TIME_WAIT
      const ip = rem.split(':')[0]
      const loop = ip.length === 8 ? /(7F|^00000000$)/i.test(ip.slice(-2)) || ip === '00000000' : /^0{24}01000000$|^0{32}$|^0{16}FFFF0000[0-9A-F]{6}7F$/i.test(ip)  // 127.x.x.x (little-endian hex), ::1, ::ffff:127.x
      if (!loop) out.push(`${f} ${rem}`)
    }
  }
  return out
}

// ---------------------------------------------------------------- gate
if (!DIR_ARG || !EVID_ARG) refuse('--dir and --evidence are required')
if (SHAKEOUT) { if ((HOURS * 3600) / SCALE > 360) refuse('--shakeout is capped at 6 real minutes') }
else {
  const af = arg('authorization'); if (!af || !existsSync(af)) refuse('no owner authorisation file: the soak does not start without an explicitly authorised window')
  const a = JSON.parse(readFileSync(af, 'utf8')) as { ownerAuthorized?: boolean; host?: string; windowStartUtc?: string; windowEndUtc?: string }
  const t = Date.now(), s = Date.parse(a.windowStartUtc ?? ''), e = Date.parse(a.windowEndUtc ?? '')
  if (a.ownerAuthorized !== true || a.host !== 'workstation' || !(s <= t) || !(e >= t + HOURS * 3600_000)) refuse('authorisation is not current for this host and duration')
  if (SCALE !== 1) refuse('time compression is only allowed in a shakeout')
}
if (process.getuid && process.getuid() === 0 && !flag('allow-root')) refuse('never run the soak as root')

type Proc = { child: ChildProcess; pid: number }
const procs: Record<string, Proc> = {}
let homeInfo: { url: string; password: string; hiddenIds: string[]; publicCount: number; pid: number }
const homeReplies: Array<(o: Record<string, unknown>) => void> = []

async function startHome(): Promise<void> {
  const tsx = join(BACKEND, 'node_modules/.bin/tsx'); const bin = existsSync(tsx) ? tsx : join(BACKEND, '../../node_modules/.bin/tsx')
  const extra = USE_EMBED ? ['--embed-endpoint', `http://127.0.0.1:${EMBED_PORT}`] : []
  const child = spawn(bin, [join(BACKEND, 'bench/soak/home.ts'), '--dir', DIR, '--port', String(HOME_PORT), ...extra], { env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=768' }, stdio: ['pipe', 'pipe', 'ignore'] })
  const rl = readline.createInterface({ input: child.stdout! })
  const first = new Promise<void>((ok, bad) => {
    let got = false
    rl.on('line', (l) => { try { const o = JSON.parse(l); if (!got && o.url) { got = true; homeInfo = o; ok() } else homeReplies.shift()?.(o) } catch { /* log noise */ } })
    child.once('exit', () => { if (!got) bad(new Error('home exited early')) })
  })
  procs.home = { child, pid: child.pid! }
  await first
}
const homeCmd = (c: string, ms = 20000) => new Promise<Record<string, unknown>>((ok, bad) => {
  const t = setTimeout(() => bad(new Error(`home did not answer "${c}"`)), ms)
  homeReplies.push((o) => { clearTimeout(t); ok(o) }); procs.home.child.stdin!.write(c + '\n')
})
function startEmbed() {
  const md = arg('model-dir'), pool = arg('pooling', 'mean'); if (!md) refuse('--embed needs --model-dir')
  const child = spawn('python3', ['-I', join(BACKEND, 'bench/embed-server/server.py'), '--model-dir', md!, '--pooling', pool!, '--port', String(EMBED_PORT), '--threads', '1', '--idle-seconds', '300', '--max-queue', '4', '--request-timeout', '30'], { stdio: 'ignore' })
  procs.embed = { child, pid: child.pid! }
}
/** SIGKILL a process this script started and everything below it (tsx and python wrappers leave grandchildren that would keep ports). */
const hardKill = (name: string) => { const p = procs[name]; if (!p) return; for (const pid of tree(p.pid).reverse()) { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } } }

// ---------------------------------------------------------------- http
class Member {
  cookie = ''
  constructor(public name: string) {}
  async login() {
    const r = await fetch(`${homeInfo.url}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: this.name, password: homeInfo.password }) })
    this.cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
    if (r.status !== 200) throw new Error(`login ${this.name} ${r.status}`)
  }
  async get(path: string) { return this.req('GET', path) }
  async post(path: string, body: unknown) { return this.req('POST', path, body) }
  private async req(method: string, path: string, body?: unknown) {
    const t0 = performance.now()
    try {
      const r = await fetch(`${homeInfo.url}/api/v1${path}`, { method, headers: { cookie: this.cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) })
      const text = await r.text()
      return { status: r.status, ms: performance.now() - t0, text }
    } catch (e) { return { status: 0, ms: performance.now() - t0, text: String((e as Error).message) } }
  }
}

// ---------------------------------------------------------------- run
const Q = ['grief in a coastal town', 'heist crew double cross', 'films about loneliness in space', 'romantic comedy in Paris', 'war drama 1940s', 'detective noir rain', 'family secrets', 'coming of age summer']
const stats: Record<string, { n: number; lat: number[]; err: Record<string, number> }> = {}
const rec = (surface: string, r: { status: number; ms: number }) => {
  const s = (stats[surface] ??= { n: 0, lat: [], err: {} }); s.n++; s.lat.push(r.ms)
  if (r.status !== 200) s.err[String(r.status)] = (s.err[String(r.status)] ?? 0) + 1
}
const pct = (a: number[], p: number) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) }
const events: Array<Record<string, unknown>> = []
const failures: string[] = []
const ev = (o: Record<string, unknown>) => { events.push({ at: now(), ...o }); appendFileSync(join(EVID, 'events.jsonl'), JSON.stringify({ at: now(), ...o }) + '\n') }

async function main() {
  mkdirSync(EVID, { recursive: true }); mkdirSync(DIR, { recursive: true })
  const label = SHAKEOUT ? 'SHAKEOUT — HARNESS CHECK, NOT A SOAK' : 'SOAK'
  const free = statfsSync(DIR); const freeGb = Number(free.bavail) * Number(free.bsize) / 1e9
  if (memAvail() < MIN_AVAIL_MB) refuse(`MemAvailable ${memAvail()} MB < ${MIN_AVAIL_MB} MB`)
  if (freeGb < MIN_FREE_GB) refuse(`free disk ${freeGb.toFixed(1)} GB < ${MIN_FREE_GB} GB`)
  for (const p of [HOME_PORT, ...(USE_EMBED ? [EMBED_PORT] : [])]) if (!(await portFree(p))) refuse(`port ${p} is in use`)
  ev({ label, start: true, hours: HOURS, scale: SCALE, embed: USE_EMBED, availMb: memAvail(), freeGb: Number(freeGb.toFixed(1)) })

  if (USE_EMBED) startEmbed()
  await startHome()
  const A = new Member('soaka'), B = new Member('soakb'), ADM = new Member('soakadmin')
  for (const m of [A, B, ADM]) await m.login()
  const hidden = new Set(homeInfo.hiddenIds)
  const leaks = (text: string) => (text.match(/itm-\d+/g) ?? []).filter((id) => hidden.has(id)).length
  const ids = (n: number) => `itm-${String(n % homeInfo.publicCount).padStart(4, '0')}`

  const t0 = Date.now(), endAt = t0 + HOURS * 3600_000 / SCALE
  const elapsedH = () => ((Date.now() - t0) * SCALE) / 3600_000
  const done = new Set<string>(); let i = 0, lowSince = 0, lastTick = Date.now(), gaps = 0
  let lastSwap = swapIO(), lastMetric = 0
  const once = (k: string, h: number) => elapsedH() >= h && !done.has(k) && (done.add(k), true)

  while (Date.now() < endAt && failures.length === 0) {
    const tickMs = 5000 / SCALE
    const t = Date.now(); if (t - lastTick > Math.max(60_000 / SCALE, 5000)) { gaps++; ev({ gap: true, seconds: Math.round((t - lastTick) / 1000), note: 'host slept or stalled; run is marked SHORTENED' }) }
    lastTick = t
    // --- workload: one member request per tick, rotating surface
    const q = encodeURIComponent(Q[i % Q.length]); const m = i % 2 ? A : B
    const surf = ['search-lexical', 'search-strong', 'search-hybrid', 'similar', 'constellation', 'curator', 'ask'][i % 7]
    const path = surf === 'search-lexical' ? `/search?q=${q}&mode=lexical` : surf === 'search-strong' ? `/search?q=${q}&mode=strong` : surf === 'search-hybrid' ? `/search?q=${q}&mode=hybrid`
      : surf === 'similar' ? `/discover/similar/${ids(i)}` : surf === 'constellation' ? `/discover/constellation?focus=title:${ids(i)}` : '/discover/curator'
    const r = surf === 'ask' ? await m.post('/discover/ask', { query: Q[i % Q.length] }) : await m.get(path)
    rec(surf, r)
    if (m === B) { const n = leaks(r.text); if (n > 0) failures.push(`hidden item visible to member B via ${surf}`) }
    if (m === B && r.status === 200 && r.text.length === 0) failures.push('empty body')
    i++

    // --- scheduled actions (hours of the scaled clock)
    const half = Math.floor(elapsedH() * 2); if (half >= 1 && !done.has(`edit${half}`)) { done.add(`edit${half}`); ev({ edit: await homeCmd('edit 20') }) }
    const hr = Math.floor(elapsedH()); if (hr >= 1 && !done.has(`rev${hr}`)) {
      // Member A normally sees both libraries; with the private one revoked A must see none of its items on the very next request.
      done.add(`rev${hr}`); await homeCmd('revoke')
      const check = await A.get(`/search?q=${encodeURIComponent('the')}&mode=lexical`); const leaked = leaks(check.text)
      await homeCmd('restore')
      const back = await A.get(`/search?q=${encodeURIComponent('the')}&mode=lexical`)
      ev({ revokeRestore: true, leakedAfterRevoke: leaked, hiddenVisibleAgainAfterRestore: leaks(back.text) > 0 }); if (leaked) failures.push('hidden item visible after revoke')
    }
    if (hr >= 2 && hr % 2 === 0 && !done.has(`hold${hr}`)) { done.add(`hold${hr}`); ev({ governor: await homeCmd('stats') }) }
    for (const h of [6, 12, 18]) if (once(`crash${h}`, h)) {
      hardKill('home'); await sleep(500); await startHome(); for (const mm of [A, B, ADM]) await mm.login()
      const integ = await homeCmd('integrity'); ev({ homeKill9: h, integrity: integ }); if (integ.integrity !== 'ok' || integ.dupEmbeddings) failures.push('integrity after home crash')
    }
    if (USE_EMBED) for (const h of [8, 16]) if (once(`ekill${h}`, h)) {
      hardKill('embed'); await sleep(500)
      const probe = await A.get(`/search?q=${q}&mode=hybrid`); ev({ embedKill9: h, searchStatusWhileDown: probe.status, degraded: /semantic_/.exec(probe.text)?.[0] ?? null })
      if (probe.status !== 200) failures.push('search failed while embedding server was down')
      startEmbed()
    }

    // --- metrics every 60 s (scaled)
    if (t - lastMetric >= 60_000 / SCALE) {
      lastMetric = t
      const sw = swapIO(), hl = procs.home ? rssMb(procs.home.pid) : 0, el = procs.embed ? rssMb(procs.embed.pid) : 0
      const outbound = nonLoopback([process.pid, ...Object.values(procs).map((p) => p.pid)])
      const free2 = statfsSync(DIR); const fg = Number(free2.bavail) * Number(free2.bsize) / 1e9
      const row = { t: now(), hours: Number(elapsedH().toFixed(3)), homeRssMb: hl, embedRssMb: el, availMb: memAvail(), swapInPages: sw.in - lastSwap.in, swapOutPages: sw.out - lastSwap.out, freeGb: Number(fg.toFixed(1)), load1: Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]), nonLoopback: outbound.length }
      lastSwap = sw; appendFileSync(join(EVID, 'metrics.jsonl'), JSON.stringify(row) + '\n')
      if (outbound.length) failures.push(`non-loopback connection: ${outbound[0]}`)
      if (fg < MIN_FREE_GB) failures.push('free disk below limit')
      if (row.availMb < 1536) { lowSince ||= t; if (t - lowSince > 120_000 / SCALE) failures.push('available memory below 1.5 GB for 2 minutes') } else lowSince = 0
    }
    await sleep(tickMs)
  }

  const integ = await homeCmd('integrity').catch(() => ({ integrity: 'unreachable' } as Record<string, unknown>))
  if (integ.integrity !== 'ok') failures.push('final integrity')
  const complete = Date.now() >= endAt && gaps === 0 && failures.length === 0
  const summary = {
    label, startedAt: new Date(t0).toISOString(), endedAt: now(), scaledHours: Number(elapsedH().toFixed(2)), requestedHours: HOURS, gaps, completed: complete,
    verdict: SHAKEOUT ? (failures.length ? 'SHAKEOUT FAIL' : 'SHAKEOUT OK (harness only; says nothing about 24-hour stability)') : (complete ? 'COMPLETE' : failures.length ? 'FAILED' : 'SHORTENED'),
    failures, requests: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { n: v.n, p50ms: pct(v.lat, 0.5), p95ms: pct(v.lat, 0.95), errors: v.err }])),
    note: 'Operational stability only. Latencies describe this confined run and are not a performance qualification.', finalIntegrity: integ,
  }
  writeFileSync(join(EVID, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary))
  for (const n of Object.keys(procs)) for (const pid of tree(procs[n].pid)) { try { process.kill(pid, 'SIGTERM') } catch { /* gone */ } }   // only processes this script started
  await sleep(1000); for (const n of Object.keys(procs)) hardKill(n)
  process.exit(failures.length ? 1 : 0)
}
main().catch((e) => { console.error(String(e?.stack ?? e)); for (const n of Object.keys(procs)) hardKill(n); process.exit(1) })
