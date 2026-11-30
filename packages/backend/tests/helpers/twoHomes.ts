/**
 * Real-HTTP multi-instance harness: independent Helix servers on 127.0.0.1 random ports,
 * each with its own database, data folder, encryption key and synthetic media.
 * Nothing here is mocked — Homes talk to each other over actual HTTP.
 *
 * This is a SIMULATED multi-Home rehearsal on one machine. It is not physical
 * deployment qualification.
 */
import { join } from 'path'
import { writeFileSync, mkdirSync, rmSync } from 'fs'
import { createServer } from 'net'
import { eq } from 'drizzle-orm'
import { createTestApp, type TestApp, type TestDb } from './fixtures'
import { buildServer, type ServerLogOptions } from '../../src/server'
import { scanLibrary } from '../../src/services/scanner'
import { libraries, nodes } from '../../src/db/schema'
import type { Library } from '@helix/shared'

export interface Home {
  app: TestApp
  db: TestDb
  localNodeId: string
  adminCookie: string
  testDir: string
  url: string
  port: number
  name: string
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      s.close(() => resolve(port))
    })
  })
}

export async function startHome(prefix: string, name: string, logOptions?: ServerLogOptions): Promise<Home> {
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const h = await createTestApp(prefix, url, logOptions)
  await h.db.update(nodes).set({ name }).where(eq(nodes.id, h.localNodeId))
  await h.app.listen({ port, host: '127.0.0.1' })
  return { ...h, url, port, name }
}

/** Stop serving (data stays) — the Home is "offline". */
export async function stopHome(h: Home): Promise<void> {
  await h.app.close()
}

/** Serve the same Home (same database, key and folders) again on the same port. */
export async function restartHome(h: Home): Promise<void> {
  const app = buildServer(h.db, h.localNodeId, h.url, h.testDir)
  await app.ready()
  await app.listen({ port: h.port, host: '127.0.0.1' })
  h.app = app
}

export async function disposeHome(h: Home | undefined): Promise<void> {
  if (!h) return
  await h.app.close().catch(() => undefined)
  rmSync(h.testDir, { recursive: true, force: true })
}

/** Deterministic synthetic bytes (not real media; streaming is byte-exact). */
export function synth(path: string, seed: number, size = 64 * 1024): Buffer {
  mkdirSync(join(path, '..'), { recursive: true })
  const b = Buffer.alloc(size)
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed) & 0xff
  writeFileSync(path, b)
  return b
}

export async function scanHome(h: Home, libId: string): Promise<void> {
  const [l] = await h.db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(l as unknown as Library, h.localNodeId, h.db)
}

export const inject = (h: Home, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, opts: { cookie?: string; payload?: object; headers?: Record<string, string> } = {}) =>
  h.app.inject({ method, url, headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) }, ...(opts.payload ? { payload: opts.payload } : {}) })

/** Real HTTP request to a Home (not inject) — what another Home would send. */
export async function http(h: Home, method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; json: any; text: string }> {
  const res = await fetch(`${h.url}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json: unknown = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, json, text }
}

export type { TestDb, TestApp }
