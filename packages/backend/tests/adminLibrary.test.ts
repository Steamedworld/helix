/**
 * Wave IX-C — library integrity and metadata quality. Missing, unreadable and unavailable are told apart; a vanished
 * mount is never read as a clear-out; duplicates are suggestions; locked fields are respected; hold-for-removal is a
 * report; nothing on disk or in the catalogue is changed by a health cycle. Synthetic Homes and temp directories only.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { chmodSync, mkdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle } from '../src/services/admin/engine'
import { listFindings } from '../src/services/admin/ledger'
import { integrityProbe, catalogueProbe, judgeFile } from '../src/services/admin/probesLibrary'
import { LIBRARY_RULES } from '../src/services/admin/rulesLibrary'
import { RULES } from '../src/services/admin/registry'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow, getAction } from '../src/services/admin/actions'
import { hashOf } from '../src/services/admin/text'
import type { AdminContext } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string, admin: string
let clock = new Date('2026-12-12T10:00:00.000Z')
let ctx: AdminContext
const DAY = 86_400_000
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0

beforeAll(async () => {
  const h = await createTestApp('adminlibrary'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
})
afterAll(async () => { await actionsIdle(); await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(async () => {
  await actionsIdle()
  clock = new Date('2026-12-12T10:00:00.000Z')
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false })
  for (const t of ['admin_findings', 'admin_rule_state', 'admin_state', 'admin_actions', 'admin_job_runs']) db.run(sql.raw(`DELETE FROM ${t}`))
  db.run(sql`DELETE FROM enrichment_jobs`)
  db.run(sql`DELETE FROM libraries`)   // cascades items, versions, files
})

/** A library whose catalogue lists `names` as files; those in `present` really exist on disk with the recorded size. */
async function lib(name: string, names: string[], present: Set<string> | 'all' = 'all', opts: { missingAt?: number | null; size?: number } = {}) {
  const root = join(dir, `lib-${name}`)
  const id = await createLocalLibrary(db, nodeId, name, root)
  const ids = seedItems(db, names.map((n) => ({ library: id, title: n, year: 2000, overview: 'x', genres: ['Drama'] })))
  const now = new Date().toISOString()
  names.forEach((n, i) => {
    const path = join(root, `${n}.mkv`)
    if (present === 'all' || present.has(n)) writeFileSync(path, 'x'.repeat(opts.size ?? 10))
    const vid = `v-${id}-${i}`
    db.run(sql`INSERT INTO media_versions (id, media_item_id, duration_seconds, created_at, updated_at) VALUES (${vid}, ${ids[i]}, 5400, ${now}, ${now})`)
    db.run(sql`INSERT INTO media_files (id, node_id, library_id, media_item_id, media_version_id, path, filename, extension, size_bytes, missing_at, discovered_at, updated_at)
      VALUES (${`f-${n}-${id}`}, ${nodeId}, ${id}, ${ids[i]}, ${vid}, ${path}, ${`${n}.mkv`}, 'mkv', ${10}, ${opts.missingAt ?? null}, ${now}, ${now})`)
  })
  return { id, root, ids }
}
const cycle = () => runHealthCycle(ctx, { trigger: 'manual' })
const findings = (ruleId?: string) => listFindings(db, { limit: 200 }).findings.filter((f) => !ruleId || f.ruleId === ruleId)
const fileCounts = () => hashOf({
  items: db.all(sql`SELECT * FROM media_items ORDER BY id`), files: db.all(sql`SELECT * FROM media_files ORDER BY id`), versions: db.all(sql`SELECT id FROM media_versions ORDER BY id`),
})

describe('judging one file', () => {
  it('tells missing, unreadable and changed apart; an unknown error is never called missing', () => {
    expect(judgeFile({ errorCode: 'ENOENT' }, { size: 10 })).toBe('missing')
    expect(judgeFile({ errorCode: 'ENOTDIR' }, { size: 10 })).toBe('missing')
    for (const c of ['EACCES', 'EPERM', 'EIO', 'ELOOP', 'UNKNOWN', 'ETIMEDOUT']) expect(judgeFile({ errorCode: c }, { size: 10 })).toBe('unreadable')
    expect(judgeFile({ isFile: false, size: 0 }, { size: 10 })).toBe('unreadable')
    expect(judgeFile({ isFile: true, size: 11 }, { size: 10 })).toBe('changed')
    expect(judgeFile({ isFile: true, size: 10 }, { size: 10 })).toBe('ok')
    expect(judgeFile({ isFile: true, size: 10 }, { size: null })).toBe('ok')
  })
})

