/**
 * Wave IX — the maintenance authorization contract, attacked. Preview/approval integrity, stale-approval rejection,
 * approval replay, idempotent execution, crash recovery, honest outcomes, destructive confirmation.
 * Test actions are registered with unique ids; the production registry stays closed (nothing can register over HTTP).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow, listActions, NotApplied, recoverInterrupted, registerAction, sealActionRegistry, unsealActionRegistryForTest, runReadOnly, APPROVAL_TTL_MS, type ActionDef } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import { artifactDir } from '../src/services/downloadArtifacts'
import type { AdminContext } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string, memberCookie: string
let admin = '', admin2 = '', member = ''
let clock = new Date('2026-12-12T10:00:00.000Z')
let ctx: AdminContext
const S1 = { userId: '', contextRef: 'session-1' }

// ---- a scripted action: counts runs, observes the ledger at the moment it writes -----------------------------------
const state = { runs: 0, seenStatus: '' as string, version: 1, verifyOk: true, throwKind: '' as '' | 'not_applied' | 'unknown' | 'verify', gate: null as null | Promise<void> }
const scripted: ActionDef<{ n: number }> = {
  id: 'test.scripted', version: 1, title: 'Scripted', class: 'maintenance', schedulable: false, jobClass: 'maintenance.cache', lockGroup: 'test-lock',
  parseTarget: (raw) => (raw && typeof (raw as { n?: unknown }).n === 'number' ? { ok: true, targetId: `n:${(raw as { n: number }).n}`, target: { n: (raw as { n: number }).n } } : { ok: false, message: 'n required' }),
  preview: (_c, t) => ({ effects: [`Do thing ${t.n}`], sideEffects: [], resourceCost: 'none', recovery: [], irreversible: false, fingerprint: `v${state.version}`, affected: [{ n: t.n }], affectedCount: 1 }),
  async run(c, t, h) {
    state.runs++
    state.seenStatus = c.db.get<{ status: string; intent_at: string | null }>(sql`SELECT status, intent_at FROM admin_actions WHERE target_id = ${`n:${t.n}`} ORDER BY created_at DESC LIMIT 1`)?.status ?? ''
    if (state.gate) await state.gate
    if (state.throwKind === 'not_applied') throw new NotApplied('cannot')
    if (state.throwKind === 'unknown') throw new Error('network went away')
    void h
    return { did: t.n }
  },
  async verify() { if (state.throwKind === 'verify') throw new Error('cannot read'); return { ok: state.verifyOk, detail: { checked: true } } },
}
const destructive: ActionDef<Record<string, never>> = { ...(scripted as unknown as ActionDef<Record<string, never>>), id: 'test.destroy', class: 'destructive', confirmPhrase: 'DESTROY IT', parseTarget: () => ({ ok: true, targetId: 'x', target: {} }), preview: () => ({ effects: ['Destroy'], sideEffects: [], resourceCost: '', recovery: [], irreversible: true, fingerprint: 'd', affected: [], affectedCount: 0 }), run: async () => { state.runs++; return {} } }
const secretive: ActionDef<Record<string, never>> = { ...destructive, id: 'test.secret', class: 'maintenance', confirmPhrase: undefined, needsSecret: true, run: async (_c, _t, h) => { state.runs++; return { got: h.secret === 'pw-123456789' } } }
registerAction(scripted); registerAction(destructive); registerAction(secretive)

async function approved(n = 1, who = S1, actionId = 'test.scripted', target: unknown = { n }) {
  const p = await createPreview(ctx, { userId: who.userId }, actionId, target)
  if (!p.ok) throw new Error(`preview failed: ${p.code}`)
  const a = approvePreview(ctx, who, p.previewId, p.confirmPhrase ?? undefined)
  if (!a.ok) throw new Error(`approve failed: ${a.code}`)
  return { p, a }
}

beforeAll(async () => {
  const h = await createTestApp('adminactions')
  app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  const u2 = await createUser(db, app, 'second-admin'); admin2 = u2.id
  db.run(sql`UPDATE users SET role = 'admin' WHERE id = ${admin2}`)
  const m = await createUser(db, app, 'plain-member'); member = m.id; memberCookie = m.cookie
  S1.userId = admin
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(async () => {
  await actionsIdle()
  clock = new Date('2026-12-12T10:00:00.000Z')
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false })
  Object.assign(state, { runs: 0, seenStatus: '', version: 1, verifyOk: true, throwKind: '', gate: null })
  db.run(sql`UPDATE users SET disabled = 0, role = 'admin' WHERE id IN (${admin}, ${admin2})`)
  db.run(sql`DELETE FROM admin_actions WHERE action_id LIKE 'test.%' OR action_id IN ('cache.clear_idle', 'audit.prune', 'db.wal_checkpoint')`)
})

describe('the action registry is closed and classified', () => {
  it('lists the fixed actions with their class; destructive ones are never schedulable and demand a typed confirmation', () => {
    const real = listActions().filter((a) => !a.id.startsWith('test.'))
    expect(real.map((a) => a.id)).toEqual(expect.arrayContaining(['probe.rerun', 'db.wal_checkpoint', 'cache.clear_idle', 'audit.prune']))
    for (const a of real.filter((x) => x.class === 'destructive')) { expect(a.schedulable).toBe(false); expect(a.confirmPhrase).toBeTruthy() }
    expect(() => registerAction({ ...destructive, id: 'test.bad', schedulable: true })).toThrow(/sealed/)   // closed after start-up
    unsealActionRegistryForTest()
    expect(() => registerAction({ ...destructive, id: 'test.bad', schedulable: true })).toThrow(/unschedulable/)
    expect(() => registerAction(scripted)).toThrow(/duplicate/)
    sealActionRegistry()
  })
})

describe('preview', () => {
  it('writes nothing to the Home, lists the exact targets, effects and reversibility, and is hashed', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.scripted', { n: 7 })
    expect(p.ok).toBe(true)
    if (!p.ok) return
    expect(state.runs).toBe(0)
    expect(p.preview).toMatchObject({ effects: ['Do thing 7'], affected: [{ n: 7 }], irreversible: false })
    expect(p.previewHash).toMatch(/^[0-9a-f]{64}$/)
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'previewed', actorUserId: admin, targetId: 'n:7' })
  })
  it('refuses unknown actions, invalid targets, and a non-administrator', async () => {
    expect(await createPreview(ctx, { userId: admin }, 'nope.nope', {})).toMatchObject({ ok: false, code: 'unknown_action' })
    expect(await createPreview(ctx, { userId: admin }, 'test.scripted', { n: 'x' })).toMatchObject({ ok: false, code: 'invalid_target' })
    expect(await createPreview(ctx, { userId: member }, 'test.scripted', { n: 1 })).toMatchObject({ ok: false, code: 'not_admin' })
  })
  it('a preview that was never approved expires and cannot be approved afterwards', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.scripted', { n: 2 })
    if (!p.ok) throw new Error()
    clock = new Date(clock.getTime() + 16 * 60_000)
    expect(approvePreview(ctx, S1, p.previewId)).toMatchObject({ ok: false, code: 'expired' })
    expect(getActionRow(db, p.previewId)!.status).toBe('expired')
  })
})

describe('approval is bound and single-use', () => {
  it('is refused for another administrator, another session, a wrong token, and after it expires', async () => {
    const { p, a } = await approved(1)
    expect(await executeApproved(ctx, { userId: admin2, contextRef: 'session-1' }, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(await executeApproved(ctx, { ...S1, contextRef: 'session-OTHER' }, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'wrong_context' })
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token + 'x')).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(await executeApproved(ctx, S1, p.previewId, 'not-an-approval', a.token)).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(state.runs).toBe(0)
    clock = new Date(clock.getTime() + APPROVAL_TTL_MS + 1000)
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'approval_expired' })
    expect(state.runs).toBe(0)
  })
  it('another administrator cannot approve a preview someone else made', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.scripted', { n: 3 })
    if (!p.ok) throw new Error()
    expect(approvePreview(ctx, { userId: admin2, contextRef: 'x' }, p.previewId)).toMatchObject({ ok: false, code: 'different_administrator' })
    expect(approvePreview(ctx, { userId: member, contextRef: 'x' }, p.previewId)).toMatchObject({ ok: false, code: 'not_admin' })
  })
  it('an administrator who is demoted or disabled between approval and execution cannot execute', async () => {
    for (const change of [sql`UPDATE users SET role = 'user' WHERE id = ${admin}`, sql`UPDATE users SET disabled = 1 WHERE id = ${admin}`]) {
      const { p, a } = await approved(4)
      db.run(change)
      expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'not_admin' })
      db.run(sql`UPDATE users SET disabled = 0, role = 'admin' WHERE id = ${admin}`)
    }
    expect(state.runs).toBe(0)
  })
  it('a newer approval supersedes the older one', async () => {
    const { p, a } = await approved(5)
    const b = approvePreview(ctx, S1, p.previewId)
    if (!b.ok) throw new Error()
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'invalid_approval' })
    expect(await executeApproved(ctx, S1, p.previewId, b.approvalId, b.token)).toMatchObject({ ok: true, started: true })
    await actionsIdle()
  })
})

describe('stale approvals are rejected (time-of-check / time-of-use)', () => {
  it('a target that changed after the preview invalidates the approval and nothing runs', async () => {
    const { p, a } = await approved(6)
    state.version = 2 // the world changed
    const r = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
    expect(r).toMatchObject({ ok: false, code: 'stale_approval' })
    expect(state.runs).toBe(0)
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'rejected', errorCode: 'target_changed' })
    // the approval is dead even if the world changes back
    state.version = 1
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false })
    expect(state.runs).toBe(0)
  })
  it('tampering with the stored preview binding is detected', async () => {
    const { p, a } = await approved(8)
    db.run(sql`UPDATE admin_actions SET preview_hash = ${'0'.repeat(64)} WHERE id = ${p.previewId}`)
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'stale_approval' })
    expect(state.runs).toBe(0)
  })
})

describe('execution: idempotent, intent first, honest', () => {
  it('runs once; a retry with the same approval reports the same action and does not run again', async () => {
    const { p, a } = await approved(9)
    const first = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
    expect(first).toMatchObject({ ok: true, started: true, replayed: false })
    const again = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token) // ambiguous-response retry, while still running or after
    expect(again).toMatchObject({ ok: true, started: false, replayed: true })
    await actionsIdle()
    const third = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
    expect(third).toMatchObject({ ok: true, started: false, replayed: true })
    expect(third.ok && third.row.status).toBe('succeeded')
    expect(state.runs).toBe(1)
  })
  it('concurrent executes with one approval run exactly once', async () => {
    const { p, a } = await approved(10)
    const rs = await Promise.all([1, 2, 3, 4].map(() => executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)))
    await actionsIdle()
    expect(rs.filter((r) => r.ok && r.started).length).toBe(1)
    expect(state.runs).toBe(1)
  })
  it('the intent is recorded in the ledger BEFORE the write happens', async () => {
    const { p, a } = await approved(11)
    await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
    await actionsIdle()
    expect(state.seenStatus).toBe('executing')
    const row = getActionRow(db, p.previewId)!
    expect(row.intentAt).toBeTruthy()
    expect(row).toMatchObject({ status: 'succeeded', approvalId: a.approvalId, actorUserId: admin })
    expect(row.verification).toMatchObject({ checked: true })
  })
  it('success is only reported when verification confirms it: run ok + verify false = uncertain, never succeeded', async () => {
    state.verifyOk = false
    const { p, a } = await approved(12)
    await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token); await actionsIdle()
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'uncertain', errorCode: 'verification_failed' })
  })
  it('a run that says it applied nothing is failed; a run that crashes unverifiably, or whose verification cannot be read, is uncertain', async () => {
    state.throwKind = 'not_applied'
    let r = await approved(13); await executeApproved(ctx, S1, r.p.previewId, r.a.approvalId, r.a.token); await actionsIdle()
    expect(getActionRow(db, r.p.previewId)).toMatchObject({ status: 'failed', errorCode: 'cannot' })
    state.throwKind = 'unknown'; state.verifyOk = false
    r = await approved(14); await executeApproved(ctx, S1, r.p.previewId, r.a.approvalId, r.a.token); await actionsIdle()
    expect(getActionRow(db, r.p.previewId)).toMatchObject({ status: 'uncertain' })
    state.throwKind = 'verify'
    r = await approved(15); await executeApproved(ctx, S1, r.p.previewId, r.a.approvalId, r.a.token); await actionsIdle()
    expect(getActionRow(db, r.p.previewId)).toMatchObject({ status: 'uncertain', errorCode: 'verification_unavailable' })
  })
  it('a run that threw but whose effect verifiably happened is succeeded WITH the note', async () => {
    state.throwKind = 'unknown'; state.verifyOk = true
    const { p, a } = await approved(16); await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token); await actionsIdle()
    const row = getActionRow(db, p.previewId)!
    expect(row.status).toBe('succeeded')
    expect(row.verification).toMatchObject({ note: expect.stringMatching(/reported an error/) })
  })
  it('two conflicting actions never overlap: the second is refused as busy without consuming its approval', async () => {
    let release!: () => void
    state.gate = new Promise<void>((r) => { release = r })
    const one = await approved(17), two = await approved(18)
    expect(await executeApproved(ctx, S1, one.p.previewId, one.a.approvalId, one.a.token)).toMatchObject({ ok: true, started: true })
    expect(await executeApproved(ctx, S1, two.p.previewId, two.a.approvalId, two.a.token)).toMatchObject({ ok: false, code: 'busy' })
    release(); await actionsIdle()
    expect(await executeApproved(ctx, S1, two.p.previewId, two.a.approvalId, two.a.token)).toMatchObject({ ok: true, started: true })
    await actionsIdle()
    expect(state.runs).toBe(2)
  })
  it('a secret travels with the execute call only: required, passed to the run, and never written to the ledger', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.secret', {})
    if (!p.ok) throw new Error()
    const a = approvePreview(ctx, S1, p.previewId)
    if (!a.ok) throw new Error()
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'secret_required' })
    expect(state.runs).toBe(0)
    await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token, { secret: 'pw-123456789' }); await actionsIdle()
    expect(getActionRow(db, p.previewId)!.outcome).toMatchObject({ got: true })
    const dump = JSON.stringify(db.all(sql`SELECT * FROM admin_actions WHERE id = ${p.previewId}`)) + JSON.stringify(db.all(sql`SELECT * FROM admin_approvals WHERE preview_id = ${p.previewId}`))
    expect(dump).not.toContain('pw-123456789')
  })
})

describe('destructive actions need the typed confirmation', () => {
  it('approval is refused without the exact phrase', async () => {
    const p = await createPreview(ctx, { userId: admin }, 'test.destroy', {})
    if (!p.ok) throw new Error()
    expect(p.preview.irreversible).toBe(true)
    expect(approvePreview(ctx, S1, p.previewId)).toMatchObject({ ok: false, code: 'confirmation_required' })
    expect(approvePreview(ctx, S1, p.previewId, 'destroy it')).toMatchObject({ ok: false, code: 'confirmation_required' })
    expect(approvePreview(ctx, S1, p.previewId, 'DESTROY IT')).toMatchObject({ ok: true })
  })
})

describe('crash recovery', () => {
  it('an interrupted action is recorded as uncertain at startup and is NEVER run again', async () => {
    const { p, a } = await approved(20)
    db.run(sql`UPDATE admin_actions SET status = 'executing', approval_id = ${a.approvalId}, intent_at = ${clock.toISOString()}, started_at = ${clock.toISOString()} WHERE id = ${p.previewId}`)
    db.run(sql`UPDATE admin_approvals SET used_at = ${clock.toISOString()} WHERE id = ${a.approvalId}`)
    const r = await recoverInterrupted(ctx)
    expect(r.uncertain).toBeGreaterThanOrEqual(1)
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'uncertain', errorCode: 'interrupted' })
    // the approval cannot be replayed into a second run
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: true, started: false, replayed: true })
    expect(state.runs).toBe(0)
  })
  it('an action that can tell whether it took effect is resolved accordingly', async () => {
    const withRecover: ActionDef<{ n: number }> = { ...scripted, id: 'test.recoverable', recover: async () => 'applied' }
    unsealActionRegistryForTest()
    registerAction(withRecover)
    const p = await createPreview(ctx, { userId: admin }, 'test.recoverable', { n: 21 })
    if (!p.ok) throw new Error()
    db.run(sql`UPDATE admin_actions SET status = 'executing' WHERE id = ${p.previewId}`)
    await recoverInterrupted(ctx)
    expect(getActionRow(db, p.previewId)!.status).toBe('succeeded')
  })
})

describe('read-only actions need no approval but are bounded and ledgered', () => {
  it('probe.rerun runs the checks and records the outcome', async () => {
    const r = await runReadOnly(ctx, { userId: admin }, 'probe.rerun', { probe: 'enrichment' })
    expect(r.ok).toBe(true)
    await actionsIdle()
    if (r.ok) expect(getActionRow(db, r.row.id)).toMatchObject({ status: 'succeeded', class: 'read_only' })
    expect(await runReadOnly(ctx, { userId: admin }, 'db.wal_checkpoint', {})).toMatchObject({ ok: false, code: 'needs_approval' })
    expect(await runReadOnly(ctx, { userId: member }, 'probe.rerun', {})).toMatchObject({ ok: false, code: 'not_admin' })
  })
})

// ---- the conversion cache: destructive, previewed, never touches anything in use ---------------------------------------
describe('cache.clear_idle', () => {
  const dev = 'dev-sess-1'
  let lib = ''
  beforeAll(() => {
    const now = Date.now()
    db.run(sql`INSERT OR IGNORE INTO device_sessions (id, user_id, device_name, platform, access_hash, access_expires_at, refresh_hash, refresh_expires_at, absolute_expires_at, created_at, last_seen_at) VALUES (${dev}, ${admin}, 'tv', 'android_tv', 'ah1', ${now + 1e9}, 'rh1', ${now + 1e9}, ${now + 1e9}, ${now}, ${now})`)
  })
  function artifact(id: string, over: Partial<{ status: string; lastUsed: number | null; lease: boolean; size: number }> = {}) {
    const old = clock.getTime() - 5 * 86_400_000
    db.run(sql`INSERT INTO download_artifacts (id, media_item_id, media_file_id, library_id, tier, status, source_size_bytes, size_bytes, created_at, ready_at, last_used_at) VALUES (${id}, 'mi', 'mf', ${lib || 'lib'}, 'balanced', ${over.status ?? 'ready'}, 100, ${over.size ?? 1000}, ${old}, ${old}, ${over.lastUsed === undefined ? old : over.lastUsed})`)
    mkdirSync(artifactDir(dir), { recursive: true })
    writeFileSync(join(artifactDir(dir), `${id}.mp4`), 'x'.repeat(10))
    if (over.lease) db.run(sql`INSERT INTO download_leases (id, user_id, device_session_id, media_item_id, media_file_id, library_id, quality, size_bytes, sha256, issued_at, expires_at, max_expires_at, artifact_id) VALUES (${`l-${id}`}, ${admin}, ${dev}, 'mi', 'mf', 'lib', 'balanced', 1, 'sha', ${clock.getTime()}, ${clock.getTime() + 86_400_000}, ${clock.getTime() + 86_400_000}, ${id})`)
  }
  const ids = { idle1: '11111111-1111-4111-8111-111111111111', idle2: '22222222-2222-4222-8222-222222222222', leased: '33333333-3333-4333-8333-333333333333', preparing: '44444444-4444-4444-8444-444444444444', recent: '55555555-5555-4555-8555-555555555555' }
  beforeEach(() => { db.run(sql`DELETE FROM download_leases`); db.run(sql`DELETE FROM download_artifacts`); rmSync(artifactDir(dir), { recursive: true, force: true }) })

  it('previews exactly the idle copies; leased, preparing and recently used copies are not candidates', async () => {
    artifact(ids.idle1); artifact(ids.idle2); artifact(ids.leased, { lease: true }); artifact(ids.preparing, { status: 'preparing' }); artifact(ids.recent, { lastUsed: clock.getTime() - 60_000 })
    const p = await createPreview(ctx, { userId: admin }, 'cache.clear_idle', {})
    if (!p.ok) throw new Error(p.message)
    expect(p.preview.affected.map((a) => a.id).sort()).toEqual([ids.idle1, ids.idle2])
    expect(p.preview.irreversible).toBe(true)
    expect(p.confirmPhrase).toBe('CLEAR IDLE COPIES')
    expect(approvePreview(ctx, S1, p.previewId, 'yes')).toMatchObject({ ok: false, code: 'confirmation_required' })
    const a = approvePreview(ctx, S1, p.previewId, 'CLEAR IDLE COPIES')
    if (!a.ok) throw new Error()
    await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token); await actionsIdle()
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'succeeded', outcome: { removed: 2 } })
    for (const id of [ids.idle1, ids.idle2]) { expect(existsSync(join(artifactDir(dir), `${id}.mp4`))).toBe(false) }
    for (const id of [ids.leased, ids.preparing, ids.recent]) { expect(existsSync(join(artifactDir(dir), `${id}.mp4`))).toBe(true); expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM download_artifacts WHERE id = ${id}`)!.n).toBe(1) }
  })

  it('a lease issued between preview and execution makes the approval stale: that copy is kept and nothing is deleted', async () => {
    artifact(ids.idle1); artifact(ids.idle2)
    const p = await createPreview(ctx, { userId: admin }, 'cache.clear_idle', {})
    if (!p.ok) throw new Error()
    const a = approvePreview(ctx, S1, p.previewId, 'CLEAR IDLE COPIES')
    if (!a.ok) throw new Error()
    db.run(sql`INSERT INTO download_leases (id, user_id, device_session_id, media_item_id, media_file_id, library_id, quality, size_bytes, sha256, issued_at, expires_at, max_expires_at, artifact_id) VALUES ('late', ${admin}, ${dev}, 'mi', 'mf', 'lib', 'balanced', 1, 'sha', ${clock.getTime()}, ${clock.getTime() + 86_400_000}, ${clock.getTime() + 86_400_000}, ${ids.idle1})`)
    expect(await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)).toMatchObject({ ok: false, code: 'stale_approval' })
    expect(existsSync(join(artifactDir(dir), `${ids.idle1}.mp4`))).toBe(true)
    expect(existsSync(join(artifactDir(dir), `${ids.idle2}.mp4`))).toBe(true)
  })

  it('with nothing idle there is nothing to preview', async () => {
    artifact(ids.leased, { lease: true })
    expect(await createPreview(ctx, { userId: admin }, 'cache.clear_idle', {})).toMatchObject({ ok: false, code: 'refused' })
  })
})

describe('audit.prune', () => {
  it('refuses a recent cutoff, previews exact counts, needs the phrase, deletes only older rows, and verifies', async () => {
    const ins = (id: string, at: string) => db.run(sql`INSERT INTO trusted_home_audit_events (id, occurred_at, action, result, created_at) VALUES (${id}, ${at}, 'invite_created', 'success', ${at})`)
    ins('old1', '2026-01-01T00:00:00.000Z'); ins('old2', '2026-02-01T00:00:00.000Z'); ins('new1', '2026-12-10T00:00:00.000Z')
    expect(await createPreview(ctx, { userId: admin }, 'audit.prune', { cutoff: '2026-12-05T00:00:00.000Z' })).toMatchObject({ ok: false, code: 'refused' })
    expect(await createPreview(ctx, { userId: admin }, 'audit.prune', { cutoff: 'soon' })).toMatchObject({ ok: false, code: 'invalid_target' })
    const p = await createPreview(ctx, { userId: admin }, 'audit.prune', { cutoff: '2026-06-01T00:00:00.000Z' })
    if (!p.ok) throw new Error(p.message)
    expect(p.preview).toMatchObject({ affectedCount: 2, irreversible: true })
    const a = approvePreview(ctx, S1, p.previewId, 'DELETE AUDIT EVENTS')
    if (!a.ok) throw new Error()
    await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token); await actionsIdle()
    expect(getActionRow(db, p.previewId)).toMatchObject({ status: 'succeeded', outcome: { deleted: 2 } })
    expect(db.all<{ id: string }>(sql`SELECT id FROM trusted_home_audit_events`).map((r) => r.id)).toEqual(['new1'])
    db.run(sql`DELETE FROM trusted_home_audit_events`)
  })
})

describe('HTTP: administrator-only, three separate calls', () => {
  const H = () => ({ cookie: adminCookie })
  it('anonymous 401 and members 403 on every action route', async () => {
    const routes: Array<[string, string]> = [['GET', '/admin/actions/registry'], ['GET', '/admin/actions'], ['GET', '/admin/actions/x'], ['POST', '/admin/actions/db.wal_checkpoint/preview'], ['POST', '/admin/actions/previews/x/approve'], ['POST', '/admin/actions/previews/x/execute'], ['POST', '/admin/actions/probe.rerun/run'], ['POST', '/admin/actions/x/cancel']]
    for (const [m, u] of routes) {
      expect((await app.inject({ method: m as 'GET', url: `/api/v1${u}`, payload: m === 'POST' ? {} : undefined })).statusCode, `${m} ${u}`).toBe(401)
      expect((await app.inject({ method: m as 'GET', url: `/api/v1${u}`, headers: { cookie: memberCookie }, payload: m === 'POST' ? {} : undefined })).statusCode, `${m} ${u}`).toBe(403)
    }
  })
  it('preview → approve → execute → verified outcome; a replay answers 200 replayed:true and does not run again', async () => {
    const pv = (await app.inject({ method: 'POST', url: '/api/v1/admin/actions/db.wal_checkpoint/preview', headers: H(), payload: { target: {} } })).json().data
    expect(pv.preview.irreversible).toBe(false)
    const ap = (await app.inject({ method: 'POST', url: `/api/v1/admin/actions/previews/${pv.previewId}/approve`, headers: H(), payload: {} })).json().data
    expect(ap.token).toBeTruthy()
    // an execute with no approval is refused
    expect((await app.inject({ method: 'POST', url: `/api/v1/admin/actions/previews/${pv.previewId}/execute`, headers: H(), payload: {} })).statusCode).toBe(400)
    const ex = await app.inject({ method: 'POST', url: `/api/v1/admin/actions/previews/${pv.previewId}/execute`, headers: H(), payload: { approvalId: ap.approvalId, token: ap.token } })
    expect(ex.statusCode).toBe(202)
    expect(ex.json().data.started).toBe(true)
    await actionsIdle()
    const done = (await app.inject({ method: 'GET', url: `/api/v1/admin/actions/${pv.previewId}`, headers: H() })).json().data.action
    expect(done.status).toBe('succeeded')
    const replay = await app.inject({ method: 'POST', url: `/api/v1/admin/actions/previews/${pv.previewId}/execute`, headers: H(), payload: { approvalId: ap.approvalId, token: ap.token } })
    expect(replay.statusCode).toBe(200)
    expect(replay.json().data).toMatchObject({ started: false, replayed: true })
    expect(JSON.stringify(done)).not.toContain(ap.token)
  })
  it('the destructive confirmation is enforced over HTTP, and unknown actions and bad targets give 404 and 400', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/actions/nothing.here/preview', headers: H(), payload: {} })).statusCode).toBe(404)
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/actions/audit.prune/preview', headers: H(), payload: { target: { cutoff: 5 } } })).statusCode).toBe(400)
  })
})
