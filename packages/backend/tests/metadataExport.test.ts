/**
 * Wave VIII-Q: the metadata-only export used for future real-library evaluation. A canary is planted in every place the
 * export must never read (credentials, identities, viewing history, file and artwork paths, federation secrets, remote
 * catalogues, private-recording libraries, episodes, character names), and the export must contain none of them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import Database from 'better-sqlite3'
import { rmSync, mkdtempSync, statSync, writeFileSync, symlinkSync, existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawnSync } from 'child_process'
import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { exportLibraryMetadata, listExportableLibraries, assertAllowlisted, looksPrivate, ITEM_KEYS, PERSON_KEYS, type MetadataExport } from '../src/services/intel/metadataExport'

let app: TestApp, db: TestDb, testDir: string, localNodeId: string
let dbPath: string
const visible: string[] = []
let chosen: string[] = []
let excluded: { recordings: string; music: string; remote: string; movies2: string } = {} as never

beforeAll(async () => {
  ;({ app, db, testDir, localNodeId } = await createTestApp('metadata-export'))
  dbPath = join(testDir, 'test.db')
  const now = new Date().toISOString()
  // Identities and sessions with canaries.
  await createUser(db, app, 'CANARY_USERNAME')
  db.run(sql`UPDATE users SET display_name = 'CANARY_DISPLAY_NAME' WHERE username = 'CANARY_USERNAME'`)

  const movies = await createLocalLibrary(db, localNodeId, 'Films', join(testDir, 'CANARY_LIBRARY_ROOT'))
  db.run(sql`UPDATE libraries SET name = 'CANARY_LIBRARY_NAME' WHERE id = ${movies}`)
  const tv = await createLocalLibrary(db, localNodeId, 'Series', join(testDir, 'tv'))
  db.run(sql`UPDATE libraries SET kind = 'tv' WHERE id = ${tv}`)
  const recordings = await createLocalLibrary(db, localNodeId, 'Home videos', join(testDir, 'rec'))
  db.run(sql`UPDATE libraries SET kind = 'other' WHERE id = ${recordings}`)
  const music = await createLocalLibrary(db, localNodeId, 'Music', join(testDir, 'music'))
  db.run(sql`UPDATE libraries SET kind = 'music' WHERE id = ${music}`)

  // A Trusted Home's catalogue, stored locally: never this Home's to export.
  const remote = randomUUID()
  db.run(sql`INSERT INTO nodes (id, name, kind, base_url, api_token_encrypted, federation_token_hash, created_at, updated_at) VALUES (${remote}, 'CANARY_REMOTE_NODE', 'remote', 'https://CANARY_REMOTE_URL.example', 'CANARY_API_TOKEN', 'CANARY_FED_HASH', ${now}, ${now})`)
  const remoteLib = randomUUID()
  db.run(sql`INSERT INTO libraries (id, node_id, name, kind, root_path, scan_status, created_at, updated_at) VALUES (${remoteLib}, ${remote}, 'Remote films', 'movies', '/srv/CANARY_REMOTE_PATH', 'idle', ${now}, ${now})`)

  // A second movies library the owner did NOT choose: a personal recording filed under "movies" must stay out.
  const movies2 = await createLocalLibrary(db, localNodeId, 'Camcorder', join(testDir, 'cam'))
  seedItems(db, [{ library: movies2, title: 'CANARY_RECORDING_IN_MOVIES_LIBRARY' }])
  chosen = [movies, tv]
  excluded = { recordings, music, remote: remoteLib, movies2 }
  const [a, b] = seedItems(db, [
    { library: movies, title: 'The Quiet Harbour', original: 'Le Port Tranquille', year: 2011, genres: ['Drama'], directors: ['Mara Linde'], cast: ['Ana Ruiz'], overview: 'A keeper learns to live with grief.' },
    { library: tv, kind: 'show', title: 'Night Vault', year: 2015, genres: ['Crime'], overview: 'A crew plans an impossible heist.' },
  ])
  visible.push(a, b)
  db.run(sql`UPDATE media_items SET poster_path = '/var/lib/helix/CANARY_POSTER.jpg', backdrop_path = '/x/CANARY_BACKDROP.jpg', external_tmdb_id = 'CANARY_TMDB', locked_fields = 'CANARY_LOCKED', runtime_seconds = 5400, content_rating = 'PG' WHERE id = ${a}`)
  db.run(sql`UPDATE media_people SET character = 'CANARY_CHARACTER' WHERE media_item_id = ${a}`)

  // Content that is not allowed even inside allowlisted fields.
  seedItems(db, [
    { library: movies, title: 'Leaky Overview', overview: 'Stored at /home/someone/CANARY_PATH_IN_TEXT/film.mkv and fine otherwise' },
    { library: movies, title: 'Leaky Link', overview: 'See https://CANARY_URL_IN_TEXT.example/x' },
    { library: movies, title: 'Leaky Mail', overview: 'Contact CANARY_MAIL@example.com' },
    { library: movies, title: 'Leaky Token', original: 'tok CANARYa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8' },
    { library: movies, title: 'C:\\Users\\CANARY_WINPATH\\film' },
  ])
  // Excluded libraries and kinds.
  seedItems(db, [
    { library: recordings, title: 'CANARY_PRIVATE_RECORDING', overview: 'family' },
    { library: music, title: 'CANARY_MUSIC' },
    { library: remoteLib, title: 'CANARY_REMOTE_ITEM', overview: 'from another Home' },
    { library: tv, title: 'CANARY_OTHER_KIND' },
  ])
  db.run(sql`UPDATE media_items SET kind = 'other' WHERE title IN ('CANARY_MUSIC', 'CANARY_OTHER_KIND')`)
  const [ep] = seedItems(db, [{ library: tv, title: 'CANARY_EPISODE', kind: 'movie' }])
  db.run(sql`UPDATE media_items SET kind = 'episode', parent_id = ${b} WHERE id = ${ep}`)

  // Viewing history, files and subtitles with canaries.
  const uid = db.get<{ id: string }>(sql`SELECT id FROM users WHERE username = 'CANARY_USERNAME'`)!.id
  db.run(sql`INSERT INTO watch_states (id, user_id, media_item_id, position_seconds, completed, updated_at, last_writer) VALUES (${randomUUID()}, ${uid}, ${a}, 120, 0, ${now}, 'CANARY_WRITER')`)
  db.run(sql`INSERT INTO watchlist (user_id, media_item_id, added_at) VALUES (${uid}, ${a}, ${now})`)
})

afterAll(async () => { await app.close(); rmSync(testDir, { recursive: true, force: true }) })

const run = (): MetadataExport => {
  const raw = new Database(dbPath, { readonly: true, fileMustExist: true })
  try { return exportLibraryMetadata(raw, { libraryIds: chosen, salt: 'fixed-salt-for-test' }) } finally { raw.close() }
}

describe('metadata-only export', () => {
  it('contains no prohibited value from anywhere in the database', () => {
    const out = run()
    const text = JSON.stringify(out)
    expect(text).not.toMatch(/CANARY/)
    expect(text).not.toContain(testDir)
    for (const id of visible) expect(text).not.toContain(id) // database ids are replaced by salted refs
  })

  it('exports exactly the allowlisted fields of local movies and shows', () => {
    const out = run()
    expect(out.counts.libraries).toBe(2) // local movies + tv; not other, music or the remote library
    const titles = out.items.map((i) => i.title).sort()
    expect(titles).toEqual(['Leaky Link', 'Leaky Mail', 'Leaky Overview', 'Leaky Token', 'Night Vault', 'The Quiet Harbour'])
    const q = out.items.find((i) => i.title === 'The Quiet Harbour')!
    expect(q).toMatchObject({ kind: 'movie', originalTitle: 'Le Port Tranquille', year: 2011, runtimeMinutes: 90, genres: ['Drama'] })
    expect(JSON.stringify(out)).not.toContain('PG') // content ratings are not on the allowlist
    expect(q.people).toEqual(expect.arrayContaining([{ name: 'Mara Linde', role: 'director' }, { name: 'Ana Ruiz', role: 'cast' }]))
    for (const it of out.items) {
      for (const k of Object.keys(it)) expect(ITEM_KEYS as readonly string[]).toContain(k)
      for (const p of it.people) expect(Object.keys(p).sort()).toEqual([...PERSON_KEYS].sort())
    }
  })

  it('withholds path, URL, address and token values inside allowed fields, and counts them', () => {
    const out = run()
    const byTitle = Object.fromEntries(out.items.map((i) => [i.title, i]))
    expect(byTitle['Leaky Overview'].overview).toBeUndefined()
    expect(byTitle['Leaky Link'].overview).toBeUndefined()
    expect(byTitle['Leaky Mail'].overview).toBeUndefined()
    expect(byTitle['Leaky Token'].originalTitle).toBeUndefined()
    expect(out.counts.droppedValues).toBeGreaterThanOrEqual(5) // four values plus one whole item whose title is a path
  })

  it('ordinary prose is not mistaken for private data', () => {
    for (const ok of ['A widow learns to live with grief.', 'Love and/or war in 1940s Paris', 'Rated 7/10 by critics', '24/7 surveillance', 'Café Müller', 'E.T. the Extra-Terrestrial', '2001: A Space Odyssey', '千と千尋の神隠し']) {
      expect(looksPrivate(ok), ok).toBe(false)
    }
    for (const bad of ['/home/jack/films/a.mkv', 'see C:\\Users\\x\\a.mkv', '\\\\nas\\share\\a', 'http://192.168.1.5:8096/x', 'jack@example.com', 'eyJhbGciOiJIUzI1NiJ9abcdef0123456789abcdef']) {
      expect(looksPrivate(bad), bad).toBe(true)
    }
  })

  it('refs are stable within one export and unlinkable across exports', () => {
    const raw = new Database(dbPath, { readonly: true })
    try {
      const a1 = exportLibraryMetadata(raw, { libraryIds: chosen, salt: 's1' }).items.map((i) => i.ref).sort()
      const a2 = exportLibraryMetadata(raw, { libraryIds: chosen, salt: 's1' }).items.map((i) => i.ref).sort()
      const b = exportLibraryMetadata(raw, { libraryIds: chosen }).items.map((i) => i.ref).sort()
      expect(a1).toEqual(a2)
      expect(b.filter((r) => a1.includes(r))).toEqual([])
    } finally { raw.close() }
  })

  it('every library is an explicit opt-in: none chosen is refused, and non-local or non-film libraries cannot be chosen', () => {
    const raw = new Database(dbPath, { readonly: true })
    try {
      expect(() => exportLibraryMetadata(raw, { libraryIds: [] })).toThrow(/explicitly/)
      for (const id of [excluded.recordings, excluded.music, excluded.remote, 'no-such-library']) {
        expect(() => exportLibraryMetadata(raw, { libraryIds: [...chosen, id] }), id).toThrow(/refusing/)
      }
      const listed = listExportableLibraries(raw).map((l) => l.id).sort()
      expect(listed).toEqual([...chosen, excluded.movies2].sort()) // local movies/tv only; the owner then picks
      expect(JSON.stringify(exportLibraryMetadata(raw, { libraryIds: [excluded.movies2] }))).toMatch(/CANARY_RECORDING/) // only when chosen
    } finally { raw.close() }
  })

  it('the structural check rejects anything outside the allowlist', () => {
    const out = run()
    expect(() => assertAllowlisted({ ...out, items: [{ ...out.items[0], path: '/x' } as never] })).toThrow(/unexpected item key/)
    expect(() => assertAllowlisted({ ...out, items: [{ ...out.items[0], contentRating: 'PG' } as never] })).toThrow(/unexpected item key/)
    expect(() => assertAllowlisted({ ...out, items: [{ ...out.items[0], people: [{ name: 'A', role: 'cast', character: 'B' }] } as never] })).toThrow(/unexpected person key/)
    expect(() => assertAllowlisted({ ...out, items: [{ ...out.items[0], overview: 'at /srv/media/a/b.mkv' }] })).toThrow(/looks like/)
    expect(() => assertAllowlisted({ ...out, users: [] } as never)).toThrow(/top-level/)
  })

  it('opens the database read-only: the export cannot change it', () => {
    const before = statSync(dbPath).mtimeMs
    const raw = new Database(dbPath, { readonly: true })
    expect(() => raw.prepare('DELETE FROM media_items').run()).toThrow()
    raw.close()
    run()
    expect(statSync(dbPath).mtimeMs).toBe(before)
  })
})

describe('source-Home CLI', () => {
  const cli = (...args: string[]) => spawnSync('npx', ['tsx', 'scripts/export-library-metadata.ts', ...args], { cwd: join(__dirname, '..'), encoding: 'utf8', timeout: 120_000 })

  it('refuses without explicit owner confirmation and writes nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mexp-'))
    try {
      const r = cli('--db', dbPath, '--library', chosen[0], '--out', join(dir, 'x.json'))
      expect(r.status).toBe(2)
      expect(cli('--db', dbPath, '--out', join(dir, 'x.json'), '--confirm-owner-authorized').status).toBe(2) // no library chosen
      expect(existsSync(join(dir, 'x.json'))).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('writes an owner-only file, prints counts only, and never overwrites or follows a symlink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mexp-'))
    try {
      const out = join(dir, 'private', 'library.json')
      const lib = ['--library', chosen[0], '--library', chosen[1]]
      const r = cli('--db', dbPath, ...lib, '--out', out, '--confirm-owner-authorized')
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toMatch(/^Exported 6 items from 2 libraries/)
      expect(r.stdout).not.toMatch(/Harbour|\//)
      expect(statSync(out).mode & 0o777).toBe(0o600)
      expect(statSync(join(dir, 'private')).mode & 0o777).toBe(0o700)
      expect(readFileSync(out, 'utf8')).not.toMatch(/CANARY/)
      expect(cli('--db', dbPath, ...lib, '--out', out, '--confirm-owner-authorized').status).not.toBe(0) // no overwrite
      const target = join(dir, 'elsewhere.json')
      writeFileSync(target, 'keep')
      const link = join(dir, 'private', 'link.json')
      symlinkSync(target, link)
      expect(cli('--db', dbPath, ...lib, '--out', link, '--confirm-owner-authorized').status).not.toBe(0)
      expect(readFileSync(target, 'utf8')).toBe('keep')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