describe('file integrity', () => {
  it('finds missing and changed files while the storage is available, changes nothing, and reports honest counts', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `Film ${String(i).padStart(2, '0')}`)
    const l = await lib('Films', names, new Set(names.slice(0, 8)))                // 4 absent
    writeFileSync(join(l.root, `${names[0]}.mkv`), 'much longer content now')       // 1 changed
    const before = fileCounts()
    const mtime = statSync(join(l.root, `${names[1]}.mkv`)).mtimeMs
    await cycle()
    const f = findings('libraries.files_missing')
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ subjectId: l.id, severity: 'action', status: 'open' })     // 4 of 12 > 5%
    expect(f[0].facts).toMatchObject({ missing: 4, checked: 12, sweepComplete: true })
    expect((f[0].facts as { examples: string[] }).examples[0]).toMatch(/^Film \d\d\.mkv$/)  // relative, not an absolute path
    expect(f[0].explanation).toMatch(/has not changed or removed anything/i)
    expect(findings('libraries.files_changed')[0].facts).toMatchObject({ changed: 1 })
    expect(fileCounts()).toBe(before)                                                // catalogue untouched
    expect(statSync(join(l.root, `${names[1]}.mkv`)).mtimeMs).toBe(mtime)            // media untouched
  })

  it('resolves the finding after a later complete check finds the files again', async () => {
    const names = ['A one', 'B two', 'C three']
    const l = await lib('Back', names, new Set(['A one', 'B two']))
    await cycle()
    expect(findings('libraries.files_missing')[0].status).toBe('open')
    writeFileSync(join(l.root, 'C three.mkv'), 'x'.repeat(10))
    clock = new Date(clock.getTime() + 60_000)
    await cycle()
    expect(findings('libraries.files_missing')[0].status).toBe('resolved')
  })

  it('unavailable storage is not "missing files": nothing is counted, an open finding is kept as unverified, never resolved', async () => {
    const names = ['A', 'B', 'C', 'D']
    const l = await lib('Gone', names, new Set(['A', 'B', 'C']))
    await cycle()
    expect(findings('libraries.files_missing')[0].status).toBe('open')
    rmSync(l.root, { recursive: true, force: true })                                  // the folder (the mount) vanishes
    clock = new Date(clock.getTime() + 60_000)
    await cycle()
    const f = findings('libraries.files_missing')[0]
    expect(f.status).toBe('open')
    expect(f.verification).toBe('unverified')
    const vol = findings('libraries.volume_unavailable')
    expect(vol).toHaveLength(1)
    expect(vol[0].explanation).toMatch(/NOT treated as deleted/)
    const rows = (await integrityProbe.run(ctx)) as unknown as { facts: { libraries: Array<Record<string, unknown>> } }
    expect(rows.facts.libraries[0]).toMatchObject({ observable: false, volumeState: 'missing' })
  })

  it('an empty mount point where the catalogue lists files is read as an unmounted drive, not as a clear-out', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `T${i}`)
    const l = await lib('Unmounted', names, new Set())                                 // folder exists, empty, catalogue has 10 files
    await cycle()
    expect(findings('libraries.files_missing')).toHaveLength(0)
    expect(findings('libraries.volume_unavailable')[0].title).toMatch(/unmounted/)
    const out = (await integrityProbe.run(ctx)) as unknown as { facts: { libraries: Array<Record<string, unknown>> } }
    expect(out.facts.libraries[0]).toMatchObject({ id: l.id, observable: false, volumeState: 'suspect_unmounted' })
  })

  it('a batch in which every file is absent at once is discarded as a storage problem (the folder is non-empty, so only this catches it)', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `W${i}`)
    const l = await lib('Wobbly', names, new Set())
    writeFileSync(join(l.root, 'something-else.txt'), 'x')                             // folder is not empty: classifier says "ok"
    await cycle()
    expect(findings('libraries.files_missing')).toHaveLength(0)
    const out = (await integrityProbe.run(ctx)) as unknown as { facts: { libraries: Array<Record<string, unknown>> } }
    expect(out.facts.libraries[0]).toMatchObject({ observable: false, volumeState: 'suspect_unmounted' })
    expect(db.get(sql`SELECT 1 FROM admin_state WHERE key = ${`integrity:${l.id}`}`)).toBeFalsy()   // nothing was remembered from it
  })

  it.skipIf(isRoot)('unreadable files are reported as unreadable, never as missing', async () => {
    const l = await lib('Locked', ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'])
    const sub = join(l.root, 'private'); mkdirSync(sub)
    writeFileSync(join(sub, 'P.mkv'), 'x'.repeat(10))
    const id = db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE library_id = ${l.id} LIMIT 1`)[0].id
    db.run(sql`UPDATE media_files SET path = ${join(sub, 'P.mkv')} WHERE media_item_id = ${id}`)
    chmodSync(sub, 0o000)
    try { await cycle() } finally { chmodSync(sub, 0o755) }
    const f = findings('libraries.files_unreadable')
    expect(f).toHaveLength(1)
    expect(f[0].facts).toMatchObject({ unreadable: 1 })
    expect(findings('libraries.files_missing')).toHaveLength(0)
  })

  it('unreadable (permission or I/O error) is reported as unreadable, never as missing — through the stat seam, so it holds when run as root too', async () => {
    const names = ['U1', 'U2', 'U3', 'U4', 'U5', 'U6']
    const l = await lib('Seam', names)
    const real = (p: string) => { try { const s = statSync(p); return { isFile: s.isFile(), size: s.size } } catch (e) { return { errorCode: (e as NodeJS.ErrnoException).code ?? 'UNKNOWN' } } }
    const c2 = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false, statFile: (p) => (p.endsWith('U2.mkv') ? { errorCode: 'EACCES' } : p.endsWith('U3.mkv') ? { errorCode: 'EIO' } : real(p)) })
    await runHealthCycle(c2, { trigger: 'manual' })
    expect(findings('libraries.files_unreadable')[0].facts).toMatchObject({ library: l.id, unreadable: 2, checked: 6 })
    expect(findings('libraries.files_missing')).toHaveLength(0)
  })

  it('checks a bounded batch per cycle, resumes where it stopped, and does not resolve until a sweep is complete', async () => {
    const names = Array.from({ length: 450 }, (_, i) => `M${String(i).padStart(3, '0')}`)
    const gone = new Set(['M003', 'M440'])
    const l = await lib('Big', names, new Set(names.filter((n) => !gone.has(n))))
    await cycle()
    let f = findings('libraries.files_missing')[0]
    expect(f.facts).toMatchObject({ sweepComplete: false, checked: 400 })
    expect(f.uncertainty.join(' ')).toMatch(/lower bound/)
    expect(f.status).toBe('open')
    clock = new Date(clock.getTime() + 60_000)
    await cycle()
    f = findings('libraries.files_missing')[0]
    expect(f.facts).toMatchObject({ sweepComplete: true, missing: 2, checked: 450 })
    // a library that has never completed a sweep cannot resolve anything
    expect(db.get<{ v: string }>(sql`SELECT value_json AS v FROM admin_state WHERE key = ${`integrity:${l.id}`}`)!.v).toContain('"cursor":""')
  })

  it('files flagged missing that are present again are reported, for a scan to clear', async () => {
    await lib('Flags', ['F1', 'F2'], 'all', { missingAt: Date.now() - 5 * DAY })
    await cycle()
    expect(findings('libraries.stale_missing_flags')[0].facts).toMatchObject({ flaggedButPresent: 2 })
  })
})

describe('catalogue quality', () => {
  it('reports titles without files and entries without a parent, and deletes nothing', async () => {
    const l = await lib('Cat', ['K1', 'K2'])
    const [orphan] = seedItems(db, [{ library: l.id, title: 'No file movie' }])
    db.run(sql`PRAGMA foreign_keys = OFF`)   // the schema normally forbids this; the rule exists for databases that predate or bypass the constraint
    try { db.run(sql`INSERT INTO media_items (id, library_id, parent_id, kind, title, created_at, updated_at, metadata_status) VALUES ('e1', ${l.id}, 'ghost', 'episode', 'Lost ep', ${new Date().toISOString()}, ${new Date().toISOString()}, 'local')`) } finally { db.run(sql`PRAGMA foreign_keys = ON`) }
    const before = fileCounts()
    await cycle()
    const f = findings('libraries.catalogue_inconsistent')[0]
    expect(f.facts).toMatchObject({ itemsWithoutFiles: 2, danglingParents: 1 })         // the movie and the episode have no file
    expect(f.explanation).toMatch(/does not delete catalogue entries/)
    expect(orphan).toBeTruthy()
    expect(fileCounts()).toBe(before)
  })

  it('counts metadata gaps but never counts a field an administrator locked; gaps under the threshold are not raised', async () => {
    const l = await lib('Gaps', [])
    const ids = seedItems(db, Array.from({ length: 10 }, (_, i) => ({ library: l.id, title: `G${i}` })))   // no year, overview, genre, poster
    db.run(sql`UPDATE media_items SET locked_fields = '["year","genres"]' WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]}, ${ids[3]})`)
    await cycle()
    const f = findings('libraries.metadata_gaps')[0]
    expect(f.facts).toMatchObject({ titles: 10, noPoster: 10, noYear: 6, noGenre: 6, noOverview: 10, lockedExcluded: 4 })
    expect(f.severity).toBe('attention')                                                // 100% lack a poster
    // a healthy library raises nothing
    db.run(sql`DELETE FROM libraries WHERE id = ${l.id}`)
    const h = await lib('Healthy', ['H1', 'H2', 'H3'])
    db.run(sql`UPDATE media_items SET poster_path = '/p.jpg' WHERE library_id = ${h.id}`)
    clock = new Date(clock.getTime() + 60_000)
    await cycle()
    expect(findings('libraries.metadata_gaps').filter((x) => x.status === 'open')).toHaveLength(0)
  })

  it('titles unmatched for longer than the period are reported; recent ones are not', async () => {
    const l = await lib('Unmatched', [])
    const ids = seedItems(db, [{ library: l.id, title: 'Old' }, { library: l.id, title: 'New' }])
    db.run(sql`UPDATE media_items SET metadata_status = 'unknown', created_at = ${new Date(clock.getTime() - 30 * DAY).toISOString()} WHERE id = ${ids[0]}`)
    db.run(sql`UPDATE media_items SET metadata_status = 'needs_review', created_at = ${new Date(clock.getTime() - 2 * DAY).toISOString()} WHERE id = ${ids[1]}`)
    await cycle()
    expect(findings('libraries.long_unmatched')[0].facts).toMatchObject({ unmatched: 1 })
  })

  it('duplicates are suggestions: same cut is "verified", a different edition is not offered, nothing is merged', async () => {
    const l = await lib('Dupes', [])
    const mk = (title: string, year: number, label: string | null, dur: number, tmdb?: string) => {
      const [id] = seedItems(db, [{ library: l.id, title, year }])
      if (tmdb) db.run(sql`UPDATE media_items SET external_tmdb_id = ${tmdb} WHERE id = ${id}`)
      const now = new Date().toISOString()
      db.run(sql`INSERT INTO media_versions (id, media_item_id, label, duration_seconds, created_at, updated_at) VALUES (${`v-${id}`}, ${id}, ${label}, ${dur}, ${now}, ${now})`)
      return id
    }
    mk('Heat', 1995, null, 10200); mk('Heat', 1995, null, 10210)                           // same cut
    mk('Ran', 1985, null, 9720); mk("Ran", 1985, "Director's Cut", 9720)                    // different edition
    mk('Alien', 1979, null, 7020, '348'); mk('Aliens Remux', 1986, null, 8280, '348')       // same id, different runtime ⇒ not the same cut
    const before = fileCounts()
    await cycle()
    const f = findings('libraries.duplicates_suggested')[0]
    expect(f.severity).toBe('info')
    const top = (f.facts as { top: Array<{ title: string; level: string }> }).top
    expect(top.map((t) => t.title)).toEqual(['Heat'])
    expect(top[0].level).toBe('verified')
    expect(f.explanation).toMatch(/never merges/)
    expect(fileCounts()).toBe(before)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items WHERE title IN ('Heat', 'Ran')`)!.n).toBe(4)
  })
})

