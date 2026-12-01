/**
 * Wave III Phase 4: media compatibility matrix, HDR, bitmap-subtitle burn-in, transcode load limits.
 * The ffmpeg tests run REAL ffmpeg on synthetic clips generated here (software encoder only).
 * They do not exercise any GPU; hardware acceleration remains NOT_RUN.
 */
import { describe, it, expect, afterAll, beforeEach } from 'vitest'
import { spawnSync, spawn } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'

/** Minimal valid PGS (.sup): one 100x40 white block at (20,20) shown from 0s to 3s. */
function makePgs(width: number, height: number): Buffer {
  const seg = (pts: number, type: number, body: Buffer) => {
    const h = Buffer.alloc(13); h.write('PG', 0); h.writeUInt32BE(pts, 2); h.writeUInt32BE(0, 6); h[10] = type; h.writeUInt16BE(body.length, 11)
    return Buffer.concat([h, body])
  }
  const u16 = (...v: number[]) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b }
  const pcs = (n: number, state: number, objects: number) => Buffer.concat([u16(width, height), Buffer.from([0x10]), u16(n), Buffer.from([state, 0, 0, objects]), ...(objects ? [u16(0), Buffer.from([0, 0]), u16(20, 20)] : [])])
  const bw = 100, bh = 40
  const rle = Buffer.concat(Array.from({ length: bh }, () => Buffer.concat([Buffer.alloc(bw, 1), Buffer.from([0, 0])])))
  const ods = Buffer.concat([u16(0), Buffer.from([0, 0xc0, 0, (rle.length + 4) >> 8, (rle.length + 4) & 0xff]), u16(bw, bh), rle])
  const wds = Buffer.concat([Buffer.from([1, 0]), u16(20, 20, bw, bh)])
  const pds = Buffer.from([0, 0, 1, 235, 128, 128, 255])
  return Buffer.concat([seg(0, 0x16, pcs(0, 0x80, 1)), seg(0, 0x17, wds), seg(0, 0x14, pds), seg(0, 0x15, ods), seg(0, 0x80, Buffer.alloc(0)), seg(3 * 90000, 0x16, pcs(1, 0, 0)), seg(3 * 90000, 0x80, Buffer.alloc(0))])
}
import { decidePlayback, DEFAULT_CLIENT_PROFILE, type DecisionMedia, type DecisionStream } from '../src/services/playback/decision'
import { buildCompatibilityMatrix, renderMatrixMarkdown, MATRIX_CLIENTS } from '../src/services/playback/matrix'
import { buildConversionArgs, startConversion, stopAllConversions, conversionDiagnostics, resetConversionDiagnostics, ConversionBusyError } from '../src/services/playback/transcodeSessions'
import { probeFile, hdrFormatOf, bitDepthOf } from '../src/services/playback/probe'
import { TONEMAP_FILTERS, getServerPlaybackCapabilities } from '../src/services/playback/serverCapabilities'
import { FFMPEG_BIN } from '../src/services/playback/tools'
import { ffmpegAvailable } from './helpers/fixtures'

const HAS_FFMPEG = ffmpegAvailable()
const FULL = { canRemux: true, canTranscode: true, canTonemap: true }

const st = (p: Partial<DecisionStream> & Pick<DecisionStream, 'kind' | 'typeIndex'>): DecisionStream => ({
  id: crypto.randomUUID(), codec: null, language: null, title: null, channels: null, width: null, height: null,
  isDefault: false, isForced: false, isHearingImpaired: false, source: 'embedded', ...p,
})
const media = (extra: DecisionStream[] = [], hdr: DecisionStream['hdrFormat'] = null, video = 'hevc'): DecisionMedia => ({
  container: 'mkv', videoCodec: video, audioCodec: 'aac', width: 3840, height: 2160, durationSeconds: 600, probed: true,
  streams: [st({ kind: 'video', typeIndex: 0, codec: video, width: 3840, height: 2160, hdrFormat: hdr }), st({ kind: 'audio', typeIndex: 0, codec: 'aac', language: 'eng', isDefault: true }), ...extra],
})

