/**
 * Helix intelligent playback engine — Wave II Phase 2
 *
 * Part 1: decision engine (pure)          Part 4: subtitles + filesystem safety
 * Part 2: probing + sidecar discovery      Part 5: preferences, sessions, capabilities
 * Part 3: decision + conversion routes     Part 6: conversion process management
 *
 * Media fixtures are synthetic (ffmpeg test patterns and tones). Suites that need
 * ffmpeg are skipped — and reported as skipped — on hosts without it.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { rmSync, writeFileSync, symlinkSync, mkdirSync } from 'fs'
import { execFileSync } from 'child_process'
import { eq } from 'drizzle-orm'
import { mediaFiles, mediaItems, mediaStreams, libraries } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { probeAndStoreMediaFile, parseSidecarName, parseFfprobeOutput } from '../src/services/playback/probe'
import { decidePlayback, DEFAULT_CLIENT_PROFILE, type DecisionMedia, type DecisionStream } from '../src/services/playback/decision'
import { buildConversionArgs, startConversion, stopAllConversions, activeConversionCount, ConversionBusyError } from '../src/services/playback/transcodeSessions'
import { srtToVtt, shiftVtt } from '../src/services/playback/subtitles'
import { createTestApp, createUser, grant, createLocalLibrary, ffmpegAvailable, makeMp4, makeMultiTrackMkv, makeHevcMkv, writeSrt, type TestDb, type TestApp } from './helpers/fixtures'
import type { Library } from '@helix/shared'

const HAS_FFMPEG = ffmpegAvailable()

// ─── Part 1: decision engine ──────────────────────────────────────────────────

function stream(p: Partial<DecisionStream> & Pick<DecisionStream, 'kind' | 'typeIndex'>): DecisionStream {
  return {
    id: crypto.randomUUID(), codec: null, language: null, title: null, channels: null, width: null, height: null,
    isDefault: false, isForced: false, isHearingImpaired: false, source: 'embedded', ...p,
  }
}

function media(p: Partial<DecisionMedia> = {}): DecisionMedia {
  return {
    container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, durationSeconds: 600, probed: true,
    streams: [stream({ kind: 'video', typeIndex: 0, codec: 'h264', width: 1920, height: 1080 }), stream({ kind: 'audio', typeIndex: 0, codec: 'aac', language: 'eng', channels: 2, isDefault: true })],
    ...p,
  }
}

const SERVER = { canRemux: true, canTranscode: true }
const NO_FFMPEG = { canRemux: false, canTranscode: false }

describe('Playback decision engine', () => {
  it('direct-plays browser-compatible MP4', () => {
    const d = decidePlayback(media(), DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('direct_play')
    expect(d.reasons).toEqual(['compatible'])
    expect(d.videoAction).toBe('direct')
  })

  it('remuxes when only the container is unsupported', () => {
    const d = decidePlayback(media({ container: 'mkv' }), DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('remux')
    expect(d.reasons).toContain('container_unsupported')
    expect(d.explanation).toMatch(/Quality is unchanged/)
  })

  it('transcodes audio only when the audio codec is unsupported', () => {
    const m = media({ streams: [stream({ kind: 'video', typeIndex: 0, codec: 'h264', height: 1080 }), stream({ kind: 'audio', typeIndex: 0, codec: 'dts', channels: 6 })] })
    const d = decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('audio_transcode')
    expect(d.videoAction).toBe('copy')
    expect(d.audioAction).toBe('transcode')
  })

  it('transcodes video the client cannot decode', () => {
    const m = media({ container: 'mkv', streams: [stream({ kind: 'video', typeIndex: 0, codec: 'hevc', height: 2160 }), stream({ kind: 'audio', typeIndex: 0, codec: 'aac' })] })
    const d = decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('transcode')
    expect(d.reasons).toContain('video_codec_unsupported')
    // The same file direct-plays on a client that declares HEVC + MKV support.
    const hevcClient = { ...DEFAULT_CLIENT_PROFILE, containers: ['mkv', 'mp4'], videoCodecs: ['h264', 'hevc'] }
    expect(decidePlayback(m, hevcClient, SERVER).strategy).toBe('direct_play')
  })

  it('downscales when the quality preference is below the source', () => {
    const d = decidePlayback(media(), DEFAULT_CLIENT_PROFILE, SERVER, { quality: '720p' })
    expect(d.strategy).toBe('transcode')
    expect(d.targetHeight).toBe(720)
    expect(d.reasons).toContain('quality_limit')
    expect(d.explanation).toContain('720p')
  })

  it('remuxes to honour a non-default audio track selection', () => {
    const m = media({ streams: [...media().streams, stream({ kind: 'audio', typeIndex: 1, codec: 'aac', language: 'fra' })] })
    const d = decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { audioTrack: 1 })
    expect(d.strategy).toBe('remux')
    expect(d.audioTrack).toBe(1)
    expect(d.reasons).toContain('audio_track_selected')
  })

  it('selects the preferred audio language automatically', () => {
    const m = media({ streams: [...media().streams, stream({ kind: 'audio', typeIndex: 1, codec: 'aac', language: 'fra' })] })
    const d = decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { preferences: { audioLanguage: 'fr' } })
    expect(d.audioTrack).toBe(1)
  })

  it('reports unsupported (calmly) when conversion is needed but ffmpeg is absent', () => {
    const d = decidePlayback(media({ container: 'mkv' }), DEFAULT_CLIENT_PROFILE, NO_FFMPEG)
    expect(d.strategy).toBe('unsupported')
    expect(d.reasons).toContain('server_ffmpeg_unavailable')
    expect(d.explanation).toMatch(/FFmpeg/)
    // Compatible media still direct-plays without ffmpeg.
    expect(decidePlayback(media(), DEFAULT_CLIENT_PROFILE, NO_FFMPEG).strategy).toBe('direct_play')
  })

  it('falls back to legacy direct play for never-probed media in a compatible container', () => {
    const d = decidePlayback(media({ probed: false, streams: [], videoCodec: null, audioCodec: null }), DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('direct_play')
    expect(d.reasons).toContain('codec_unknown_assumed_compatible')
  })

  it('reports media with no playable streams as unsupported', () => {
    const d = decidePlayback(media({ streams: [] }), DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.strategy).toBe('unsupported')
    expect(d.reasons).toEqual(['no_playable_streams'])
  })

  it('subtitle selection honours forced, auto, always, off and explicit choices', () => {
    const forced = stream({ kind: 'subtitle', typeIndex: 0, codec: 'subrip', language: 'eng', isForced: true })
    const full = stream({ kind: 'subtitle', typeIndex: 1, codec: 'subrip', language: 'eng' })
    const fra = stream({ kind: 'subtitle', typeIndex: 2, codec: 'subrip', language: 'fra' })
    const m = media({ streams: [...media().streams, forced, full, fra] })
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER).subtitle?.id).toBe(forced.id)
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { preferences: { subtitleMode: 'off' } }).subtitle).toBeNull()
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { preferences: { subtitleMode: 'always', subtitleLanguage: 'fr' } }).subtitle?.id).toBe(fra.id)
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { subtitleTrack: full.id }).subtitle?.id).toBe(full.id)
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { subtitleTrack: 'off' }).subtitle).toBeNull()
  })

  it('auto mode shows full subtitles only for foreign-language audio', () => {
    const fraAudio = stream({ kind: 'audio', typeIndex: 0, codec: 'aac', language: 'fra' })
    const engSub = stream({ kind: 'subtitle', typeIndex: 0, codec: 'subrip', language: 'eng' })
    const m = media({ streams: [media().streams[0], fraAudio, engSub] })
    expect(decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER, { preferences: { subtitleLanguage: 'en' } }).subtitle?.id).toBe(engSub.id)
    const engAudio = media({ streams: [...media().streams, engSub] })
    expect(decidePlayback(engAudio, DEFAULT_CLIENT_PROFILE, SERVER, { preferences: { subtitleLanguage: 'en' } }).subtitle).toBeNull()
  })

  it('image-based subtitles are listed but flagged undeliverable instead of failing playback (server cannot convert)', () => {
    const pgs = stream({ kind: 'subtitle', typeIndex: 0, codec: 'hdmv_pgs_subtitle', language: 'eng' })
    const d = decidePlayback(media({ streams: [...media().streams, pgs] }), DEFAULT_CLIENT_PROFILE, { canRemux: true, canTranscode: false }, { subtitleTrack: pgs.id })
    expect(d.strategy).toBe('direct_play')
    expect(d.subtitle).toBeNull()
    expect(d.subtitleNotice).toBe('subtitle_format_unsupported')
    expect(d.subtitleTracks[0].deliverable).toBe(false)
  })

  it('labels tracks with languages and channel layouts', () => {
    const m = media({ streams: [media().streams[0], stream({ kind: 'audio', typeIndex: 0, codec: 'ac3', language: 'deu', channels: 6, title: 'Director commentary' })] })
    const d = decidePlayback(m, DEFAULT_CLIENT_PROFILE, SERVER)
    expect(d.audioTracks[0].label).toBe('German · AC3 · 5.1 — Director commentary')
  })
})

// ─── Part 2: probing ──────────────────────────────────────────────────────────

describe('Probe parsing and sidecar names', () => {
  it('parses sidecar language/forced/SDH tokens and rejects unrelated files', () => {
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020).srt')).toMatchObject({ language: null, forced: false })
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020).en.srt')).toMatchObject({ language: 'eng' })
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020).eng.forced.srt')).toMatchObject({ language: 'eng', forced: true })
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020).fr.sdh.vtt')).toMatchObject({ language: 'fra', hearingImpaired: true, codec: 'webvtt' })
    expect(parseSidecarName('Film (2020).mkv', 'Other Film.en.srt')).toBeNull()
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020)-trailer.srt')).toBeNull()
    expect(parseSidecarName('Film (2020).mkv', 'Film (2020).en.txt')).toBeNull()
  })

  it('ignores embedded cover art and normalises codecs/languages', () => {
    const parsed = parseFfprobeOutput({
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160 },
        { index: 1, codec_type: 'audio', codec_name: 'eac3', channels: 6, tags: { language: 'ger' }, disposition: { default: 1 } },
        { index: 2, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
      ],
      format: { duration: '125.5' },
    })
    expect(parsed.streams.map((s) => s.kind)).toEqual(['video', 'audio'])
    expect(parsed.streams[1]).toMatchObject({ codec: 'eac3', language: 'deu', isDefault: true })
    expect(parsed.durationSeconds).toBe(125.5)
  })
})

describe.skipIf(!HAS_FFMPEG)('Probe against synthetic media', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>
  let mkvFileId: string

  beforeAll(async () => {
    ctx = await createTestApp('probe')
    const root = join(ctx.testDir, 'media')
    makeMultiTrackMkv(join(root, 'Probe Film (2021)', 'Probe Film (2021).mkv'))
    writeSrt(join(root, 'Probe Film (2021)', 'Probe Film (2021).de.srt'))
    const libId = await createLocalLibrary(ctx.db, ctx.localNodeId, 'Movies', root)
    const [lib] = await ctx.db.select().from(libraries).where(eq(libraries.id, libId))
    process.env.HELIX_PROBE_ON_SCAN = 'true'
    try {
      await scanLibrary(lib as unknown as Library, ctx.localNodeId, ctx.db)
    } finally {
      process.env.HELIX_PROBE_ON_SCAN = 'false'
    }
    const [f] = await ctx.db.select().from(mediaFiles)
    mkvFileId = f.id
  }, 60000)

  afterAll(async () => {
    await ctx.app.close()
    rmSync(ctx.testDir, { recursive: true, force: true })
  })

  it('scan-time probe stores video, both audio tracks, the embedded subtitle and the sidecar', async () => {
    const rows = await ctx.db.select().from(mediaStreams).where(eq(mediaStreams.media_file_id, mkvFileId))
    const kinds = rows.map((r) => `${r.kind}:${r.codec}:${r.language ?? '-'}:${r.source}`).sort()
    expect(kinds).toEqual([
      'audio:aac:fra:embedded', 'audio:ac3:eng:embedded',
      'subtitle:subrip:deu:sidecar', 'subtitle:subrip:eng:embedded',
      'video:h264:-:embedded',
    ])
    expect(rows.find((r) => r.source === 'embedded' && r.kind === 'subtitle')!.is_forced).toBe(1)
    const [file] = await ctx.db.select().from(mediaFiles).where(eq(mediaFiles.id, mkvFileId))
    expect(file.probe_status).toBe('ok')
    expect(file.probed_at).not.toBeNull()
  })

  it('re-probing is idempotent (stream rows replaced, not duplicated)', async () => {
    await probeAndStoreMediaFile(ctx.db, mkvFileId)
    const rows = await ctx.db.select().from(mediaStreams).where(eq(mediaStreams.media_file_id, mkvFileId))
    expect(rows).toHaveLength(5)
  })

  it('a non-media file is recorded as probe failure without throwing', async () => {
    const root = join(ctx.testDir, 'junk')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'Broken (2000).mp4'), 'not a video')
    const libId = await createLocalLibrary(ctx.db, ctx.localNodeId, 'Junk', root)
    const [lib] = await ctx.db.select().from(libraries).where(eq(libraries.id, libId))
    await scanLibrary(lib as unknown as Library, ctx.localNodeId, ctx.db)
    const [f] = await ctx.db.select().from(mediaFiles).where(eq(mediaFiles.library_id, libId))
    const summary = await probeAndStoreMediaFile(ctx.db, f.id)
    expect(summary?.status).toBe('failed')
  })
})

// ─── Part 3–5: routes ─────────────────────────────────────────────────────────

describe.skipIf(!HAS_FFMPEG)('Playback engine routes', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>
  let db: TestDb
  let app: TestApp
  let mp4ItemId: string
  let mkvItemId: string
  let hevcItemId: string
  let mkvFileId: string
  let mp4FileId: string
  let viewer: { id: string; cookie: string }
  let outsider: { id: string; cookie: string }
  let libId: string
  let otherLibId: string
  let otherItemId: string

  async function decision(itemId: string, cookie: string, body: Record<string, unknown> = {}) {
    const res = await app.inject({ method: 'POST', url: `/api/v1/media/${itemId}/playback-decision`, headers: { Cookie: cookie }, payload: body })
    return { status: res.statusCode, body: JSON.parse(res.body), raw: res.body }
  }

  function pathOf(url: string) {
    return url.replace('http://localhost:3001', '')
  }

  beforeAll(async () => {
    ctx = await createTestApp('engine')
    db = ctx.db
    app = ctx.app
    const root = join(ctx.testDir, 'media')
    makeMp4(join(root, 'Direct Film (2020)', 'Direct Film (2020).mp4'))
    makeMultiTrackMkv(join(root, 'Tracks Film (2021)', 'Tracks Film (2021).mkv'))
    writeSrt(join(root, 'Tracks Film (2021)', 'Tracks Film (2021).de.srt'), 'Sidecar line')
    makeHevcMkv(join(root, 'Hevc Film (2022)', 'Hevc Film (2022).mkv'))
    libId = await createLocalLibrary(db, ctx.localNodeId, 'Movies', root)
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
    await scanLibrary(lib as unknown as Library, ctx.localNodeId, db)
    const items = await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId))
    mp4ItemId = items.find((i) => i.title === 'Direct Film')!.id
    mkvItemId = items.find((i) => i.title === 'Tracks Film')!.id
    hevcItemId = items.find((i) => i.title === 'Hevc Film')!.id
    const files = await db.select().from(mediaFiles)
    mkvFileId = files.find((f) => f.media_item_id === mkvItemId)!.id
    mp4FileId = files.find((f) => f.media_item_id === mp4ItemId)!.id

    const otherRoot = join(ctx.testDir, 'private')
    makeMp4(join(otherRoot, 'Private Film (2019)', 'Private Film (2019).mp4'), 2)
    otherLibId = await createLocalLibrary(db, ctx.localNodeId, 'Private', otherRoot)
    const [olib] = await db.select().from(libraries).where(eq(libraries.id, otherLibId))
    await scanLibrary(olib as unknown as Library, ctx.localNodeId, db)
    otherItemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, otherLibId)))[0].id

    viewer = await createUser(db, app, 'viewer')
    outsider = await createUser(db, app, 'outsider')
    await grant(db, libId, viewer.id, true, true)
    await grant(db, libId, outsider.id, true, false)
  }, 120000)

  afterAll(async () => {
    stopAllConversions()
    await app.close()
    rmSync(ctx.testDir, { recursive: true, force: true })
  })

  it('lazily probes and direct-plays compatible MP4 with a signed URL and no filesystem path', async () => {
    const d = await decision(mp4ItemId, viewer.cookie)
    expect(d.status).toBe(200)
    expect(d.body.data.strategy).toBe('direct_play')
    expect(d.body.data.seekMode).toBe('native')
    expect(d.body.data.streamUrl).toMatch(/\/media-files\/[0-9a-f-]+\/stream\?token=/)
    expect(d.raw).not.toContain(ctx.testDir)
    expect(d.raw).not.toMatch(/ffmpeg|-c:v|libx264/)
  })

  it('direct playback supports byte ranges and seeking (Range requests)', async () => {
    const d = await decision(mp4ItemId, viewer.cookie)
    const res = await app.inject({ method: 'GET', url: pathOf(d.body.data.streamUrl), headers: { Range: 'bytes=1000-1999' } })
    expect(res.statusCode).toBe(206)
    expect(res.headers['content-range']).toMatch(/^bytes 1000-1999\//)
    expect(res.rawPayload.length).toBe(1000)
  })

  it('picks audio transcode for MKV with AC-3 default audio on a default browser profile', async () => {
    const d = await decision(mkvItemId, viewer.cookie)
    expect(d.body.data.strategy).toBe('audio_transcode')
    expect(d.body.data.seekMode).toBe('restart')
    expect(d.body.data.audioTracks).toHaveLength(2)
    expect(d.body.data.audioTracks[0].label).toMatch(/^English · AC3/)
    expect(d.body.data.subtitle).toMatchObject({ forced: true })
    expect(d.body.data.subtitleTracks.map((t: { label: string }) => t.label)).toEqual(['English (Forced)', 'German (External)'])
  })

  it('selecting the French AAC track switches to a lossless remux', async () => {
    const d = await decision(mkvItemId, viewer.cookie, { audioTrack: 1 })
    expect(d.body.data.strategy).toBe('remux')
    expect(d.body.data.audioTrack).toBe(1)
    expect(d.body.data.streamUrl).toContain('mode=remux')
    expect(d.body.data.streamUrl).toContain('audio=1')
  })

  it('conversion stream returns fragmented MP4 that ffprobe can read, honouring the start offset', async () => {
    const d = await decision(mkvItemId, viewer.cookie, { audioTrack: 1, startSeconds: 3 })
    // Stream copy starts on a keyframe; the reported offset is that keyframe's time.
    const aligned = d.body.data.startSeconds
    expect(aligned).toBeGreaterThan(2.9) // fixture has a keyframe every second
    expect(aligned).toBeLessThanOrEqual(3)
    expect(d.body.data.streamUrl).toContain(`start=${aligned.toFixed(3)}`)
    const res = await app.inject({ method: 'GET', url: pathOf(d.body.data.streamUrl) })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(res.rawPayload.subarray(4, 8).toString('ascii')).toBe('ftyp')
    const out = join(ctx.testDir, 'remux-out.mp4')
    writeFileSync(out, res.rawPayload)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', out]).toString())
    expect(probe.streams.map((s: { codec_type: string; codec_name: string }) => `${s.codec_type}:${s.codec_name}`)).toEqual(['video:h264', 'audio:aac'])
    // Output length = source length − aligned offset (± one frame).
    expect(Math.abs(parseFloat(probe.format.duration) - (6 - aligned))).toBeLessThan(0.6)
  }, 30000)

  it('transcodes HEVC to H.264 and downscales to the requested quality', async () => {
    const d = await decision(hevcItemId, viewer.cookie, { quality: '480p' })
    expect(d.body.data.strategy).toBe('transcode')
    expect(d.body.data.targetHeight).toBe(480)
    const res = await app.inject({ method: 'GET', url: pathOf(d.body.data.streamUrl) })
    expect(res.statusCode).toBe(200)
    const out = join(ctx.testDir, 'transcode-out.mp4')
    writeFileSync(out, res.rawPayload)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', out]).toString())
    const v = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video')
    expect(v.codec_name).toBe('h264')
    expect(v.height).toBe(480)
  }, 60000)

  it('a client declaring HEVC + MKV support direct-plays the same file', async () => {
    const d = await decision(hevcItemId, viewer.cookie, { client: { containers: ['mkv', 'mp4'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac'] } })
    expect(d.body.data.strategy).toBe('direct_play')
  })

  it('rejects malformed conversion parameters and foreign / missing tokens', async () => {
    const d = await decision(mkvItemId, viewer.cookie)
    const url = new URL(d.body.data.streamUrl)
    const token = url.searchParams.get('token')!
    const base = `/api/v1/media-files/${mkvFileId}/transcode`
    expect((await app.inject({ method: 'GET', url: `${base}?token=${token}&mode=shell` })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `${base}?token=${token}&mode=transcode&height=123` })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `${base}?token=${token}&mode=remux&audio=-1` })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `${base}?token=${token}&mode=remux&start=abc` })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `/api/v1/media-files/${mp4FileId}/transcode?token=${token}&mode=remux` })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: `${base}?mode=remux` })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: `${base}?token=garbage.sig&mode=remux` })).statusCode).toBe(401)
  })

  it('enforces can_play on decisions, conversion and subtitles', async () => {
    expect((await decision(mkvItemId, outsider.cookie)).status).toBe(403)
    expect((await decision(otherItemId, viewer.cookie)).status).toBe(403)
    // A token issued while permitted stops working once can_play is revoked.
    const d = await decision(mkvItemId, viewer.cookie)
    const tokenUrl = pathOf(d.body.data.subtitle.url)
    await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${viewer.id}`, headers: { Cookie: ctx.adminCookie }, payload: { can_view: true, can_play: false } })
    expect((await app.inject({ method: 'GET', url: tokenUrl })).statusCode).toBe(403)
    await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${viewer.id}`, headers: { Cookie: ctx.adminCookie }, payload: { can_view: true, can_play: true } })
    expect((await app.inject({ method: 'GET', url: tokenUrl })).statusCode).toBe(200)
  })

  // ─── Part 4: subtitles ──────────────────────────────────────────────────────

  it('serves embedded and sidecar subtitles as WebVTT, with optional timeline offset', async () => {
    const d = await decision(mkvItemId, viewer.cookie)
    const [embedded, sidecar] = d.body.data.subtitleTracks
    const e = await app.inject({ method: 'GET', url: pathOf(embedded.url) })
    expect(e.statusCode).toBe(200)
    expect(e.headers['content-type']).toMatch(/text\/vtt/)
    expect(e.body).toMatch(/^WEBVTT/)
    expect(e.body).toContain('Hello')
    const s = await app.inject({ method: 'GET', url: pathOf(sidecar.url) })
    expect(s.body).toContain('Sidecar line')
    const shifted = await app.inject({ method: 'GET', url: `${pathOf(embedded.url)}&offset=2` })
    // Source cues 1.0–3.0 s and 4.0–5.5 s (plus the container start offset of a few ms).
    expect(shifted.body).toMatch(/00:00:00\.000 --> 00:00:01\.0\d\d/)
    expect(shifted.body).toMatch(/00:00:02\.0\d\d --> 00:00:03\.5\d\d/)
  })

  it('refuses sidecar entries that escape the media directory (traversal and symlink)', async () => {
    const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, mkvFileId))
    writeFileSync(join(ctx.testDir, 'secret.srt'), '1\n00:00:00,000 --> 00:00:01,000\nTOP SECRET\n')
    const mediaDir = join(file.path, '..')
    symlinkSync(join(ctx.testDir, 'secret.srt'), join(mediaDir, 'Tracks Film (2021).link.srt'))
    const now = new Date().toISOString()
    const bad = [
      { id: crypto.randomUUID(), name: '../../secret.srt' },
      { id: crypto.randomUUID(), name: 'Tracks Film (2021).link.srt' },
      { id: crypto.randomUUID(), name: '/etc/passwd.srt' },
    ]
    for (const b of bad) {
      await db.insert(mediaStreams).values({ id: b.id, media_file_id: mkvFileId, kind: 'subtitle', type_index: 90, codec: 'subrip', source: 'sidecar', sidecar_filename: b.name, created_at: now })
    }
    const d = await decision(mp4ItemId, viewer.cookie)
    void d
    const token = new URL((await decision(mkvItemId, viewer.cookie)).body.data.streamUrl).searchParams.get('token')
    for (const b of bad) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/media-files/${mkvFileId}/subtitles/${b.id}?token=${token}` })
      expect(res.statusCode).toBe(404)
      expect(res.body).not.toContain('TOP SECRET')
    }
    await db.delete(mediaStreams).where(eq(mediaStreams.type_index, 90))
  })

  it('image subtitles return 415 with a calm message; foreign stream ids are 404', async () => {
    const now = new Date().toISOString()
    const pgsId = crypto.randomUUID()
    await db.insert(mediaStreams).values({ id: pgsId, media_file_id: mkvFileId, stream_index: 9, kind: 'subtitle', type_index: 91, codec: 'hdmv_pgs_subtitle', source: 'embedded', created_at: now })
    const token = new URL((await decision(mkvItemId, viewer.cookie)).body.data.streamUrl).searchParams.get('token')
    const res = await app.inject({ method: 'GET', url: `/api/v1/media-files/${mkvFileId}/subtitles/${pgsId}?token=${token}` })
    expect(res.statusCode).toBe(415)
    expect(JSON.parse(res.body).error).toMatch(/image-based/)
    const mp4Token = new URL((await decision(mp4ItemId, viewer.cookie)).body.data.streamUrl).searchParams.get('token')
    expect((await app.inject({ method: 'GET', url: `/api/v1/media-files/${mp4FileId}/subtitles/${pgsId}?token=${mp4Token}` })).statusCode).toBe(404)
    await db.delete(mediaStreams).where(eq(mediaStreams.id, pgsId))
  })

  // ─── Part 5: preferences, sessions, capabilities ───────────────────────────

  it('viewer preferences persist per user, validate input, and drive track selection', async () => {
    const def = await app.inject({ method: 'GET', url: '/api/v1/me/preferences', headers: { Cookie: viewer.cookie } })
    expect(JSON.parse(def.body).data).toMatchObject({ audioLanguage: null, subtitleMode: 'auto', playbackQuality: 'original' })
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/me/preferences', headers: { Cookie: viewer.cookie }, payload: { subtitleMode: 'loud' } })
    expect(bad.statusCode).toBe(400)
    const unknown = await app.inject({ method: 'PUT', url: '/api/v1/me/preferences', headers: { Cookie: viewer.cookie }, payload: { isAdmin: true } })
    expect(unknown.statusCode).toBe(400)
    const put = await app.inject({ method: 'PUT', url: '/api/v1/me/preferences', headers: { Cookie: viewer.cookie }, payload: { audioLanguage: 'fr', subtitleMode: 'off' } })
    expect(JSON.parse(put.body).data).toMatchObject({ audioLanguage: 'fra', subtitleMode: 'off' })
    const d = await decision(mkvItemId, viewer.cookie)
    expect(d.body.data.audioTrack).toBe(1)
    expect(d.body.data.subtitle).toBeNull()
    // Isolation: another user's preferences are untouched.
    const other = await app.inject({ method: 'GET', url: '/api/v1/me/preferences', headers: { Cookie: outsider.cookie } })
    expect(JSON.parse(other.body).data.audioLanguage).toBeNull()
    await app.inject({ method: 'PUT', url: '/api/v1/me/preferences', headers: { Cookie: viewer.cookie }, payload: { audioLanguage: null, subtitleMode: 'auto' } })
  })

  it('playback sessions: can_play required to open, only the owner may update', async () => {
    const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, mkvFileId))
    const body = { media_item_id: mkvItemId, media_version_id: file.media_version_id, media_file_id: file.id }
    expect((await app.inject({ method: 'POST', url: '/api/v1/playback-sessions', headers: { Cookie: outsider.cookie }, payload: body })).statusCode).toBe(403)
    const created = await app.inject({ method: 'POST', url: '/api/v1/playback-sessions', headers: { Cookie: viewer.cookie }, payload: body })
    expect(created.statusCode).toBe(201)
    const sessionId = JSON.parse(created.body).data.id
    const hijack = await app.inject({ method: 'PATCH', url: `/api/v1/playback-sessions/${sessionId}`, headers: { Cookie: outsider.cookie }, payload: { state: 'stopped' } })
    expect(hijack.statusCode).toBe(404)
    const own = await app.inject({ method: 'PATCH', url: `/api/v1/playback-sessions/${sessionId}`, headers: { Cookie: viewer.cookie }, payload: { state: 'playing' } })
    expect(own.statusCode).toBe(200)
    // Mismatched version/file combinations are rejected.
    const [mp4] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, mp4FileId))
    const mismatch = await app.inject({ method: 'POST', url: '/api/v1/playback-sessions', headers: { Cookie: viewer.cookie }, payload: { ...body, media_file_id: mp4.id } })
    expect(mismatch.statusCode).toBe(404)
  })

  it('capability report separates compiled, detected and qualified acceleration; admin only', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/playback/capabilities', headers: { Cookie: viewer.cookie } })).statusCode).toBe(403)
    const res = await app.inject({ method: 'GET', url: '/api/v1/admin/playback/capabilities', headers: { Cookie: ctx.adminCookie } })
    const caps = JSON.parse(res.body).data
    expect(caps.ffmpeg.available).toBe(true)
    expect(caps.hardware.map((h: { kind: string }) => h.kind)).toEqual(['vaapi', 'qsv', 'nvenc', 'amf'])
    for (const h of caps.hardware) {
      expect(h.qualification).toBe('not_run')
      expect(h.detected).toBe(h.compiled && h.devicePresent)
    }
    const q = await app.inject({ method: 'POST', url: '/api/v1/admin/playback/capabilities/qualify', headers: { Cookie: ctx.adminCookie } })
    const qualified = JSON.parse(q.body).data
    expect(qualified.software.qualification).toBe('passed')
    for (const h of qualified.hardware) {
      // Hardware can only qualify where a device is actually present.
      if (!h.devicePresent) expect(h.qualification).not.toBe('passed')
    }
    expect(JSON.stringify(qualified)).not.toMatch(/testsrc|-c:v/)
  }, 120000)
})

// ─── Part 6: conversion process management ────────────────────────────────────

describe('Conversion argument construction', () => {
  it('never uses a shell, maps the selected track, and forces relative paths through file:', () => {
    const args = buildConversionArgs({ inputPath: 'relative;rm -rf.mkv', mode: 'remux', audioTrack: 2, targetHeight: null, startSeconds: 12.5, videoEncoder: 'libx264' })
    expect(args).toContain('file:relative;rm -rf.mkv')
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '12.500'])
    expect(args).toContain('0:a:2?')
    expect(args.join(' ')).toContain('-c:v copy')
    expect(args.join(' ')).toContain('-c:a copy')
    const t = buildConversionArgs({ inputPath: '/m/a.mkv', mode: 'transcode', audioTrack: null, targetHeight: 720, startSeconds: 0, videoEncoder: 'libx264' })
    expect(t).toContain('scale=-2:720')
    expect(t).not.toContain('-ss')
    expect(t[t.length - 1]).toBe('pipe:1')
  })

  it.skipIf(!HAS_FFMPEG || process.platform === 'win32')('limits concurrent conversions and replaces a viewer\'s previous session', async () => {
    const dir = join(tmpdir(), `helix-fifo-${crypto.randomUUID()}`)
    mkdirSync(dir, { recursive: true })
    const fifo = join(dir, 'block.mkv')
    execFileSync('mkfifo', [fifo])
    const req = { inputPath: fifo, mode: 'remux' as const, audioTrack: null, targetHeight: null, startSeconds: 0, videoEncoder: 'libx264' }
    try {
      startConversion('u1:f1', req)
      startConversion('u1:f1', req) // same viewer + file → replaces
      expect(activeConversionCount()).toBe(1)
      startConversion('u2:f1', req)
      expect(activeConversionCount()).toBe(2)
      expect(() => startConversion('u3:f1', req)).toThrow(ConversionBusyError)
    } finally {
      stopAllConversions()
      rmSync(dir, { recursive: true, force: true })
    }
    expect(activeConversionCount()).toBe(0)
  })
})

describe('WebVTT helpers', () => {
  it('converts SRT and shifts cues', () => {
    const vtt = srtToVtt('1\r\n00:00:01,000 --> 00:00:02,500\r\nLine one\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\nLine two\r\n')
    expect(vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nLine one\n\n00:01:00.000 --> 00:01:01.000\nLine two\n')
    const shifted = shiftVtt(vtt, 30)
    expect(shifted).not.toContain('Line one')
    expect(shifted).toContain('00:00:30.000 --> 00:00:31.000')
  })
})