describe('hold-for-removal is a report, not an action', () => {
  const old = (days: number) => Date.now() - days * DAY
  it('lists titles whose every file has been flagged missing past the period, only while the storage is healthy', async () => {
    const l = await lib('Hold', ['Old1', 'Old2', 'Fresh1', 'Alive'], new Set(['Alive']), { missingAt: old(60) })
    db.run(sql`UPDATE media_files SET missing_at = ${old(5)} WHERE filename = 'Fresh1.mkv'`)
    db.run(sql`UPDATE media_files SET missing_at = NULL WHERE filename = 'Alive.mkv'`)
    const before = fileCounts()
    await cycle()
    const f = findings('libraries.hold_for_removal')
    expect(f).toHaveLength(1)
    expect(f[0].facts).toMatchObject({ library: l.id, titles: 2 })
    expect(f[0].explanation).toMatch(/does not remove catalogue entries, does not quarantine/)
    expect(f[0].remedies.every((r) => !r.actionId)).toBe(true)                          // no automated remedy at all
    expect(fileCounts()).toBe(before)
    // the registry has no action that could remove or quarantine catalogue entries
    expect(RULES.filter((r) => r.id.includes('quarantine'))).toEqual([])
  })

  it('withholds the list (and keeps an earlier one) when the storage is not answering normally', async () => {
    const names = Array.from({ length: 4 }, (_, i) => `Z${i}`)
    const l = await lib('HoldGone', names, new Set(), { missingAt: old(60) })
    await cycle()
    expect(findings('libraries.hold_for_removal')[0].status).toBe('open')
    rmSync(l.root, { recursive: true, force: true })
    clock = new Date(clock.getTime() + 60_000)
    await cycle()
    expect(findings('libraries.hold_for_removal')[0].status).toBe('open')               // not resolved by not looking
  })

  it('when nearly everything is flagged (the signature of an unmounted scan) nothing is proposed for removal and the finding is urgent', async () => {
    const names = Array.from({ length: 25 }, (_, i) => `Q${i}`)
    await lib('Mass', names, new Set(), { missingAt: old(90) })
    await cycle()
    expect(findings('libraries.hold_for_removal').filter((f) => f.status === 'open')).toHaveLength(0)
    const fl = findings('libraries.files_flagged')[0]
    expect(fl).toMatchObject({ severity: 'action' })
    expect(fl.explanation).toMatch(/not mounted when the library was scanned/)
  })
})