describe('format compatibility matrix (computed from the decision engine)', () => {
  const rows = buildCompatibilityMatrix()
  it('covers every combination and never throws', () => {
    expect(rows.length).toBeGreaterThan(1000)
    expect(new Set(rows.map((r) => r.strategy))).toEqual(new Set(['direct_play', 'remux', 'audio_transcode', 'transcode', 'unsupported']))
  })
  it('direct play only when container, video and audio are all natively supported and no HDR conversion is due', () => {
    for (const r of rows.filter((x) => x.strategy === 'direct_play')) {
      const c = MATRIX_CLIENTS[r.client]
      expect(c.containers).toContain(r.container)
      expect(c.videoCodecs).toContain(r.video)
      expect(c.audioCodecs).toContain(r.audio)
      if (r.hdr && r.server === 'Full server') expect(c.hdr).toBe(true)
    }
  })
  it('with a full server nothing playable is refused', () => {
    expect(rows.filter((r) => r.server === 'Full server' && r.strategy === 'unsupported')).toEqual([])
  })
  it('without ffmpeg only genuinely compatible files play', () => {
    for (const r of rows.filter((x) => x.server === 'No ffmpeg')) expect(['direct_play', 'unsupported']).toContain(r.strategy)
  })
  it('HDR to an SDR client on a full server is always tone-mapped (a transcode); HDR clients are not converted', () => {
    for (const r of rows.filter((x) => x.hdr && x.server === 'Full server')) {
      if (MATRIX_CLIENTS[r.client].hdr) expect(r.tonemap).toBe(false)
      else { expect(r.tonemap).toBe(true); expect(r.strategy).toBe('transcode') }
    }
  })
  it('renders a summary table', () => { expect(renderMatrixMarkdown(rows)).toContain('| Typical browser | Full server |') })
})

describe('HDR decisions', () => {
  it('tone-maps HDR10/HLG/Dolby Vision for an SDR client and says so in plain words', () => {
    for (const f of ['hdr10', 'hlg', 'dolby_vision'] as const) {
      const d = decidePlayback(media([], f), { ...DEFAULT_CLIENT_PROFILE, videoCodecs: ['h264', 'hevc'], containers: ['mkv', 'mp4'] }, FULL)
      expect(d.strategy).toBe('transcode'); expect(d.tonemap).toBe(true); expect(d.hdr).toBe(f)
      expect(d.reasons).toContain('hdr_tonemap'); expect(d.explanation).toMatch(/HDR/)
    }
  })
  it('leaves HDR alone for an HDR-capable client', () => {
    const d = decidePlayback(media([], 'hdr10'), { containers: ['mkv'], videoCodecs: ['hevc'], audioCodecs: ['aac'], hdr: true }, FULL)
    expect(d.strategy).toBe('direct_play'); expect(d.tonemap).toBe(false)
  })
  it('flags (but still plays) when the server lacks tone-mapping filters, and plays unconverted when it cannot transcode at all', () => {
    const noMap = decidePlayback(media([], 'hdr10'), { containers: ['mkv'], videoCodecs: ['hevc'], audioCodecs: ['aac'] }, { canRemux: true, canTranscode: true, canTonemap: false })
    expect(noMap.reasons).toContain('hdr_tonemap_unavailable'); expect(noMap.strategy).toBe('transcode')
    const none = decidePlayback(media([], 'hdr10'), { containers: ['mkv'], videoCodecs: ['hevc'], audioCodecs: ['aac'] }, { canRemux: true, canTranscode: false })
    expect(none.reasons).toContain('hdr_not_converted'); expect(none.strategy).not.toBe('unsupported'); expect(none.tonemap).toBe(false)
  })
  it('classifies ffprobe fields (Dolby Vision wins over its HDR10 base layer)', () => {
    expect(hdrFormatOf({ color_transfer: 'smpte2084' })).toBe('hdr10')
    expect(hdrFormatOf({ color_transfer: 'arib-std-b67' })).toBe('hlg')
    expect(hdrFormatOf({ color_transfer: 'smpte2084', side_data_list: [{ side_data_type: 'DOVI configuration record' }, { side_data_type: 'Dolby Vision RPU' }] })).toBe('dolby_vision')
    expect(hdrFormatOf({ color_transfer: 'bt709' })).toBeNull()
    expect(bitDepthOf({ pix_fmt: 'yuv420p10le' })).toBe(10)
    expect(bitDepthOf({ pix_fmt: 'yuv420p' })).toBe(8)
    expect(bitDepthOf({ bits_per_raw_sample: '12' })).toBe(12)
  })
})

