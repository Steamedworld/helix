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
import { exportLibraryMetadata as exportReviewed, listExportableLibraries, assertAllowlisted, looksPrivate, previewExport, parseSelection, ITEM_KEYS, PERSON_KEYS, type MetadataExport, type Selection } from '../src/services/intel/metadataExport'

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

/** Preview, then export exactly that reviewed set. `forceFlagged` includes every flagged item (as an owner who reviewed and approved them would), so the value screens stay under test. */
function exportLibraryMetadata(raw: Database.Database, o: { libraryIds: string[]; salt?: string; selection?: Selection; forceFlagged?: boolean }): MetadataExport {
  let selection = o.selection
  if (o.forceFlagged && o.libraryIds.length) {
    const flagged = previewExport(raw, { libraryIds: o.libraryIds, selection }).sheet.split('\n').filter((l) => l.startsWith('EXCLUDE(flagged)')).map((l) => l.split('\t')[1])
    selection = { exclude: selection?.exclude ?? new Set(), include: new Set([...(selection?.include ?? []), ...flagged]) }
  }
  const approvedDigest = o.libraryIds.length ? previewExport(raw, { libraryIds: o.libraryIds, selection }).digest : ''
  return exportReviewed(raw, { libraryIds: o.libraryIds, salt: o.salt, selection, approvedDigest })
}
const run = (): MetadataExport => {
  const raw = new Database(dbPath, { readonly: true, fileMustExist: true })
  try { return exportLibraryMetadata(raw, { libraryIds: chosen, salt: 'fixed-salt-for-test', forceFlagged: true }) } finally { raw.close() }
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
      const a1 = exportLibraryMetadata(raw, { libraryIds: chosen, salt: 's1', forceFlagged: true }).items.map((i) => i.ref).sort()
      const a2 = exportLibraryMetadata(raw, { libraryIds: chosen, salt: 's1', forceFlagged: true }).items.map((i) => i.ref).sort()
      const b = exportLibraryMetadata(raw, { libraryIds: chosen, forceFlagged: true }).items.map((i) => i.ref).sort()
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
      expect(JSON.stringify(exportLibraryMetadata(raw, { libraryIds: [excluded.movies2], forceFlagged: true }))).toMatch(/CANARY_RECORDING/) // only when chosen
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

describe('reviewed export: a library opt-in does not make every item safe', () => {
  const rawDb = () => new Database(dbPath, { readonly: true, fileMustExist: true })
  const sheetRows = (sheet: string) => sheet.trim().split('\n').slice(1).map((l) => l.split('\t'))

  it('flagged items (unmatched metadata, filename-like or personal-sounding titles, withheld values) are excluded by default; clean catalogue items are included', () => {
    const now = new Date().toISOString()
    const lib = chosen[0]
    seedItems(db, [
      { library: lib, title: 'CANARY_DAD_BIRTHDAY_2019 camcorder', overview: 'Dad opens presents at the birthday party.' },
      { library: lib, title: 'IMG_20190412_1234', overview: 'A holiday clip.' },
      { library: lib, title: 'Unmatched Local File', year: 2020, overview: 'Filed by name only.' },
    ])
    db.run(sql`UPDATE media_items SET metadata_status = 'local' WHERE title = 'Unmatched Local File'`)
    void now
    const raw = rawDb()
    try {
      const rows = sheetRows(previewExport(raw, { libraryIds: chosen }).sheet)
      const by = (t: string) => rows.find((r) => r[6] === t)!
      expect(by('The Quiet Harbour')[0]).toBe('include')
      expect(by('Night Vault')[0]).toBe('include')
      for (const t of ['CANARY_DAD_BIRTHDAY_2019 camcorder', 'IMG_20190412_1234', 'Unmatched Local File', 'Leaky Overview']) expect(by(t)[0], t).toBe('EXCLUDE(flagged)')
      expect(by('CANARY_DAD_BIRTHDAY_2019 camcorder')[5]).toContain('attention_word')
      expect(by('IMG_20190412_1234')[5]).toContain('filename_like_title')
      expect(by('Unmatched Local File')[5]).toContain('metadata_local')
      expect(by('Leaky Overview')[5]).toContain('value_withheld')
      // the default export carries none of them
      const p = previewExport(raw, { libraryIds: chosen })
      const out = exportReviewed(raw, { libraryIds: chosen, approvedDigest: p.digest })
      expect(JSON.stringify(out)).not.toMatch(/CANARY|IMG_2019|Unmatched Local|Leaky/)
      expect(out.items.map((i) => i.title).sort()).toEqual(['Night Vault', 'The Quiet Harbour'])
    } finally { raw.close() }
  })

  it('the owner can exclude any individual item by id, and force-include a flagged one; the selection file is parsed strictly', () => {
    const raw = rawDb()
    try {
      const rows = sheetRows(previewExport(raw, { libraryIds: chosen }).sheet)
      const id = (t: string) => rows.find((r) => r[6] === t)![1]
      const exclude = parseSelection(`# owner review\n-${id('Night Vault')}  # not this one\n`)
      const p1 = previewExport(raw, { libraryIds: chosen, selection: exclude })
      expect(sheetRows(p1.sheet).find((r) => r[6] === 'Night Vault')![0]).toBe('EXCLUDE(owner)')
      const out1 = exportReviewed(raw, { libraryIds: chosen, selection: exclude, approvedDigest: p1.digest })
      expect(out1.items.map((i) => i.title)).toEqual(['The Quiet Harbour'])
      expect(JSON.stringify(out1)).not.toContain('Night Vault')
      const forced = parseSelection(`+${id('Unmatched Local File')}\n`)
      const p2 = previewExport(raw, { libraryIds: chosen, selection: forced })
      expect(sheetRows(p2.sheet).find((r) => r[6] === 'Unmatched Local File')![0]).toBe('INCLUDE(forced)')
      expect(exportReviewed(raw, { libraryIds: chosen, selection: forced, approvedDigest: p2.digest }).items.map((i) => i.title)).toContain('Unmatched Local File')
      expect(() => parseSelection(`+x\n-x\n`)).toThrow(/both/)
      expect(() => previewExport(raw, { libraryIds: chosen, selection: parseSelection('no-such-item-id') })).toThrow(/not in the chosen libraries/)
    } finally { raw.close() }
  })

  it('export is refused without approval, with a wrong or stale digest, and after the catalogue or the selection changed', () => {
    const raw = rawDb()
    try {
      const p = previewExport(raw, { libraryIds: chosen })
      expect(() => exportReviewed(raw, { libraryIds: chosen, approvedDigest: '' })).toThrow(/no longer matches|no approval/)
      expect(() => exportReviewed(raw, { libraryIds: chosen, approvedDigest: 'f'.repeat(64) })).toThrow(/no longer matches/)
      const id = sheetRows(p.sheet).find((r) => r[6] === 'Night Vault')![1]
      expect(() => exportReviewed(raw, { libraryIds: chosen, selection: parseSelection(`-${id}`), approvedDigest: p.digest })).toThrow(/no longer matches/) // selection changed
      expect(exportReviewed(raw, { libraryIds: chosen, approvedDigest: p.digest }).items.length).toBe(p.counts.included)
    } finally { raw.close() }
    // the catalogue changes after the preview: the approval no longer covers it
    const raw2 = rawDb()
    const p = previewExport(raw2, { libraryIds: chosen })
    raw2.close()
    db.run(sql`UPDATE media_items SET overview = 'Edited after the preview was reviewed.' WHERE title = 'Night Vault'`)
    const raw3 = rawDb()
    try { expect(() => exportReviewed(raw3, { libraryIds: chosen, approvedDigest: p.digest })).toThrow(/no longer matches/) } finally { raw3.close() }
  })

  it('the preview sheet is for the owner only: it shows titles but never a path, a URL, an address or a library root', () => {
    const raw = rawDb()
    try {
      const sheet = previewExport(raw, { libraryIds: chosen }).sheet
      expect(sheet).not.toMatch(/CANARY_(LIBRARY_ROOT|POSTER|BACKDROP|TMDB|LOCKED|CHARACTER|USERNAME|DISPLAY_NAME|PATH_IN_TEXT|URL_IN_TEXT|MAIL)/)
      expect(sheet).not.toContain(testDir)
      expect(sheet.split('\n')[0]).toBe('decision\titem_id\tlibrary\tkind\tmetadata\tflags\ttitle\tyear\tgenres\toverview')
    } finally { raw.close() }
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

  it('preview prints counts and a digest only; the sheet is owner-only; export needs that digest; files are never overwritten or followed through a symlink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mexp-'))
    try {
      const priv = join(dir, 'private')
      const lib = ['--library', chosen[0], '--library', chosen[1]]
      const noApproval = cli('--db', dbPath, ...lib, '--out', join(priv, 'library.json'), '--confirm-owner-authorized')
      expect(noApproval.status).toBe(2) // export without a reviewed digest
      expect(noApproval.stderr).toMatch(/approve-preview/)
      expect(existsSync(join(priv, 'library.json'))).toBe(false)

      const pv = cli('--db', dbPath, ...lib, '--preview', '--out-dir', priv, '--confirm-owner-authorized')
      expect(pv.status, pv.stderr).toBe(0)
      expect(pv.stdout).not.toMatch(/Harbour|Night Vault|CANARY|\t/)
      expect(statSync(priv).mode & 0o777).toBe(0o700)
      expect(statSync(join(priv, 'preview.tsv')).mode & 0o777).toBe(0o600)
      expect(statSync(join(priv, 'selection.txt')).mode & 0o777).toBe(0o600)
      expect(readFileSync(join(priv, 'preview.tsv'), 'utf8')).toMatch(/The Quiet Harbour/)
      const digest = /--approve-preview ([0-9a-f]{64})/.exec(pv.stdout)![1]

      const out = join(priv, 'library.json')
      const bad = cli('--db', dbPath, ...lib, '--selection', join(priv, 'selection.txt'), '--approve-preview', '0'.repeat(64), '--out', out, '--confirm-owner-authorized')
      expect(bad.status).toBe(2)
      expect(existsSync(out)).toBe(false)
      const r = cli('--db', dbPath, ...lib, '--selection', join(priv, 'selection.txt'), '--approve-preview', digest, '--out', out, '--confirm-owner-authorized')
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toMatch(/^Exported \d+ items from 2 libraries/)
      expect(r.stdout).not.toMatch(/Harbour|\//)
      expect(statSync(out).mode & 0o777).toBe(0o600)
      expect(readFileSync(out, 'utf8')).not.toMatch(/CANARY/)
      expect(cli('--db', dbPath, ...lib, '--selection', join(priv, 'selection.txt'), '--approve-preview', digest, '--out', out, '--confirm-owner-authorized').status).not.toBe(0) // no overwrite

      const target = join(dir, 'elsewhere.json')
      writeFileSync(target, 'keep')
      const link = join(priv, 'link.json')
      symlinkSync(target, link)
      expect(cli('--db', dbPath, ...lib, '--selection', join(priv, 'selection.txt'), '--approve-preview', digest, '--out', link, '--confirm-owner-authorized').status).not.toBe(0)
      expect(readFileSync(target, 'utf8')).toBe('keep')
      // a symlinked preview sheet is replaced, never written through
      rmSync(join(priv, 'preview.tsv')); symlinkSync(target, join(priv, 'preview.tsv'))
      expect(cli('--db', dbPath, ...lib, '--preview', '--out-dir', priv, '--confirm-owner-authorized').status).toBe(0)
      expect(readFileSync(target, 'utf8')).toBe('keep')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