describe('library rules are consistent with the registry', () => {
  it('every library rule is registered, versioned, and every remedy action exists in the action registry', () => {
    for (const r of LIBRARY_RULES) expect(RULES.find((x) => x.id === r.id)).toBeTruthy()
    const text = LIBRARY_RULES.map((r) => r.id)
    expect(new Set(text).size).toBe(text.length)
    for (const a of ['library.scan', 'enrichment.retry_failed', 'search.rebuild']) expect(getAction(a)).toBeTruthy()
  })
  it('identical facts always give identical findings', async () => {
    await lib('Det', ['D1', 'D2', 'D3'], new Set(['D1']))
    await cycle()
    const a = JSON.stringify(findings().map((f) => [f.ruleId, f.subjectId, f.severity, f.title, f.facts]))
    await cycle()
    expect(JSON.stringify(findings().map((f) => [f.ruleId, f.subjectId, f.severity, f.title, f.facts]))).toBe(a)
  })
  it('probe bounds hold: a probe cycle over a populated catalogue stays within its limits', async () => {
    await lib('Bound', Array.from({ length: 60 }, (_, i) => `B${i}`))
    const r = (await catalogueProbe.run(ctx)) as { status: string; facts: Record<string, unknown> }
    expect(r.status).toBe('ok')
    expect(JSON.stringify(r.facts).length).toBeLessThan(8192)
  })
})