describe('bitmap subtitles (PGS / VobSub / DVB)', () => {
  const pgs = st({ kind: 'subtitle', typeIndex: 0, codec: 'hdmv_pgs_subtitle', language: 'eng' })
  const client = { containers: ['mkv'], videoCodecs: ['hevc'], audioCodecs: ['aac'], hdr: true }
  it('are burned into the video when chosen and the server can convert; otherwise a notice, never a failure', () => {
    const d = decidePlayback(media([pgs]), client, FULL, { subtitleTrack: pgs.id })
    expect(d.strategy).toBe('transcode'); expect(d.burnSubtitle).toMatchObject({ id: pgs.id, typeIndex: 0 }); expect(d.reasons).toContain('subtitle_burn_in')
    expect(d.subtitle).toBeNull(); expect(d.subtitleNotice).toBeNull()
    expect(d.subtitleTracks[0]).toMatchObject({ deliverable: false, burnIn: true })
    const off = decidePlayback(media([pgs]), client, { canRemux: true, canTranscode: false }, { subtitleTrack: pgs.id })
    expect(off.strategy).toBe('direct_play'); expect(off.subtitleNotice).toBe('subtitle_format_unsupported'); expect(off.burnSubtitle).toBeNull()
  })
  it('are not burned when subtitles are off (original quality stays untouched)', () => {
    const d = decidePlayback(media([pgs]), client, FULL, { subtitleTrack: 'off' })
    expect(d.strategy).toBe('direct_play'); expect(d.burnSubtitle).toBeNull()
  })
  it('text subtitles still travel as separate WebVTT, never burned', () => {
    const srt = st({ kind: 'subtitle', typeIndex: 0, codec: 'subrip', language: 'eng' })
    const d = decidePlayback(media([srt]), client, FULL, { subtitleTrack: srt.id })
    expect(d.strategy).toBe('direct_play'); expect(d.subtitle?.id).toBe(srt.id); expect(d.burnSubtitle).toBeNull()
  })
})

describe('conversion arguments', () => {
  const base = { inputPath: '/m/a.mkv', mode: 'transcode' as const, audioTrack: null, targetHeight: null, startSeconds: 0, videoEncoder: 'libx264' }
  it('tone-mapping adds the filter chain only for transcodes', () => {
    expect(buildConversionArgs({ ...base, tonemap: true }).join(' ')).toContain('tonemap=tonemap=hable')
    expect(buildConversionArgs({ ...base, mode: 'remux', tonemap: true }).join(' ')).not.toContain('tonemap')
  })
  it('burn-in builds an overlay graph that tone-maps first, then scales; hostile track numbers are ignored', () => {
    const a = buildConversionArgs({ ...base, tonemap: true, burnSubtitle: 2, targetHeight: 720 })
    const g = a[a.indexOf('-filter_complex') + 1]
    expect(g.indexOf('tonemap')).toBeLessThan(g.indexOf('overlay')); expect(g.indexOf('overlay')).toBeLessThan(g.indexOf('scale=-2:720'))
    expect(g).toContain('[0:s:2]'); expect(a).toContain('[v]')
    const bad = buildConversionArgs({ ...base, burnSubtitle: 999 })
    expect(bad).not.toContain('-filter_complex')
    expect(TONEMAP_FILTERS.every((f) => !/[;\[\]]/.test(f))).toBe(true)
  })
  it('hardware encoders receive tone-mapped software frames before upload', () => {
    const v = buildConversionArgs({ ...base, videoEncoder: 'h264_vaapi', tonemap: true, targetHeight: 720 })
    const vf = v[v.indexOf('-vf') + 1]
    expect(vf.indexOf('tonemap')).toBeLessThan(vf.indexOf('hwupload'))
  })
})

