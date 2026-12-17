/**
 * Wave IX-E — Trusted Home and playback diagnostics. Evidence only: a missing record is "unknown", never "fine"; one peer's
 * state never leaks into another's finding; no cause is claimed beyond what a record says; nothing is changed; no credential,
 * address or token reaches a finding. Synthetic Homes only; the clock is injected.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { rmSync } from 'fs'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle, runProbes } from '../src/services/admin/engine'
import { listFindings } from '../src/services/admin/ledger'
import { peersProbe, playbackProbe } from '../src/services/admin/probesPeers'
import { PEER_RULES } from '../src/services/admin/rulesPeers'
import { RULES, validateRegistry } from '../src/services/admin/registry'
import { redactDiagnostic, canonical } from '../src/services/admin/text'
import { DEFAULT_ADMIN_SETTINGS } from '../src/services/admin/settings'
import type { AdminContext } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string
let clock = new Date('2030-01-01T10:00:00.000Z') // after the wall clock: the Home's own sessions are created at real time and must not look future-dated
let ctx: AdminContext
const HOUR = 3_600_000, DAY = 86_400_000
const iso = (offsetMs: number) => new Date(clock.getTime() + offsetMs).toISOString()
const ms = (offsetMs: number) => clock.getTime() + offsetMs
const ONLY = ['peers', 'playback']

beforeAll(async () => { const h = await createTestApp('adminfed'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId })
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => {
  clock = new Date('2030-01-01T10:00:00.000Z')
  ctx = makeContext(db, dir, nodeId, { now: () => clock, uptimeSec: () => 7200, busy: () => false })
  for (const t of ['sessions', 'admin_findings', 'admin_rule_state', 'admin_state', 'admin_job_runs', 'federated_progress_outbox', 'catalog_tombstones', 'peer_library_grants', 'pending_remote_revocations', 'trusted_home_audit_events', 'playback_sessions', 'device_sessions']) db.run(sql.raw(`DELETE FROM ${t}`))
  db.run(sql`DELETE FROM nodes WHERE kind = 'remote'`)
})


const raw = () => (db as unknown as { session: { client: import('better-sqlite3').Database } }).session.client
function insert(table: string, row: Record<string, string | number | null>) {
  const keys = Object.keys(row)
  raw().prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...Object.values(row))
}
function peer(id: string, name: string, cols: Record<string, string | number | null> = {}) {
  insert('nodes', { id, name, kind: 'remote', status: 'online', created_at: iso(-30 * DAY), updated_at: iso(0), last_sync_at: ms(-HOUR), ...cols })
}
const cycle = () => runHealthCycle(ctx, { trigger: 'manual', only: ONLY })
const found = (ruleId?: string) => listFindings(db, ruleId ? { ruleId } : {}).findings
const tableDigest = (tables: string[]) => canonical(tables.map((t) => raw().prepare(`SELECT * FROM ${t} ORDER BY 1`).all()))

describe('registry', () => {
  it('registers the IX-E probes and rules and the registry stays consistent', () => {
    expect(validateRegistry()).toEqual([])
    for (const r of PEER_RULES) expect(RULES.some((x) => x.id === r.id)).toBe(true)
    expect(PEER_RULES.map((r) => r.id)).toEqual([...new Set(PEER_RULES.map((r) => r.id))])
  })
})

describe('peers probe is read-only and bounded', () => {
  it('changes nothing it reads', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'timeout', last_sync_at: ms(-3 * DAY) })
    insert('pending_remote_revocations', { id: 'r1', home_name: 'Alpha', base_url: 'https://alpha.invalid', state: 'pending', attempts: 2, next_attempt_at: ms(HOUR), created_at: ms(-DAY), updated_at: ms(-DAY) })
    const tables = ['nodes', 'federated_progress_outbox', 'pending_remote_revocations', 'trusted_home_audit_events', 'playback_sessions', 'device_sessions', 'catalog_tombstones', 'peer_library_grants']
    const before = tableDigest(tables)
    const out = await runProbes(ctx, [peersProbe, playbackProbe])
    expect(out.peers.status).toBe('ok'); expect(out.playback.status).toBe('ok')
    expect(tableDigest(tables)).toBe(before)
  })
  it('reports per-peer evidence and the global revocation backlog', async () => {
    peer('p1', 'Alpha'); peer('p2', 'Beta')
    insert('federated_progress_outbox', { id: 'o1', node_id: 'p1', media_id: 'm', client_event_id: 'e1', local_updated_at: iso(-DAY), position_seconds: 10, status: 'failed', next_attempt_at: iso(0), created_at: iso(-DAY), updated_at: iso(-DAY), last_error_code: 'timeout' })
    const out = await runProbes(ctx, [peersProbe])
    const peers = out.peers.facts.peers as Array<Record<string, unknown>>
    expect(peers.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(peers[0]).toMatchObject({ outboxFailed: 1, outboxPending: 0 })
    expect(peers[1]).toMatchObject({ outboxFailed: 0 })
  })
  it('never carries a credential or address field into facts', async () => {
    peer('p1', 'Alpha', { api_token_encrypted: 'CANARY-TOKEN-ENC-0123456789abcdef', federation_token_hash: 'CANARY-HASH-0123456789abcdef', base_url: 'https://canary-host.invalid:9999', pending_credential_hash: 'CANARY-PENDING-HASH' })
    const out = await runProbes(ctx, [peersProbe])
    const text = JSON.stringify(out.peers.facts)
    expect(text).not.toMatch(/CANARY|canary-host/)
  })
})

describe('peer findings state what the record says', () => {
  it('an unreachable peer is reported with the recorded code and an honest uncertainty', async () => {
    peer('p1', 'Alpha', { last_sync_at: ms(-5 * DAY), last_sync_error_at: iso(-HOUR), last_sync_error_code: 'remote_unreachable', last_sync_attempt_at: iso(-HOUR) })
    await cycle()
    const f = found('homes.peer_unreachable')
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ severity: 'action', subjectKind: 'peer', subjectId: 'p1' })
    expect(f[0].explanation).toContain('remote unreachable')
    expect(f[0].explanation).toMatch(/cannot tell/)
    expect(f[0].uncertainty.length).toBeGreaterThan(0)
  })
  it('an error older than the last good sync is history, not a finding', async () => {
    peer('p1', 'Alpha', { last_sync_at: ms(-HOUR), last_sync_error_at: iso(-DAY), last_sync_error_code: 'timeout' })
    await cycle()
    expect(found().filter((f) => f.ruleId.startsWith('homes.'))).toEqual([])
  })
  it('a refused credential is its own finding and never shows a token or address', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'auth_failed', last_sync_at: ms(-DAY), api_token_encrypted: 'CANARY-TOKEN-ENC-0123456789abcdef', base_url: 'https://canary-host.invalid',
      last_sync_error_message: 'GET https://canary-host.invalid/api?token=CANARY123456789012345678901234 failed: Authorization: Bearer CANARY-BEARER-0123456789012345 rejected' })
    await cycle()
    expect(found('homes.peer_credentials')).toHaveLength(1)
    expect(found('homes.sync_failing')).toHaveLength(0)
    expect(JSON.stringify(found())).not.toMatch(/CANARY|canary-host|Bearer CANARY/i)
  })
  it('a recorded failure with another code is reported as a failing sync with the redacted message', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'invalid_remote_response', last_sync_error_message: 'bad json from https://x.invalid/path', last_sync_at: ms(-DAY) })
    await cycle()
    const f = found('homes.sync_failing')
    expect(f).toHaveLength(1)
    expect(f[0].explanation).toContain('[address]')
    expect(f[0].explanation).not.toContain('x.invalid')
  })
  it('credential rotation that failed, stalled or expired is flagged without implying an outage', async () => {
    peer('p1', 'Failed', { rotation_state: 'failed' })
    peer('p2', 'Stalled', { rotation_state: 'in_progress', rotation_started_at: ms(-3 * HOUR) })
    peer('p3', 'Fresh', { rotation_state: 'in_progress', rotation_started_at: ms(-60_000) })
    peer('p4', 'Fine')
    await cycle()
    const ids = found('homes.peer_credentials').map((f) => f.subjectId).sort()
    expect(ids).toEqual(['p1', 'p2'])
    expect(found('homes.peer_credentials')[0].explanation).toMatch(/keeps working/)
  })
  it('a quiet but old peer is info only, and a failing peer is not also reported as stale', async () => {
    peer('p1', 'Quiet', { last_sync_at: ms(-5 * DAY) })
    peer('p2', 'Failing', { last_sync_at: ms(-5 * DAY), last_sync_error_at: iso(-60_000), last_sync_error_code: 'timeout' })
    peer('p3', 'Never', { last_sync_at: null, created_at: iso(-10 * DAY) })
    peer('p4', 'New', { last_sync_at: null, created_at: iso(-HOUR) })
    await cycle()
    expect(found('homes.sync_stale').map((f) => f.subjectId).sort()).toEqual(['p1', 'p3'])
    expect(found('homes.sync_stale').every((f) => f.severity === 'info')).toBe(true)
  })
  it('a revoked relationship produces no per-peer findings', async () => {
    peer('p1', 'Gone', { relationship_revoked_at: ms(-DAY), last_sync_at: ms(-9 * DAY), last_sync_error_at: iso(-60_000), last_sync_error_code: 'auth_failed', rotation_state: 'failed' })
    await cycle()
    expect(found().filter((f) => f.subjectKind === 'peer')).toEqual([])
  })
  it('peers are isolated: one failing Home never appears in another Home\'s finding', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'timeout', last_sync_at: ms(-DAY) })
    peer('p2', 'Beta')
    await cycle()
    const f = found().filter((x) => x.subjectKind === 'peer')
    expect(f.every((x) => x.subjectId === 'p1')).toBe(true)
    expect(JSON.stringify(f)).not.toContain('Beta')
  })
  it('the progress backlog fires at the threshold and for abandoned updates only', async () => {
    peer('p1', 'Alpha'); peer('p2', 'Beta'); peer('p3', 'Gamma')
    const add = (n: number, node: string, status: string) => { for (let i = 0; i < n; i++) insert('federated_progress_outbox', { id: `${node}${status}${i}`, node_id: node, media_id: `m${i}`, client_event_id: `${node}${status}${i}`, local_updated_at: iso(-DAY), position_seconds: 10, status, next_attempt_at: iso(0), created_at: iso(-DAY), updated_at: iso(-DAY) }) }
    add(50, 'p1', 'pending'); add(49, 'p2', 'pending'); add(1, 'p3', 'abandoned')
    await cycle()
    expect(found('homes.progress_backlog').map((f) => f.subjectId).sort()).toEqual(['p1', 'p3'])
  })
  it('undelivered revocations are reported once, as a Home-level finding', async () => {
    insert('pending_remote_revocations', { id: 'r1', home_name: 'Old', base_url: 'https://old.invalid', state: 'pending', attempts: 4, next_attempt_at: ms(HOUR), created_at: ms(-2 * DAY), updated_at: ms(-HOUR), last_error_code: 'timeout' })
    insert('pending_remote_revocations', { id: 'r2', home_name: 'Done', base_url: 'https://done.invalid', state: 'confirmed', attempts: 1, next_attempt_at: ms(HOUR), created_at: ms(-2 * DAY), updated_at: ms(-HOUR) })
    await cycle()
    const f = found('homes.revocation_undelivered')
    expect(f).toHaveLength(1)
    expect(f[0].facts).toMatchObject({ pending: 1 })
    expect(JSON.stringify(f)).not.toContain('old.invalid')
  })
  it('sharing changed after the last sync and a full reconciliation are informational', async () => {
    peer('p1', 'Alpha', { last_sync_at: ms(-2 * HOUR), last_sync_fallback_reason: 'tombstone_retention_exceeded', last_sync_mode: 'full' })
    insert('peer_library_grants', { node_id: 'p1', library_id: await anyLibrary(), can_view: 1, can_play: 0, granted_at: ms(-HOUR), updated_at: ms(-HOUR) })
    await cycle()
    expect(found('homes.grants_changed')).toHaveLength(1)
    expect(found('homes.tombstone_reconciliation')).toHaveLength(1)
    expect([...found('homes.grants_changed'), ...found('homes.tombstone_reconciliation')].every((f) => f.severity === 'info')).toBe(true)
  })
  it('future-dated records raise a clock finding that admits it cannot see the peer\'s clock', async () => {
    peer('p1', 'Alpha', { last_seen_at: ms(2 * DAY) })
    await cycle()
    const f = found('homes.clock_inconsistent')
    expect(f).toHaveLength(1)
    expect(f[0].uncertainty.join(' ')).toMatch(/other Home/)
  })
  it('a recent playback issue reported by a peer is shown with the reported code only', async () => {
    peer('p1', 'Alpha', { last_playback_issue_at: iso(-HOUR), last_playback_issue_mode: 'direct', last_playback_issue_code: 'source_gone', last_playback_issue_message: 'see https://a.invalid/x' })
    peer('p2', 'Beta', { last_playback_issue_at: iso(-20 * DAY), last_playback_issue_code: 'old' })
    await cycle()
    const f = found('playback.peer_issue')
    expect(f.map((x) => x.subjectId)).toEqual(['p1'])
    expect(f[0].explanation).not.toContain('a.invalid')
  })
})

describe('unknown is never healthy', () => {
  it('a failing peers probe keeps an existing finding, marks it unverified and does not resolve it', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'timeout', last_sync_at: ms(-DAY) })
    await cycle()
    expect(found('homes.peer_unreachable')).toHaveLength(1)
    // The error clears in the data, but the next cycle's probe fails: nothing may be concluded.
    raw().prepare("UPDATE nodes SET last_sync_error_code = NULL WHERE id = 'p1'").run()
    clock = new Date(clock.getTime() + 10 * 60_000)
    const failing = { id: 'peers', heavy: false, run: (c: AdminContext) => ({ probe: 'peers', status: 'failed' as const, observedAt: c.now().toISOString(), durationMs: 1, facts: {}, errorCode: 'probe_error' }) }
    await runHealthCycle(ctx, { trigger: 'manual', probes: [failing as never, playbackProbe], only: ONLY })
    const f = found('homes.peer_unreachable')
    expect(f).toHaveLength(1)
    expect(f[0].status).not.toBe('resolved')
  })
  it('a finding resolves only after a later healthy observation', async () => {
    peer('p1', 'Alpha', { last_sync_error_at: iso(-60_000), last_sync_error_code: 'timeout', last_sync_at: ms(-DAY) })
    await cycle()
    raw().prepare("UPDATE nodes SET last_sync_at = ? WHERE id = 'p1'").run(ms(0))
    clock = new Date(clock.getTime() + 10 * 60_000)
    await cycle()
    expect(found('homes.peer_unreachable')[0].status).toBe('resolved')
  })
})

describe('determinism', () => {
  it('identical facts produce identical findings, in the same order', async () => {
    for (let i = 0; i < 4; i++) peer(`p${i}`, `Home ${i}`, { last_sync_error_at: iso(-60_000), last_sync_error_code: i % 2 ? 'timeout' : 'auth_failed', last_sync_at: ms(-DAY) })
    const run = async () => { const out = await runProbes(ctx, [peersProbe, playbackProbe]); const input = { probes: out, settings: DEFAULT_ADMIN_SETTINGS, now: clock }; return PEER_RULES.flatMap((r) => r.evaluate(input as never)) }
    const a = await run(), b = await run()
    expect(canonical(a)).toBe(canonical(b))
    expect(a.length).toBeGreaterThan(0)
  })
  it('the diagnostics sources do not depend on the intelligence layer, so enabling it cannot change a finding', async () => {
    const { readFileSync } = await import('fs')
    for (const f of ['probesPeers.ts', 'rulesPeers.ts']) {
      const src = readFileSync(`${process.cwd()}/src/services/admin/${f}`, 'utf8')
      expect(src).not.toMatch(/from '\.\.\/intel|from '\.\.\/\.\.\/services\/intel|settings\.intelligence|intelligenceEnabled/)
    }
  })
})

// ---- playback ---------------------------------------------------------------------------------------------------------

async function anyLibrary() { return db.get<{ id: string }>(sql`SELECT id FROM libraries LIMIT 1`)?.id ?? await createLocalLibrary(db, nodeId, 'Any', `${dir}/any`) }
async function libFile(id: string, o: { missing?: boolean; v?: string | null; a?: string | null; c?: string | null; probed?: number | null; status?: string | null } = {}) {
  let lib = db.get<{ id: string }>(sql`SELECT id FROM libraries WHERE name = 'PB'`)?.id
  if (!lib) lib = await createLocalLibrary(db, nodeId, 'PB', `${dir}/pb`)
  const item = seedItems(db, [{ library: lib, title: `T ${id}` }])[0]
  const now = iso(0)
  insert('media_versions', { id: `v-${id}`, media_item_id: item, video_codec: o.v === undefined ? 'h264' : o.v, audio_codec: o.a === undefined ? 'aac' : o.a, container: o.c === undefined ? 'mp4' : o.c, created_at: now, updated_at: now })
  insert('media_files', { id: `f-${id}`, node_id: nodeId, library_id: lib, media_item_id: item, media_version_id: `v-${id}`, path: `${dir}/pb/${id}.mp4`, filename: `${id}.mp4`, extension: 'mp4', discovered_at: now, updated_at: now, missing_at: o.missing ? ms(-HOUR) : null, probed_at: o.probed === undefined ? ms(-DAY) : o.probed, probe_status: o.status === undefined ? 'ok' : o.status })
  return { item, version: `v-${id}`, file: `f-${id}` }
}
async function session(id: string, ref: { item: string; version: string; file: string }, state: string, node = nodeId) {
  const user = db.get<{ id: string }>(sql`SELECT id FROM users LIMIT 1`)!.id
  insert('playback_sessions', { id, user_id: user, node_id: node, media_item_id: ref.item, media_version_id: ref.version, media_file_id: ref.file, state, started_at: iso(-HOUR), updated_at: iso(-HOUR) })
}

describe('playback evidence', () => {
  beforeEach(() => { db.run(sql`DELETE FROM libraries WHERE name = 'PB'`) })
  it('counts session errors and ties them to a missing file only when the record proves it', async () => {
    const a = await libFile('a', { missing: true }), b = await libFile('b'), c = await libFile('c')
    await session('s1', a, 'error'); await session('s2', b, 'error'); await session('s3', c, 'stopped')
    const out = await runProbes(ctx, [playbackProbe])
    expect(out.playback.facts.sessions24h).toMatchObject({ total: 3, errors: 2, errorsFileMissing: 1 })
    await cycle()
    const f = found('playback.session_errors')
    expect(f).toHaveLength(1)
    expect(f[0].explanation).toMatch(/currently flagged missing/)
    expect(f[0].explanation).toMatch(/did not record why/)
    expect(f[0].facts).toMatchObject({ unexplained: 1 })
  })
  it('does not claim a cause for errors it cannot explain', async () => {
    const a = await libFile('a'); await session('s1', a, 'error')
    await cycle()
    const f = found('playback.session_errors')[0]
    expect(f.explanation).not.toMatch(/currently flagged missing|because/)
    expect(f.uncertainty.join(' ')).toMatch(/not the reason/)
  })
  it('no sessions is no finding, and old sessions are outside the window', async () => {
    const a = await libFile('a'); await session('s1', a, 'error')
    raw().prepare("UPDATE playback_sessions SET started_at = ?").run(iso(-3 * DAY))
    await cycle()
    expect(found('playback.session_errors')).toEqual([])
  })
  it('census compares versions with the default browser profile and labels itself an estimate', async () => {
    await libFile('a'); await libFile('b', { v: 'hevc' }); await libFile('c', { c: 'mkv', a: 'dts' }); await libFile('d', { v: null })
    const out = await runProbes(ctx, [playbackProbe])
    expect(out.playback.facts.census).toMatchObject({ versions: 4, direct: 1, convert: 2, unknown: 1 })
    await cycle()
    const f = found('playback.conversion_expected')
    expect(f).toHaveLength(1)
    expect(f[0].explanation).toMatch(/estimate/)
    expect(f[0].uncertainty.join(' ')).toMatch(/real devices were not queried/)
  })
  it('files never analysed and files with an incomplete analysis are counted separately and honestly', async () => {
    await libFile('a', { probed: null, status: null }); await libFile('b', { status: 'failed' }); await libFile('c', { probed: null, status: null, missing: true })
    const out = await runProbes(ctx, [playbackProbe])
    expect(out.playback.facts.census).toMatchObject({ notProbed: 1, probeFailed: 1 })
    await cycle()
    expect(found('playback.files_unchecked')).toHaveLength(1)
  })
  it('device sessions ended for refresh reuse are reported without claiming theft', async () => {
    const user = db.get<{ id: string }>(sql`SELECT id FROM users LIMIT 1`)!.id
    const mk = (i: number, reason: string | null, revoked: number | null) => insert('device_sessions', { id: `d${i}`, user_id: user, device_name: 'x', platform: 'web', access_hash: `ah${i}`, access_expires_at: ms(HOUR), refresh_hash: `rh${i}`, refresh_expires_at: ms(DAY), absolute_expires_at: ms(30 * DAY), created_at: ms(-DAY), last_seen_at: ms(-HOUR), revoked_at: revoked, revoked_reason: reason })
    mk(1, 'refresh_replay', ms(-HOUR)); mk(2, 'user_signout', ms(-HOUR)); mk(3, null, null)
    await cycle()
    const f = found('playback.session_replay')
    expect(f).toHaveLength(1)
    expect(f[0].facts).toMatchObject({ revokedForReplay7d: 1, revokedAny7d: 2 })
    expect(f[0].uncertainty.join(' ')).toMatch(/innocent/)
  })
  it('conversion limits are reported from the in-process counters, with their reset caveat', () => {
    const rule = PEER_RULES.find((r) => r.id === 'playback.conversion_limit')!
    const base = { observedAt: clock.toISOString(), probe: 'playback', status: 'ok', durationMs: 1 }
    const mk = (facts: Record<string, unknown>) => rule.evaluate({ probes: { playback: { ...base, facts } as never }, settings: DEFAULT_ADMIN_SETTINGS, now: clock })
    expect(mk({ conversion: { rejectedBusy: 0, rejectedPerUser: 0, max: 2, perUserMax: 1, active: 0, uptimeSec: 7200 } })).toEqual([])
    const f = mk({ conversion: { rejectedBusy: 3, rejectedPerUser: 1, max: 2, perUserMax: 1, active: 2, uptimeSec: 7200 } })
    expect(f).toHaveLength(1)
    expect(f[0].explanation).toMatch(/reset when Helix restarts/)
    expect(f[0].facts).toMatchObject({ rejectedBusy: 3, rejectedPerUser: 1 })
  })
})

describe('diagnostic redaction', () => {
  it('removes addresses, authorization values, key=value secrets and long tokens, keeps the shape', () => {
    const s = redactDiagnostic('request to https://host.invalid/a?b=c failed; Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123; password=hunter2; id 0123456789abcdef0123456789abcdef')
    expect(s).not.toMatch(/host\.invalid|abcdefghijkl|hunter2|0123456789abcdef0123/)
    expect(s).toContain('failed')
  })
  it('bounds the length and strips control characters', () => {
    expect(redactDiagnostic('a'.repeat(500), 50).length).toBeLessThanOrEqual(50)
    expect(redactDiagnostic('x\u0000y\nz')).toBe('x y z')
  })
})
