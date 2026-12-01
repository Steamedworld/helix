/**
 * Wave VI Phase 2: optimized download artifacts — tiers, preparation, lease binding, isolation, cleanup.
 * Uses real ffmpeg on a generated clip. Skipped (and reported as skipped) when ffmpeg is not installed.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { createHash } from 'crypto'
import { execFileSync, spawnSync } from 'child_process'
import { rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, utimesSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems, mediaFiles, mediaStreams, downloadLeases, downloadArtifacts } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { probeAndStoreMediaFile } from '../src/services/playback/probe'
import { artifactsIdle, buildArtifactArgs, cleanupArtifacts, artifactDir, estimateTierBytes, TIER_POLICY } from '../src/services/downloadArtifacts'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
let app: TestApp, db: TestDb, dir: string, adminCookie: string, localNodeId: string
let itemId: string, libId: string, filePath: string
let bob: { id: string }, alice: { id: string }
let ip = 1
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
async function device(username: string, name = 'Phone') {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.8.0.${ip++}`, payload: { username, password: 'password123', device: { name, platform: 'android_phone' } } })
  return r.json().data as { accessToken: string; deviceSessionId: string }
}
const authorize = (tok: string, quality: string) =>
  app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(tok), payload: { mediaItemId: itemId, quality } })
async function prepared(tok: string, quality: string) {
  let r = await authorize(tok, quality)
  for (let i = 0; i < 100 && r.statusCode === 202; i++) { await artifactsIdle(); r = await authorize(tok, quality) }
  return r
}

describe.skipIf(!hasFfmpeg)('optimized download artifacts (real ffmpeg)', () => {
  beforeAll(async () => {
    const h = await createTestApp('artifacts'); app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie; localNodeId = h.localNodeId
    const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
    filePath = join(root, 'Clip (2020)', 'Clip (2020).mp4')
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6', '-c:v', 'libx264', '-b:v', '3000k', '-c:a', 'aac', '-shortest', filePath])
    libId = await createLocalLibrary(db, localNodeId, 'Movies', root)
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
    await scanLibrary(lib as unknown as Library, localNodeId, db)
    itemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0].id
    for (const f of await db.select().from(mediaFiles)) await probeAndStoreMediaFile(db, f.id)
    bob = await createUser(db, app, 'bob'); alice = await createUser(db, app, 'alice')
    await grant(db, libId, bob.id, true, true); await grant(db, libId, alice.id, true, true)
    await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${bob.id}`, headers: { cookie: adminCookie }, payload: { can_view: true, can_play: true, can_download: true } })
  }, 90000)
  afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

  it('lists the tiers with their exact policy and per-title estimates that never exceed the original', async () => {
    const b = await device('bob')
    const caps = (await app.inject({ method: 'GET', url: '/api/v1/downloads/capabilities', headers: bearer(b.accessToken) })).json().data
    expect(caps.qualities.map((q: { id: string }) => q.id)).toEqual(['original', 'high', 'balanced', 'saver'])
    const bal = caps.qualities.find((q: { id: string }) => q.id === 'balanced')
    expect(bal).toMatchObject({ available: true, maxHeight: 720, videoKbps: 2500, audioKbps: 128 })
    const est = (await app.inject({ method: 'GET', url: `/api/v1/downloads/estimate?mediaItemId=${itemId}`, headers: bearer(b.accessToken) })).json().data
    const original = est.tiers.find((t: { id: string }) => t.id === 'original').estimatedBytes
    expect(original).toBe(readFileSync(filePath).length)
    for (const t of est.tiers) { expect(t.estimatedBytes).not.toBeNull(); expect(t.estimatedBytes).toBeLessThanOrEqual(original) }
  })

  it('prepares a complete seekable MP4, binds the lease to its size and checksum, and serves ranges', async () => {
    const b = await device('bob')
    const first = await authorize(b.accessToken, 'saver')
    expect(first.statusCode).toBe(202); expect(first.json().data.state).toBe('preparing')
    const art = first.json().data.artifactId
    await artifactsIdle()
    expect((await app.inject({ method: 'GET', url: `/api/v1/downloads/artifacts/${art}`, headers: bearer(b.accessToken) })).json().data.state).toBe('ready')
    const r = await authorize(b.accessToken, 'saver'); expect(r.statusCode).toBe(200)
    const lease = r.json().data
    expect(lease.quality).toBe('saver')
    expect(JSON.stringify(r.json())).not.toContain(dir) // no paths
    const full = await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(b.accessToken) })
    expect(full.statusCode).toBe(200)
    expect(full.rawPayload.length).toBe(lease.sizeBytes)
    expect(createHash('sha256').update(full.rawPayload).digest('hex')).toBe(lease.sha256)
    expect(lease.sizeBytes).toBeLessThan(readFileSync(filePath).length)
    // complete + seekable: faststart puts the index before the media data, and ffprobe reads a finite duration and ≤480p
    const head = full.rawPayload.subarray(0, 4096).toString('latin1'); expect(head.indexOf('moov')).toBeGreaterThan(-1)
    expect(head.indexOf('moov')).toBeLessThan(full.rawPayload.toString('latin1').indexOf('mdat') + 1)
    const out = join(dir, 'probe.mp4'); writeFileSync(out, full.rawPayload)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', out]).toString())
    expect(Number(probe.format.duration)).toBeGreaterThan(5)
    expect(probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video').height).toBeLessThanOrEqual(480)
    const p1 = await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: 'bytes=0-999' } })
    const p2 = await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: 'bytes=1000-' } })
    expect([p1.statusCode, p2.statusCode]).toEqual([206, 206])
    expect(createHash('sha256').update(Buffer.concat([p1.rawPayload, p2.rawPayload])).digest('hex')).toBe(lease.sha256)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: `bytes=${lease.sizeBytes + 10}-` } })).statusCode).toBe(416)
  }, 90000)

  it('a user without download permission cannot start, see or fetch an artifact', async () => {
    const b = await device('bob'); const a = await device('alice')
    const lease = (await prepared(b.accessToken, 'saver')).json().data
    const denied = await authorize(a.accessToken, 'saver'); expect(denied.statusCode).toBe(403); expect(denied.json().code).toBe('download_not_permitted')
    const [art] = await db.select().from(downloadArtifacts)
    expect((await app.inject({ method: 'GET', url: `/api/v1/downloads/artifacts/${art.id}`, headers: bearer(a.accessToken) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(a.accessToken) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: `/api/v1/downloads/artifacts/${art.id}`, headers: { cookie: adminCookie } })).statusCode).toBe(403) // web session
  }, 60000)

  it('revoking the device or withdrawing download permission stops transfers of an artifact lease too', async () => {
    const b = await device('bob', 'Revoked')
    const l = (await prepared(b.accessToken, 'saver')).json().data
    await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${bob.id}`, headers: { cookie: adminCookie }, payload: { can_view: true, can_play: true, can_download: false } })
    const f = await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })
    expect(f.statusCode).toBe(403); expect(f.json().code).toBe('lease_revoked')
    await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${bob.id}`, headers: { cookie: adminCookie }, payload: { can_view: true, can_play: true, can_download: true } })
    expect((await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(200)
  }, 60000)

  it('a replaced source invalidates the artifact: the next request prepares a new one', async () => {
    const b = await device('bob', 'Stale')
    const l1 = (await prepared(b.accessToken, 'balanced')).json().data
    const [oldArt] = await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.tier, 'balanced'))
    // same name, different content/size
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '4', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', filePath])
    const l2 = await prepared(b.accessToken, 'balanced')
    expect(l2.statusCode).toBe(200)
    const arts = await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.tier, 'balanced'))
    expect(arts.some((a) => a.id === oldArt.id)).toBe(false)
    expect(l2.json().data.sha256).not.toBe(l1.sha256)
    // the old lease cannot be used to fetch bytes it no longer matches
    const old = await app.inject({ method: 'GET', url: l1.fileUrl, headers: bearer(b.accessToken) })
    expect([403, 404]).toContain(old.statusCode)
  }, 90000)

  it('housekeeping removes idle, orphaned and partial files only inside the artifact directory, and keeps leased artifacts', async () => {
    const b = await device('bob', 'Housekeeping')
    const lease = (await prepared(b.accessToken, 'high')).json().data
    const dirPath = artifactDir(dir)
    const outside = join(dir, 'lib', 'keep-me.txt'); writeFileSync(outside, 'original media must survive')
    const orphan = join(dirPath, `${crypto.randomUUID()}.mp4`); writeFileSync(orphan, 'x')
    const orphanPart = join(dirPath, `${crypto.randomUUID()}.part`); writeFileSync(orphanPart, 'x')
    const stranger = join(dirPath, 'notes.txt'); writeFileSync(stranger, 'not ours')
    const future = Date.now() + 10 * 24 * 3600_000
    const r = await cleanupArtifacts(db, dir, future)
    expect(existsSync(orphan)).toBe(false); expect(existsSync(orphanPart)).toBe(false)
    expect(existsSync(stranger)).toBe(true); expect(existsSync(outside)).toBe(true); expect(existsSync(filePath)).toBe(true)
    expect(r.orphanFiles).toBeGreaterThanOrEqual(2)
    // the artifact under a live lease (evaluated at "now" for the lease) is kept; once the lease is released it is idle and goes
    expect((await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.tier, 'high'))).length).toBe(1)
    await app.inject({ method: 'DELETE', url: `/api/v1/downloads/${lease.leaseId}`, headers: bearer(b.accessToken) })
    await cleanupArtifacts(db, dir, future)
    expect((await db.select().from(downloadArtifacts).where(eq(downloadArtifacts.tier, 'high'))).length).toBe(0)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(403)
  }, 90000)
})

describe.skipIf(!hasFfmpeg)('offline audio and subtitle tracks', () => {
  let tapp: TestApp, tdb: TestDb, tdir: string, tAdmin: string, node: string, item: string, lib: string, srtPath: string
  let usr: { id: string }, other: { id: string }
  const tip = { n: 1 }
  async function dev(username: string) {
    const r = await tapp.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.9.0.${tip.n++}`, payload: { username, password: 'password123', device: { name: 'Phone', platform: 'android_phone' } } })
    return r.json().data as { accessToken: string }
  }
  beforeAll(async () => {
    const h = await createTestApp('tracks'); tapp = h.app; tdb = h.db; tdir = h.testDir; tAdmin = h.adminCookie; node = h.localNodeId
    const root = join(tdir, 'lib'); mkdirSync(join(root, 'Film (2021)'), { recursive: true })
    const mp4 = join(root, 'Film (2021)', 'Film (2021).mp4')
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-t', '3', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa', mp4])
    srtPath = join(root, 'Film (2021)', 'Film (2021).en.srt')
    writeFileSync(srtPath, '1\n00:00:00,500 --> 00:00:02,000\nHello there\n')
    lib = await createLocalLibrary(tdb, node, 'Movies', root)
    const [l] = await tdb.select().from(libraries).where(eq(libraries.id, lib))
    await scanLibrary(l as unknown as Library, node, tdb)
    item = (await tdb.select().from(mediaItems).where(eq(mediaItems.library_id, lib)))[0].id
    for (const f of await tdb.select().from(mediaFiles)) await probeAndStoreMediaFile(tdb, f.id)
    usr = await createUser(tdb, tapp, 'viewer'); other = await createUser(tdb, tapp, 'other')
    await grant(tdb, lib, usr.id, true, true); await grant(tdb, lib, other.id, true, true)
    await tapp.inject({ method: 'PUT', url: `/api/v1/libraries/${lib}/permissions/${usr.id}`, headers: { cookie: tAdmin }, payload: { can_view: true, can_play: true, can_download: true } })
  }, 90000)
  afterAll(async () => { await tapp.close(); rmSync(tdir, { recursive: true, force: true }) })

  it('lists audio and subtitle tracks with streaming-engine ids, serves text subtitles as WebVTT inside the lease, flags unsupported ones', async () => {
    const d = await dev('viewer')
    const lease = (await tapp.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(d.accessToken), payload: { mediaItemId: item } })).json().data
    const t = (await tapp.inject({ method: 'GET', url: `/api/v1/downloads/${lease.leaseId}/tracks`, headers: bearer(d.accessToken) })).json().data
    expect(t.audio.length).toBe(2); expect(t.audio.map((a: { language: string }) => a.language)).toEqual(['eng', 'spa']); expect(t.audio.every((a: { availableOffline: boolean }) => a.availableOffline)).toBe(true)
    const ids = (await tdb.select().from(mediaStreams).where(eq(mediaStreams.kind, 'audio'))).map((a) => a.id)
    for (const a of t.audio) expect(ids).toContain(a.id) // same ids as the streaming engine
    const sub = t.subtitles.find((s: { source: string }) => s.source === 'sidecar')
    expect(sub).toBeTruthy(); expect(sub.availableOffline).toBe(true); expect(sub.format).toBe('webvtt')
    const vtt = await tapp.inject({ method: 'GET', url: sub.url, headers: bearer(d.accessToken) })
    expect(vtt.statusCode).toBe(200); const v = vtt.json().data; expect(v.format).toBe('webvtt'); expect(v.vtt.startsWith('WEBVTT')).toBe(true); expect(v.vtt).toContain('Hello there'); expect(v.id).toBe(sub.id)
    expect(JSON.stringify(t)).not.toContain(tdir) // no filesystem paths
    // a track that is not part of this lease's file cannot be fetched, and a bogus id is a plain 404
    expect((await tapp.inject({ method: 'GET', url: `/api/v1/downloads/${lease.leaseId}/subtitles/${crypto.randomUUID()}`, headers: bearer(d.accessToken) })).statusCode).toBe(404)
    // another household member cannot read this lease's tracks or subtitles
    const o = await dev('other')
    expect((await tapp.inject({ method: 'GET', url: sub.url, headers: bearer(o.accessToken) })).statusCode).toBe(404)
    expect((await tapp.inject({ method: 'GET', url: `/api/v1/downloads/${lease.leaseId}/tracks`, headers: bearer(o.accessToken) })).statusCode).toBe(404)
    // an image-based track is reported unsupported rather than silently dropped
    const [file] = await tdb.select().from(mediaFiles)
    await tdb.insert(mediaStreams).values({ id: crypto.randomUUID(), media_file_id: file.id, stream_index: 9, kind: 'subtitle', type_index: 9, codec: 'hdmv_pgs_subtitle', language: 'fra', is_default: 0, is_forced: 0, is_hearing_impaired: 0, source: 'embedded', created_at: new Date().toISOString() })
    const t2 = (await tapp.inject({ method: 'GET', url: `/api/v1/downloads/${lease.leaseId}/tracks`, headers: bearer(d.accessToken) })).json().data
    const pgs = t2.subtitles.find((s: { language: string }) => s.language === 'fra')
    expect(pgs).toMatchObject({ availableOffline: false, unsupportedReason: 'image_based', url: null })
  }, 90000)

  it('subtitle access ends with the lease', async () => {
    const d = await dev('viewer')
    const lease = (await tapp.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(d.accessToken), payload: { mediaItemId: item } })).json().data
    const sub = (await tapp.inject({ method: 'GET', url: `/api/v1/downloads/${lease.leaseId}/tracks`, headers: bearer(d.accessToken) })).json().data.subtitles.find((s: { source: string }) => s.source === 'sidecar')
    await tapp.inject({ method: 'DELETE', url: `/api/v1/downloads/${lease.leaseId}`, headers: bearer(d.accessToken) })
    expect((await tapp.inject({ method: 'GET', url: sub.url, headers: bearer(d.accessToken) })).statusCode).toBe(403)
  }, 60000)
})

describe('tier policy (no ffmpeg needed)', () => {
  it('never upscales, scales down to the tier ceiling, tone-maps HDR and caps bitrate', () => {
    const sd = buildArtifactArgs('/m/a.mkv', '/o/x.part', 'high', { height: 480, durationSeconds: 100, hdr: false, audioTracks: 1 })
    expect(sd.join(' ')).not.toContain('scale=')
    const uhd = buildArtifactArgs('/m/a.mkv', '/o/x.part', 'balanced', { height: 2160, durationSeconds: 100, hdr: true, audioTracks: 5 })
    expect(uhd.join(' ')).toContain('scale=-2:720'); expect(uhd.join(' ')).toContain('tonemap')
    expect(uhd).toContain('2500k'); expect(uhd).toContain('+faststart')
    expect(uhd.filter((a) => a.startsWith('0:a:')).length).toBe(3) // capped at 3 audio tracks
    expect(uhd.join(' ')).not.toMatch(/-c:v copy/)
  })
  it('estimates are caps from the policy and never above the original', () => {
    expect(estimateTierBytes('saver', 3600, 10_000_000_000)).toBe(Math.round(3600 * (TIER_POLICY.saver.videoKbps + TIER_POLICY.saver.audioKbps) * 1000 / 8 * 1.03))
    expect(estimateTierBytes('high', 3600, 1_000_000)).toBe(1_000_000)
    expect(estimateTierBytes('high', null, 1_000_000)).toBeNull()
  })
})
