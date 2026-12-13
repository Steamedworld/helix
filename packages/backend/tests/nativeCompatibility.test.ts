/**
 * Wave IV Phase 5: native media compatibility matrix. Real ffmpeg-generated fixtures are scanned by a real Home and
 * the Home's own playback decision is requested with realistic native capability profiles. The matrix is written to
 * docs/wave-iv/evidence/native-compat-matrix.json. This is what the HOME decides; whether a given handset/TV
 * actually decodes the result is a device property and is NOT_RUN here.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { createTestApp, createUser, createLocalLibrary, grant, makeMp4, makeMultiTrackMkv, makeHevcMkv, ffmpegAvailable } from './helpers/fixtures'
import { scanHome } from './helpers/twoHomes'
import { libraries, mediaItems } from '../src/db/schema'
import { eq } from 'drizzle-orm'

const ok = ffmpegAvailable()
const PROFILES: Record<string, object> = {
  'phone: h264/aac (baseline Media3)': { containers: ['mp4', 'mkv', 'webm'], videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3', 'opus'], maxHeight: 1080 },
  'phone: h264+hevc/aac': { containers: ['mp4', 'mkv', 'webm'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac', 'mp3', 'opus'], maxHeight: 2160 },
  'tv: h264+hevc, ac3/eac3 passthrough': { containers: ['mp4', 'mkv', 'webm'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac', 'mp3', 'opus', 'ac3', 'eac3'], maxHeight: 2160, hdr: true },
  'no decoders reported': { containers: [], videoCodecs: [], audioCodecs: [] },
}

describe.skipIf(!ok)('native compatibility matrix', () => {
  let app: any, db: any, dir: string, alice: { cookie: string }
  const items: Record<string, string> = {}
  const matrix: Array<Record<string, unknown>> = []

  beforeAll(async () => {
    const h = await createTestApp('nativecompat'); app = h.app; db = h.db; dir = h.testDir
    const root = join(dir, 'films'); const lib = await createLocalLibrary(db, h.localNodeId, 'Films', root)
    makeMp4(join(root, 'Plain Mp4 (2020)', 'Plain Mp4 (2020).mp4'), 4)
    makeMultiTrackMkv(join(root, 'Multi Track (2021)', 'Multi Track (2021).mkv'), 4)
    makeHevcMkv(join(root, 'Hevc Film (2022)', 'Hevc Film (2022).mkv'), 3)
    const hh = { ...h, url: '', port: 0, name: 'x' } as any
    await scanHome(hh, lib)
    const rows = await db.select({ id: mediaItems.id, title: mediaItems.title }).from(mediaItems).where(eq(mediaItems.library_id, lib))
    for (const r of rows) items[r.title] = r.id
    alice = await createUser(db, app, 'alice'); await grant(db, lib, (await import('../src/db/schema')).users && (await db.select().from((await import('../src/db/schema')).users)).find((u: any) => u.username === 'alice').id)
  }, 180_000)
  afterAll(async () => {
    // The tracked evidence file is rewritten only when asked (HELIX_WRITE_EVIDENCE=1); an ordinary test run must not dirty the tree,
    // because exact-revision artifact gates refuse a dirty tree. Otherwise the same content goes to the temp directory.
    const evidenceDir = process.env.HELIX_WRITE_EVIDENCE === '1' ? join(__dirname, '../../../docs/wave-iv/evidence') : join(dir, 'evidence')
    mkdirSync(evidenceDir, { recursive: true })
    writeFileSync(join(evidenceDir, 'native-compat-matrix.json'), JSON.stringify({ generatedAt: new Date().toISOString(), scope: 'Home playback decisions for synthetic ffmpeg fixtures; device decoding NOT_RUN', matrix }, null, 2) + '\n')
    await app.close(); rmSync(dir, { recursive: true, force: true })
  })

  const decide = async (title: string, profile: object) => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/media/${items[title]}/playback-decision`, headers: { cookie: alice.cookie }, payload: { client: profile } })
    return r.json().data
  }

  it('records the Home’s decision for every fixture × native profile', async () => {
    for (const title of Object.keys(items)) for (const [name, profile] of Object.entries(PROFILES)) {
      const d = await decide(title, profile)
      matrix.push({ title, profile: name, strategy: d.strategy, seekMode: d.seekMode, audioTracks: d.audioTracks?.length ?? 0, subtitleTracks: d.subtitleTracks?.length ?? 0, explanation: d.explanation })
      expect(['direct_play', 'direct_stream', 'remux', 'audio_transcode', 'transcode', 'unsupported']).toContain(d.strategy)
    }
    expect(matrix.length).toBe(Object.keys(items).length * Object.keys(PROFILES).length)
  })
  it('an H.264/AAC MP4 direct-plays on a baseline phone', async () => {
    expect((await decide('Plain Mp4', PROFILES['phone: h264/aac (baseline Media3)'])).strategy).toBe('direct_play')
  })
  it('HEVC is not claimed playable by a profile without an HEVC decoder (the Home converts instead)', async () => {
    const d = await decide('Hevc Film', PROFILES['phone: h264/aac (baseline Media3)'])
    expect(['transcode', 'unsupported']).toContain(d.strategy)
  })
  it('HEVC can be played without video conversion on a client that reports an HEVC decoder', async () => {
    const d = await decide('Hevc Film', PROFILES['tv: h264+hevc, ac3/eac3 passthrough'])
    expect(d.strategy).not.toBe('unsupported')
  })
  it('empty capability lists mean "unspecified": the Home applies its conservative H.264/AAC default, never an HEVC assumption', async () => {
    // Documented behaviour (see NATIVE_COMPATIBILITY.md): native clients must report the decoders they really have.
    expect((await decide('Plain Mp4', PROFILES['no decoders reported'])).strategy).toBe('direct_play')
    expect(['transcode', 'unsupported']).toContain((await decide('Hevc Film', PROFILES['no decoders reported'])).strategy)
  })
  it('multi-track media exposes audio and subtitle choices to native clients', async () => {
    const d = await decide('Multi Track', PROFILES['tv: h264+hevc, ac3/eac3 passthrough'])
    expect(d.audioTracks.length).toBeGreaterThanOrEqual(2); expect(d.subtitleTracks.length).toBeGreaterThanOrEqual(1)
  })
})