describe('transcode resource management', () => {
  beforeEach(() => { stopAllConversions(); resetConversionDiagnostics() })
  afterAll(() => stopAllConversions())
  it('caps heavy sessions per viewer, replaces a viewer\'s own session, and reports load without identities', () => {
    if (!HAS_FFMPEG) return
    const dir = mkdtempSync(join(tmpdir(), 'helix-load-'))
    try {
      const f = join(dir, 'a.mp4')
      expect(spawnSync(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10', '-t', '30', '-pix_fmt', 'yuv420p', '-y', f]).status).toBe(0)
      const req = { inputPath: f, mode: 'transcode' as const, audioTrack: null, targetHeight: 144, startSeconds: 0, videoEncoder: 'libx264' }
      startConversion('u1:fileA', req)
      expect(() => startConversion('u1:fileB', req)).toThrow(ConversionBusyError) // second heavy session for the same viewer
      startConversion('u1:fileA', req) // same file: replaced, not stacked
      expect(conversionDiagnostics().active).toBe(1)
      startConversion('u2:fileA', req)
      let scope = ''
      try { startConversion('u3:fileA', req) } catch (e) { scope = (e as ConversionBusyError).scope }
      expect(scope).toBe('server')
      const d = conversionDiagnostics()
      expect(d).toMatchObject({ active: 2, rejectedPerUser: 1, rejectedBusy: 1 })
      expect(JSON.stringify(d)).not.toMatch(/u1|u2|fileA|\/tmp/)
    } finally { stopAllConversions(); rmSync(dir, { recursive: true, force: true }) }
  }, 30000)
})

describe.skipIf(!HAS_FFMPEG)('real ffmpeg: HDR probe, tone-mapping and burn-in (software encoder)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'helix-p4-'))
  const hdrFile = join(dir, 'hdr.mkv')
  const burnFile = join(dir, 'sub.mkv')
  const run = (args: string[]) => spawnSync(FFMPEG_BIN, ['-v', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8' })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const convert = (a: string[]) => new Promise<{ code: number | null; bytes: Buffer }>((resolve) => {
    const p = spawn(FFMPEG_BIN, a, { stdio: ['ignore', 'pipe', 'ignore'] }); const chunks: Buffer[] = []
    p.stdout.on('data', (c: Buffer) => chunks.push(c)); p.on('close', (code) => resolve({ code, bytes: Buffer.concat(chunks) }))
  })
  const probeOut = (file: string) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }).stdout).streams[0]
  const probeBytes = (b: Buffer) => { const f = join(dir, `out-${createHash('md5').update(b).digest('hex')}.mp4`); writeFileSync(f, b); return probeOut(f) }

  it('generates and probes a 10-bit PQ clip as hdr10', async () => {
    const r = run(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10', '-t', '2', '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le',
      // setparams tags the frames themselves; ffmpeg 8 ignores the output -color_trc / -color_primaries flags.
      '-vf', 'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc', hdrFile])
    expect(r.status, r.stderr).toBe(0)
    const p = await probeFile(hdrFile)
    expect(p.status).toBe('ok')
    expect(p.streams[0]).toMatchObject({ kind: 'video', hdrFormat: 'hdr10', bitDepth: 10 })
  }, 60000)

  it('tone-mapped output is 8-bit BT.709 SDR and plays (non-empty fragmented MP4)', async () => {
    const caps = await getServerPlaybackCapabilities()
    expect(caps.canTonemap).toBe(true)
    const out = await convert(buildConversionArgs({ inputPath: hdrFile, mode: 'transcode', audioTrack: null, targetHeight: 144, startSeconds: 0, videoEncoder: 'libx264', tonemap: true }))
    expect(out.code).toBe(0); expect(out.bytes.length).toBeGreaterThan(1000)
    const s = probeBytes(out.bytes)
    expect(s.pix_fmt).toBe('yuv420p'); expect(s.color_transfer ?? 'bt709').not.toBe('smpte2084'); expect(s.height).toBe(144)
  }, 60000)

  it('burns a bitmap (PGS) subtitle into the picture: output differs from the same conversion without it', async () => {
    const sup = join(dir, 's.sup'); writeFileSync(sup, makePgs(720, 480))
    const r = run(['-f', 'lavfi', '-i', 'testsrc2=size=720x480:rate=10', '-i', sup, '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:s', 'copy', '-map', '0:v', '-map', '1:s', burnFile])
    expect(r.status, r.stderr).toBe(0)
    const p = await probeFile(burnFile)
    expect(p.streams.find((s) => s.kind === 'subtitle')?.codec).toBe('hdmv_pgs_subtitle')
    const req = { inputPath: burnFile, mode: 'transcode' as const, audioTrack: null, targetHeight: null, startSeconds: 0, videoEncoder: 'libx264' }
    const plain = await convert(buildConversionArgs(req))
    const burned = await convert(buildConversionArgs({ ...req, burnSubtitle: 0 }))
    expect(plain.code).toBe(0); expect(burned.code).toBe(0)
    expect(burned.bytes.length).toBeGreaterThan(1000)
    expect(createHash('md5').update(burned.bytes).digest('hex')).not.toBe(createHash('md5').update(plain.bytes).digest('hex'))
  }, 60000)
})
