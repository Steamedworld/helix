/**
 * Shared fixtures for Wave II suites: isolated test app, household users, library
 * grants, and synthetic media generated with ffmpeg (test patterns + sine tones —
 * no third-party media is used).
 */
import { join } from 'path'
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { execFileSync } from 'child_process'
import { createDb } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { bootstrap } from '../../src/bootstrap'
import { buildServer, type ServerLogOptions } from '../../src/server'
import { users, libraries, libraryPermissions } from '../../src/db/schema'
import { hashPassword } from '../../src/services/auth/password'
import { COOKIE_NAME } from '../../src/middleware/auth'
import { setupAuth } from './auth'

export type TestDb = ReturnType<typeof createDb>
export type TestApp = ReturnType<typeof buildServer>

export function ffmpegAvailable(): boolean {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' })
    execFileSync('ffprobe', ['-hide_banner', '-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export async function createTestApp(prefix: string, baseUrl = 'http://localhost:3001', logOptions?: ServerLogOptions) {
  const testDir = join(tmpdir(), `helix-${prefix}-${crypto.randomUUID()}`)
  mkdirSync(testDir, { recursive: true })
  const db = createDb(join(testDir, 'test.db'))
  runMigrations(db, join(__dirname, '../../drizzle'))
  const localNodeId = await bootstrap(db, testDir)
  const app = buildServer(db, localNodeId, baseUrl, testDir, logOptions)
  await app.ready()
  const adminCookie = await setupAuth(app)
  return { testDir, db, app, localNodeId, adminCookie }
}

export async function createUser(db: TestDb, app: TestApp, username: string): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await db.insert(users).values({
    id, display_name: username, role: 'user', username, password_hash: await hashPassword('password123'),
    disabled: 0, created_at: now, updated_at: now,
  })
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: 'password123' } })
  if (res.statusCode !== 200) throw new Error(`Login failed: ${res.body}`)
  const raw = res.headers['set-cookie']
  const cookieStr = Array.isArray(raw) ? raw[0] : String(raw)
  const m = cookieStr.match(new RegExp(`${COOKIE_NAME}=([^;]+)`))
  return { id, cookie: `${COOKIE_NAME}=${m![1]}` }
}

export async function grant(db: TestDb, libraryId: string, userId: string, canView = true, canPlay = true) {
  const now = new Date().toISOString()
  await db.insert(libraryPermissions).values({
    id: crypto.randomUUID(), library_id: libraryId, user_id: userId, can_view: canView, can_play: canPlay, created_at: now, updated_at: now,
  })
}

export async function createLocalLibrary(db: TestDb, nodeId: string, name: string, rootPath: string, kind: 'movies' | 'tv' = 'movies') {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  mkdirSync(rootPath, { recursive: true })
  await db.insert(libraries).values({ id, node_id: nodeId, name, kind, root_path: rootPath, scan_status: 'idle', created_at: now, updated_at: now })
  return id
}

function ff(args: string[]) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' })
}

/** H.264 + AAC in MP4 — browser direct-play compatible. */
export function makeMp4(path: string, seconds = 6) {
  mkdirSync(join(path, '..'), { recursive: true })
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-shortest', path])
}

/**
 * Matroska: H.264 video, AC-3 English (track 0) + AAC French (track 1), embedded
 * forced English SubRip subtitle.
 */
export function makeMultiTrackMkv(path: string, seconds = 6) {
  mkdirSync(join(path, '..'), { recursive: true })
  const srt = `${path}.tmp.srt`
  writeFileSync(srt, '1\n00:00:01,000 --> 00:00:03,000\nHello\n\n2\n00:00:04,000 --> 00:00:05,500\nWorld\n')
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-i', srt, '-t', String(seconds),
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '24', '-pix_fmt', 'yuv420p', '-c:a:0', 'ac3', '-c:a:1', 'aac', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=fra', '-metadata:s:s:0', 'language=eng',
    '-disposition:a:0', 'default', '-disposition:s:0', 'forced', '-shortest', path])
  try { unlinkSync(srt) } catch { /* ignore */ }
}

/** HEVC video + AAC in MKV — requires transcoding for browsers without HEVC. */
export function makeHevcMkv(path: string, seconds = 3) {
  mkdirSync(join(path, '..'), { recursive: true })
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(seconds), '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'aac', '-shortest', path])
}

export function writeSrt(path: string, text = 'Sidecar line') {
  writeFileSync(path, `1\n00:00:00,500 --> 00:00:02,000\n${text}\n`)
}

export function ensureDir(p: string) {
  if (!existsSync(p)) mkdirSync(p, { recursive: true })
}
