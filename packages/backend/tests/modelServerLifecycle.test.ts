/**
 * Wave VIII-R: lifecycle of bench/embed-server/server.py, exercised with its built-in fake worker (no model, no onnxruntime,
 * no network beyond loopback). Proves: on-demand load answers 503 at once, idle unload really ends the worker process and
 * returns its memory, bounded queue (429), hard timeout kills the worker and the next request reloads, clean SIGTERM shutdown.
 * Skipped where python3 is not installed.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'child_process'
import { join } from 'path'
import { createServer } from 'net'

const SERVER = join(__dirname, '..', 'bench', 'embed-server', 'server.py')
const hasPython = spawnSync('python3', ['--version']).status === 0

const freePort = () => new Promise<number>((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

describe.skipIf(!hasPython)('model server lifecycle (supervisor + worker)', () => {
  let child: ChildProcess | null = null
  afterEach(async () => { if (child && child.exitCode === null) { child.kill('SIGKILL'); await sleep(100) } child = null })

  async function start(port: number, args: string[], env: Record<string, string> = {}) {
    child = spawn('python3', ['-I', SERVER, '--test-fake-worker', '--port', String(port), ...args], { env: { ...process.env, ...env }, stdio: 'ignore' })
    for (let i = 0; i < 50; i++) { try { await status(port); return } catch { await sleep(100) } }
    throw new Error('server did not start')
  }
  const base = (port: number) => `http://127.0.0.1:${port}`
  const status = async (port: number) => (await fetch(`${base(port)}/v1/status`)).json() as Promise<{ state: string; counters: Record<string, number>; rssBytes: { supervisor: number; worker: number | null; total: number } }>
  const embed = (port: number, input: string[] = ['x']) => fetch(`${base(port)}/v1/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input }) })
  const until = async (fn: () => Promise<boolean>, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100) } return false }

  it('loads on demand without blocking, serves, then unloads on idle and really frees the worker', async () => {
    const port = await freePort()
    await start(port, ['--idle-seconds', '2', '--request-timeout', '10'], { HELIX_FAKE_BALLAST_MB: '80', HELIX_FAKE_LOAD_SECONDS: '0.5' })
    const s0 = await status(port)
    expect(s0.state).toBe('unloaded')
    expect(s0.rssBytes.worker).toBeNull()
    const t0 = Date.now()
    const first = await embed(port)
    expect(first.status).toBe(503)                     // answered at once: the caller falls back to lexical search
    expect(first.headers.get('retry-after')).toBeTruthy()
    expect(Date.now() - t0).toBeLessThan(400)
    expect(await until(async () => (await status(port)).state === 'ready')).toBe(true)
    const ok = await embed(port, ['a', 'b'])
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { data: unknown[] }).data).toHaveLength(2)
    const ready = await status(port)
    expect(ready.rssBytes.worker!).toBeGreaterThan(70 * 1048576)       // ballast resident while loaded
    expect(await until(async () => (await status(port)).state === 'unloaded', 8000)).toBe(true)
    const idle = await status(port)
    expect(idle.rssBytes.worker).toBeNull()                            // worker process gone
    expect(idle.rssBytes.total).toBeLessThan(ready.rssBytes.total - 60 * 1048576)   // memory actually returned
    expect(idle.counters.unloads).toBe(1)
  })

  it('bounds the queue (429), and a stuck inference is killed at the timeout (504) and reloads on demand', async () => {
    const port = await freePort()
    await start(port, ['--idle-seconds', '0', '--request-timeout', '2', '--max-queue', '1', '--eager'], { HELIX_FAKE_INFER_SECONDS: '4' })
    expect(await until(async () => (await status(port)).state === 'ready')).toBe(true)
    const a = embed(port)                // in flight (will hit the timeout)
    await sleep(300)
    const b = embed(port)                // queued
    await sleep(300)
    const c = await embed(port)          // over the bound
    expect(c.status).toBe(429)
    expect((await a).status).toBe(504)
    await b                              // the queued one finishes (not served, worker was killed); it must not hang
    const s = await status(port)
    expect(s.state).toBe('unloaded')
    expect(s.counters.timeouts).toBeGreaterThanOrEqual(1)
    expect(s.counters.rejected_busy).toBe(1)
    expect((await embed(port)).status).toBe(503)                       // reload begins on the next request
    expect(await until(async () => (await status(port)).state === 'ready')).toBe(true)
  }, 30_000)

  it('rejects bad input and shuts down cleanly on SIGTERM, leaving no worker behind', async () => {
    const port = await freePort()
    await start(port, ['--idle-seconds', '0', '--eager'])
    expect(await until(async () => (await status(port)).state === 'ready')).toBe(true)
    expect((await fetch(`${base(port)}/v1/embeddings`, { method: 'POST', body: '{"input":[1]}' })).status).toBe(400)
    expect((await embed(port, Array(33).fill('x'))).status).toBe(400)
    expect((await embed(port, ['x'.repeat(8001)])).status).toBe(400)
    const wpid = await (async () => { const out = spawnSync('pgrep', ['-P', String(child!.pid)]).stdout.toString().trim(); return Number(out.split('\n')[0]) })()
    expect(wpid).toBeGreaterThan(0)
    child!.kill('SIGTERM')
    const code = await new Promise<number | null>((r) => child!.once('exit', (c) => r(c)))
    expect(code).toBe(0)
    expect(await until(async () => !alive(wpid), 3000)).toBe(true)
  })
})