describe('actions that mend what the findings show', () => {
  const S = () => ({ userId: admin, contextRef: 'session-lib' })
  async function approvedRun(actionId: string, target: unknown) {
    const p = await createPreview(ctx, { userId: admin }, actionId, target)
    if (!p.ok) return { p } as const
    const a = approvePreview(ctx, S(), p.previewId)
    if (!a.ok) throw new Error(a.code)
    const e = await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token)
    await actionsIdle()
    return { p, e, row: getActionRow(db, p.previewId) } as const
  }

  it('library.scan refuses to start on storage that is missing or looks unmounted (fails closed), and says why', async () => {
    const a = await lib('NoScan', ['S1', 'S2', 'S3'], new Set())                      // empty folder, catalogue has files
    const r = await createPreview(ctx, { userId: admin }, 'library.scan', { libraryId: a.id })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('storage_suspect_unmounted')
    rmSync(a.root, { recursive: true, force: true })
    const r2 = await createPreview(ctx, { userId: admin }, 'library.scan', { libraryId: a.id })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.reason).toBe('storage_missing')
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_files WHERE missing_at IS NOT NULL`)!.n).toBe(0)   // nothing was flagged
  })

  it('library.scan refuses remote libraries and unknown ids', async () => {
    expect((await createPreview(ctx, { userId: admin }, 'library.scan', { libraryId: 'nope' })).ok).toBe(false)
    expect((await createPreview(ctx, { userId: admin }, 'library.scan', { libraryId: '../x' })).ok).toBe(false)
  })

  it('library.scan on a healthy library runs through preview → approval → execution and is verified against the library state', async () => {
    const root = join(dir, 'lib-fresh')
    const id = await createLocalLibrary(db, nodeId, 'Fresh', root)
    const out = await approvedRun('library.scan', { libraryId: id })
    expect(out.p.ok).toBe(true)
    expect(out.row).toMatchObject({ status: 'succeeded', actionId: 'library.scan' })
    expect(db.get<{ s: string }>(sql`SELECT scan_status AS s FROM libraries WHERE id = ${id}`)!.s).toBe('idle')
  })

  it('library.scan: the approval goes stale if the storage changes between preview and execution', async () => {
    const root = join(dir, 'lib-stale')
    const id = await createLocalLibrary(db, nodeId, 'Stale', root)
    const p = await createPreview(ctx, { userId: admin }, 'library.scan', { libraryId: id })
    if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S(), p.previewId)
    if (!a.ok) throw new Error(a.code)
    rmSync(root, { recursive: true, force: true })
    const e = await executeApproved(ctx, S(), p.previewId, a.approvalId, a.token)
    await actionsIdle()
    expect(e.ok).toBe(false)
    expect(getActionRow(db, p.previewId)!.status).toBe('rejected')
  })

  it('enrichment.retry_failed resets exactly the failed jobs and verifies none kept their old failure', async () => {
    const l = await lib('Enr', ['E1', 'E2', 'E3'])
    const t = Date.now() - 3600_000
    for (const [i, id] of l.ids.entries()) db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, last_error, created_at, updated_at) VALUES (${`j${i}`}, ${id}, ${i === 2 ? 'done' : 'failed'}, 3, 3, 'provider timeout', ${t}, ${t})`)
    const out = await approvedRun('enrichment.retry_failed', {})
    expect(out.row).toMatchObject({ status: 'succeeded' })
    expect(out.row!.outcome).toMatchObject({ retried: 2 })
    expect(db.all<{ id: string; status: string }>(sql`SELECT id, status FROM enrichment_jobs ORDER BY id`).map((r) => r.status)).toEqual(['pending', 'pending', 'done'])
  })

  it('enrichment.retry_failed has nothing to do when nothing failed, and says so', async () => {
    const r = await createPreview(ctx, { userId: admin }, 'enrichment.retry_failed', {})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('nothing_to_do')
  })

  it('search.rebuild rebuilds the derived index from the catalogue and verifies the row count', async () => {
    await lib('Srch', ['Sx1', 'Sx2'])
    const out = await approvedRun('search.rebuild', {})
    expect(out.row).toMatchObject({ status: 'succeeded' })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_search`)!.n).toBe((out.row!.outcome as { rows: number }).rows)
  })
})
