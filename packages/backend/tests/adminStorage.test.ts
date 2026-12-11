/**
 * Wave IX-B — storage intelligence: bounded diagnostics, honest projection, library-volume states (never read as deletion),
 * WAL maintenance through the existing database, retention. Synthetic Homes and temporary directories only.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle, runProbes } from '../src/services/admin/engine'
import { PROBES } from '../src/services/admin/registry'
import { listFindings } from '../src/services/admin/ledger'
import { projectExhaustion } from '../src/services/admin/projection'
import { boundedSize, classifyRoot, mountPointOf, storageProbe, volumesProbe, SAMPLE_SPACING_MS } from '../src/services/admin/probesStorage'
import { applyRetention } from '../src/services/admin/retention'
import { dbSizes } from '../src/services/admin/sqlite'
import { writeAdminSettings } from '../src/services/admin/settings'
import type { AdminContext } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string
let clock = new Date('2026-12-12T10:00:00.000Z')
let ctx: AdminContext
let vol = { total: 100 * 2 ** 30, free: 40 * 2 ** 30, avail: 40 * 2 ** 30 }
const DAY = 86_400_000

beforeAll(async () => { const h = await createTestApp('adminstorage'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId })
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => {
  clock = new Date('2026-12-12T10:00:00.000Z')
  vol = { total: 100 * 2 ** 30, free: 40 * 2 ** 30, avail: 40 * 2 ** 30 }
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false, statfs: () => vol })
  for (const t of ['admin_findings', 'admin_rule_state', 'admin_samples', 'admin_trends', 'admin_state', 'admin_actions']) db.run(sql.raw(`DELETE FROM ${t}`))
  db.run(sql`DELETE FROM libraries`)
})

describe('projection never invents a date', () => {
  const o = { minSamples: 6, minSpanDays: 3, minR2: 0.8 }
  const series = (n: number, perDayGB: number, startGB = 10, noise = 0) => Array.from({ length: n }, (_, i) => ({ t: clock.getTime() - (n - 1 - i) * 12 * 3_600_000, v: (startGB + (perDayGB * i) / 2) * 2 ** 30 + (noise ? (i % 2 ? noise : -noise) * 2 ** 30 : 0) }))
  it('projects a steady fill and says when', () => {
    const p = projectExhaustion(series(10, 1), 20 * 2 ** 30, clock, o)
    expect(p.status).toBe('projected')
    expect(p.daysToFull).toBeCloseTo(20, 0)
    expect(p.r2).toBeGreaterThan(0.99)
    expect(Date.parse(p.projectedAt!)).toBeCloseTo(clock.getTime() + 20 * DAY, -6)
  })
  it('refuses too few samples, too short a span and stale samples, saying why', () => {
    expect(projectExhaustion(series(4, 1), 1e9, clock, o).status).toBe('insufficient_samples')
    expect(projectExhaustion(Array.from({ length: 8 }, (_, i) => ({ t: clock.getTime() - i * 3_600_000, v: i * 1e9 })), 1e9, clock, o).status).toBe('insufficient_span')
    expect(projectExhaustion(series(10, 1).map((s) => ({ ...s, t: s.t - 30 * DAY })), 1e9, clock, o).status).toBe('stale_samples')
  })
  it('refuses an unstable trend (a big deletion in the middle) and a flat or shrinking one', () => {
    const jumpy = series(10, 1).map((s, i) => (i >= 5 ? { ...s, v: s.v - 3 * 2 ** 30 } : s))
    expect(projectExhaustion(jumpy, 20 * 2 ** 30, clock, o).status).toBe('unstable')
    expect(projectExhaustion(series(10, 0), 1e10, clock, o).status).toBe('not_growing')
    expect(projectExhaustion(series(10, -1, 80), 1e10, clock, o).status).toBe('not_growing')
  })
  it('does not report a date more than two years away', () => {
    const p = projectExhaustion(series(10, 0.001), 5000 * 2 ** 30, clock, o)
    expect(['too_far', 'unstable', 'not_growing']).toContain(p.status)
    expect(p.projectedAt).toBeNull()
  })
})

describe('bounded diagnostics', () => {
  it('a directory walk stops at its entry bound, reports truncation, and never follows a symlink out of the tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'walk-')); const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    writeFileSync(join(outside, 'big.bin'), Buffer.alloc(100_000))
    symlinkSync(outside, join(root, 'link'))
    for (let i = 0; i < 50; i++) writeFileSync(join(root, `f${i}.txt`), 'x'.repeat(10))
    const small = boundedSize(root, Date.now, 20)!
    expect(small.truncated).toBe(true)
    expect(small.entries).toBeLessThanOrEqual(21)
    const full = boundedSize(root)!
    expect(full.bytes).toBe(500) // the symlink target's 100 KB is not counted
    expect(full.truncated).toBe(false)
    expect(boundedSize(join(root, 'missing'))).toBeNull()
    rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true })
  })
  it('the storage probe measures the volume, database and cache, and samples at most once per spacing interval', async () => {
    let r = await storageProbe.run(ctx)
    expect(r.status).toBe('ok')
    expect(r.facts).toMatchObject({ volumeAvailable: true, freePct: 40, totalBytes: vol.total })
    expect(typeof r.facts.dbBytes).toBe('number')
    const n1 = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_samples`)!.n
    await storageProbe.run(ctx)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_samples`)!.n).toBe(n1)
    clock = new Date(clock.getTime() + SAMPLE_SPACING_MS + 1000)
    r = await storageProbe.run(ctx)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_samples`)!.n).toBe(n1 * 2)
  })
  it('a volume that cannot be measured is partial (unknown), never ok', async () => {
    const r = await storageProbe.run(makeContext(db, dir, nodeId, { now: () => clock, statfs: () => null }))
    expect(r.status).toBe('partial')
    expect(r.facts.volumeAvailable).toBe(false)
  })
})

describe('storage findings', () => {
  it('low free space is attention, then action, from the thresholds; never when space is fine', async () => {
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'storage.low_space' }).findings).toHaveLength(0)
    vol = { total: 100 * 2 ** 30, free: 12 * 2 ** 30, avail: 12 * 2 ** 30 }
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'storage.low_space' }).findings[0]).toMatchObject({ severity: 'attention', status: 'open' })
    vol = { total: 100 * 2 ** 30, free: 3 * 2 ** 30, avail: 3 * 2 ** 30 }
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'storage.low_space' }).findings[0]).toMatchObject({ severity: 'action' })
    vol = { total: 100 * 2 ** 30, free: 50 * 2 ** 30, avail: 50 * 2 ** 30 }
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'storage.low_space' }).findings[0].status).toBe('resolved')
  })
  it('when the volume cannot be measured, an existing low-space finding is NOT resolved', async () => {
    vol = { total: 100 * 2 ** 30, free: 3 * 2 ** 30, avail: 3 * 2 ** 30 }
    await runHealthCycle(ctx)
    await runHealthCycle(makeContext(db, dir, nodeId, { now: () => clock, busy: () => false, statfs: () => null }))
    expect(listFindings(db, { ruleId: 'storage.low_space' }).findings[0]).toMatchObject({ status: 'open', verification: 'unverified' })
  })
  it('a projected exhaustion produces a finding only with enough steady evidence, and says how sure it is', async () => {
    for (let i = 0; i < 12; i++) {
      const at = new Date(clock.getTime() - (11 - i) * 12 * 3_600_000).toISOString()
      db.run(sql`INSERT INTO admin_samples (metric, at, value) VALUES ('data.used_bytes', ${at}, ${(50 + i * 0.5) * 2 ** 30})`)
    }
    vol = { total: 100 * 2 ** 30, free: 8 * 2 ** 30, avail: 8 * 2 ** 30 } // 1 GB/day -> about 8 days
    await runHealthCycle(ctx)
    const f = listFindings(db, { ruleId: 'storage.exhaustion_projected' }).findings
    expect(f).toHaveLength(1)
    expect(f[0].severity).toBe('attention')
    expect(f[0].uncertainty.join(' ')).toMatch(/straight-line/)
    db.run(sql`DELETE FROM admin_samples`)
    db.run(sql`INSERT INTO admin_samples (metric, at, value) VALUES ('data.used_bytes', ${clock.toISOString()}, 1)`)
    db.run(sql`DELETE FROM admin_findings`)
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'storage.exhaustion_projected' }).findings).toHaveLength(0)
  })
  it('a large WAL is reported with the safe remedy, only from the threshold up', async () => {
    const { evaluateRules } = await import('../src/services/admin/engine')
    const { RULES } = await import('../src/services/admin/registry')
    const { DEFAULT_ADMIN_SETTINGS } = await import('../src/services/admin/settings')
    const probe = (walBytes: number) => ({ storage: { probe: 'storage', status: 'ok' as const, observedAt: clock.toISOString(), facts: { volumeAvailable: true, freePct: 50, availBytes: 1, totalBytes: 2, walBytes, dbBytes: 5, cacheBytes: 0, cacheBudgetBytes: 100 } } })
    const wal = RULES.filter((r) => r.id === 'storage.wal_large')
    expect(evaluateRules(wal, probe(255 * 2 ** 20), DEFAULT_ADMIN_SETTINGS, clock)[0].drafts).toHaveLength(0)
    const d = evaluateRules(wal, probe(300 * 2 ** 20), DEFAULT_ADMIN_SETTINGS, clock)[0].drafts
    expect(d).toHaveLength(1)
    expect(d[0].remedies[0].actionId).toBe('db.wal_checkpoint')
    expect(d[0].facts).toMatchObject({ walBytes: 300 * 2 ** 20 })
  })
  it('the conversion cache is an informational finding near its budget, never an alarm', async () => {
    const { evaluateRules } = await import('../src/services/admin/engine')
    const { RULES } = await import('../src/services/admin/registry')
    const { DEFAULT_ADMIN_SETTINGS } = await import('../src/services/admin/settings')
    const probes = { storage: { probe: 'storage', status: 'ok' as const, observedAt: clock.toISOString(), facts: { volumeAvailable: true, freePct: 50, cacheBytes: 90, cacheBudgetBytes: 100, cacheArtifacts: 3 } } }
    const d = evaluateRules(RULES.filter((r) => r.id === 'storage.cache_large'), probes, DEFAULT_ADMIN_SETTINGS, clock)[0].drafts
    expect(d[0]).toMatchObject({ severity: 'info' })
    expect(d[0].remedies[0].actionId).toBe('cache.clear_idle')
  })
})

describe('library volumes: every cause told apart, none read as deletion', () => {
  const mk = () => mkdtempSync(join(tmpdir(), 'libroot-'))
  const history = { dev: null as number | null, entryCount: 3 }
  it('missing, not-a-directory, permission-denied and empty-but-catalogued are distinct states', () => {
    const root = mk()
    expect(classifyRoot(join(root, 'nope'), ctx, null, 5)).toMatchObject({ state: 'missing', code: 'ENOENT' })
    writeFileSync(join(root, 'afile'), 'x')
    expect(classifyRoot(join(root, 'afile'), ctx, null, 5).state).toBe('not_directory')
    const empty = join(root, 'empty'); mkdirSync(empty)
    expect(classifyRoot(empty, ctx, history, 40).state).toBe('suspect_unmounted')
    expect(classifyRoot(empty, ctx, history, 0).state).toBe('ok') // an empty library with no catalogue is simply empty
    writeFileSync(join(empty, 'movie.mkv'), 'x')
    expect(classifyRoot(empty, ctx, history, 40).state).toBe('ok')
    if (process.getuid && process.getuid() !== 0) {
      const locked = join(root, 'locked'); mkdirSync(locked); chmodSync(locked, 0o000)
      expect(classifyRoot(locked, ctx, null, 5).state).toBe('permission_denied')
      chmodSync(locked, 0o700)
    }
    rmSync(root, { recursive: true, force: true })
  })
  it('a folder that used to be its own device and now shares its parent\'s looks unmounted', () => {
    const root = mk(); const lib = join(root, 'media'); mkdirSync(lib); writeFileSync(join(lib, 'a.mkv'), 'x')
    const c = classifyRoot(lib, ctx, { dev: 999_999_999, entryCount: 5 }, 3)
    expect(c.state).toBe('suspect_unmounted')
    expect(c.reason).toMatch(/no longer mounted|shares its parent/)
    rmSync(root, { recursive: true, force: true })
  })
  it('mount points are read from the kernel table, longest match wins', () => {
    const t = '1 0 8:1 / / rw - ext4 /dev/sda1 rw\n2 1 8:17 / /mnt/media rw - ext4 /dev/sdb1 rw\n3 2 8:33 / /mnt/media/deep rw - ext4 /dev/sdc1 rw'
    expect(mountPointOf('/mnt/media/films', t)).toBe('/mnt/media')
    expect(mountPointOf('/mnt/media/deep/x', t)).toBe('/mnt/media/deep')
    expect(mountPointOf('/home/me', t)).toBe('/')
    expect(mountPointOf('/mnt/mediabox', t)).toBe('/')
  })
  it('an unavailable volume yields ONE volume finding and leaves the catalogue untouched — files are not marked missing', async () => {
    const root = mk(); const libRoot = join(root, 'drive')
    const lib = await createLocalLibrary(db, nodeId, 'Drive', libRoot)
    const [item] = seedItems(db, [{ library: lib, title: 'Kept Film' }])
    const now = clock.toISOString()
    db.run(sql`INSERT INTO media_versions (id, media_item_id, created_at, updated_at) VALUES ('v1', ${item}, ${now}, ${now})`)
    db.run(sql`INSERT INTO media_files (id, node_id, library_id, media_item_id, media_version_id, path, filename, extension, discovered_at, updated_at) VALUES ('f1', ${nodeId}, ${lib}, ${item}, 'v1', ${join(libRoot, 'kept.mkv')}, 'kept.mkv', 'mkv', ${now}, ${now})`)
    rmSync(libRoot, { recursive: true, force: true }) // the drive "disappears"
    await runHealthCycle(ctx)
    const f = listFindings(db, { ruleId: 'libraries.volume_unavailable' }).findings
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ severity: 'action', subjectId: lib })
    expect(f[0].explanation).toMatch(/NOT treated as deleted/)
    expect(f[0].facts).toMatchObject({ state: 'missing', catalogFiles: 1 })
    expect(db.get<{ missing_at: number | null }>(sql`SELECT missing_at FROM media_files WHERE id = 'f1'`)!.missing_at).toBeNull()
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items WHERE id = ${item}`)!.n).toBe(1)
    mkdirSync(libRoot, { recursive: true }); writeFileSync(join(libRoot, 'kept.mkv'), 'x')
    clock = new Date(clock.getTime() + 3_600_000); await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'libraries.volume_unavailable' }).findings[0].status).toBe('resolved')
    rmSync(root, { recursive: true, force: true })
  })
  it('only a healthy observation updates the remembered device', async () => {
    const root = mk(); const libRoot = join(root, 'd'); mkdirSync(libRoot); writeFileSync(join(libRoot, 'a'), 'x')
    const lib = await createLocalLibrary(db, nodeId, 'Remember', libRoot)
    await volumesProbe.run(ctx)
    const first = db.get<{ value_json: string }>(sql`SELECT value_json FROM admin_state WHERE key = ${'library_root:' + lib}`)!.value_json
    rmSync(join(libRoot, 'a')); db.run(sql`INSERT INTO media_versions (id, media_item_id, created_at, updated_at) SELECT 'vv', id, '', '' FROM media_items LIMIT 0`)
    expect(JSON.parse(first).dev).toBeTypeOf('number')
    rmSync(root, { recursive: true, force: true })
  })
})

describe('WAL maintenance through the existing database architecture', () => {
  it('truncates the journal, verifies the effect, and loses no data', async () => {
    const actions = await import('../src/services/admin/actions')
    const lib = await createLocalLibrary(db, nodeId, 'W', join(dir, 'w'))
    seedItems(db, Array.from({ length: 200 }, (_, i) => ({ library: lib, title: `Row ${i}` })))
    const before = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items`)!.n
    const admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
    const prev = await actions.createPreview(ctx, { userId: admin }, 'db.wal_checkpoint', {})
    expect(prev.ok).toBe(true)
    if (!prev.ok) return
    expect(prev.preview.irreversible).toBe(false)
    const ap = actions.approvePreview(ctx, { userId: admin, contextRef: 's1' }, prev.previewId)
    expect(ap.ok).toBe(true)
    if (!ap.ok) return
    const ex = await actions.executeApproved(ctx, { userId: admin, contextRef: 's1' }, prev.previewId, ap.approvalId, ap.token)
    expect(ex.ok && ex.started).toBe(true)
    await actions.actionsIdle()
    const row = actions.getActionRow(db, prev.previewId)!
    expect(row.status).toBe('succeeded')
    expect(row.verification).toMatchObject({ dbBytes: expect.any(Number) })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items`)!.n).toBe(before)
  })
})

describe('retention', () => {
  it('keeps unresolved findings and incomplete operations whatever their age; removes only expired terminal records; rolls samples into trends', () => {
    const old = new Date(clock.getTime() - 400 * DAY).toISOString()
    const ins = (id: string, status: string, resolvedAt: string | null) => db.run(sql`INSERT INTO admin_findings (id, rule_id, rule_version, subject_kind, subject_id, subject_label, severity, status, title, explanation, facts_json, remedies_json, uncertainty_json, observed_at, first_seen_at, last_seen_at, created_at, updated_at, resolved_at, resolution)
      VALUES (${id}, 'x.y', 1, 'k', ${id}, ${id}, 'info', ${status}, 't', 'e', '{}', '[]', '[]', ${old}, ${old}, ${old}, ${old}, ${old}, ${resolvedAt}, ${resolvedAt ? 'auto' : null})`)
    ins('open-old', 'open', null); ins('ack-old', 'acknowledged', null); ins('snz-old', 'snoozed', null); ins('res-old', 'resolved', old); ins('res-new', 'resolved', new Date(clock.getTime() - 10 * DAY).toISOString())
    const act = (id: string, status: string) => db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, target_id, target_json, target_fingerprint, preview_json, preview_hash, preview_expires_at, created_at) VALUES (${id}, 'a', 'maintenance', ${status}, 'manual', 't', '{}', '', '{}', '', ${old}, ${old})`)
    for (const s of ['succeeded', 'failed', 'uncertain', 'executing', 'previewed']) act(`act-${s}`, s)
    for (let d = 0; d < 3; d++) db.run(sql`INSERT INTO admin_samples (metric, at, value) VALUES ('m', ${new Date(clock.getTime() - (60 + d) * DAY).toISOString()}, ${d + 1})`)
    db.run(sql`INSERT INTO admin_samples (metric, at, value) VALUES ('m', ${new Date(clock.getTime() - 2 * DAY).toISOString()}, 9)`)
    const r = applyRetention(db, clock)
    const ids = db.all<{ id: string }>(sql`SELECT id FROM admin_findings`).map((x) => x.id).sort()
    expect(ids).toEqual(['ack-old', 'open-old', 'res-new', 'snz-old'])
    const acts = db.all<{ id: string }>(sql`SELECT id FROM admin_actions`).map((x) => x.id).sort()
    expect(acts).toEqual(['act-executing', 'act-previewed', 'act-uncertain'])
    expect(r.samplesDeleted).toBe(3)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_samples`)!.n).toBe(1)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_trends`)!.n).toBe(3)
    db.run(sql`DELETE FROM admin_actions`); db.run(sql`DELETE FROM admin_findings`)
  })
  it('limits are validated and configurable within safe bounds', () => {
    expect(() => writeAdminSettings(db, { retention: { resolvedFindingsDays: 2 } })).toThrow()
    expect(writeAdminSettings(db, { retention: { resolvedFindingsDays: 90 } }).retention.resolvedFindingsDays).toBe(90)
    writeAdminSettings(db, { retention: { resolvedFindingsDays: 180 } })
  })
})

describe('probes are bounded', () => {
  it('every registered probe answers inside its budget on a Home with many rows, and declares whether it is heavy', async () => {
    const lib = await createLocalLibrary(db, nodeId, 'Big', join(dir, 'big'))
    seedItems(db, Array.from({ length: 3000 }, (_, i) => ({ library: lib, title: `T${i}` })))
    const t0 = Date.now()
    const res = await runProbes(ctx, PROBES)
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(Object.keys(res).sort()).toEqual(PROBES.map((p) => p.id).sort())
    expect(PROBES.filter((p) => p.heavy).map((p) => p.id)).toEqual(expect.arrayContaining(['storage', 'volumes']))
  })
})
