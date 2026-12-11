/**
 * Wave IX: the administration layer must not depend on intelligence. With intelligence disabled the whole layer works, and identical facts
 * produce identical findings whether intelligence is disabled or enabled. Only the dedicated `intelligence.*` rules look at intelligence.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { sql } from 'drizzle-orm'
import { createTestApp, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle } from '../src/services/admin/engine'
import { PROBES, RULES } from '../src/services/admin/registry'
import { listFindings } from '../src/services/admin/ledger'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { writeSettings } from '../src/services/intel/settings'

let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string
beforeAll(async () => { const h = await createTestApp('adminintelparity'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie })
afterAll(async () => { getIntelRuntime(db).stop(); await app.close(); rmSync(dir, { recursive: true, force: true }) })

const clock = new Date('2026-12-12T10:00:00.000Z')
async function cycle() {
  db.run(sql`DELETE FROM admin_findings`); db.run(sql`DELETE FROM admin_rule_state`); db.run(sql`DELETE FROM admin_job_runs`)
  await runHealthCycle(makeContext(db, dir, nodeId, { now: () => clock, uptimeSec: () => 3600, busy: () => false }), { trigger: 'manual' })
  return listFindings(db, { status: 'unresolved', limit: 500 }).findings
}
// What a person is shown, without volatile identifiers.
const shown = (fs: Awaited<ReturnType<typeof cycle>>) => fs.map((f) => ({ rule: f.ruleId, severity: f.severity, subject: `${f.subjectKind}:${f.subjectId}`, title: f.title, explanation: f.explanation, facts: f.facts, remedies: f.remedies.map((r) => r.actionId ?? r.label), uncertainty: f.uncertainty })).sort((a, b) => (a.rule + a.subject).localeCompare(b.rule + b.subject))

describe('administration does not depend on intelligence', () => {
  it('only the dedicated intelligence rules depend on the intelligence probe', () => {
    for (const r of RULES) if (r.probes.includes('intelligence')) expect(r.id.startsWith('intelligence.'), r.id).toBe(true)
    expect(PROBES.filter((p) => p.id === 'intelligence')).toHaveLength(1)
  })

  it('identical facts give identical findings with intelligence disabled and enabled; only intelligence findings may differ', async () => {
    const lib = await createLocalLibrary(db, nodeId, 'Films', `${dir}/lib-films`)
    const ids = seedItems(db, Array.from({ length: 600 }, (_, i) => ({ library: lib, title: `Item ${i}` })))
    const t = clock.getTime() - 30 * 3600_000
    for (const id of ids) db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, created_at, updated_at) VALUES (${crypto.randomUUID()}, ${id}, 'pending', 0, 3, ${t}, ${t})`)

    writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure(); getIntelRuntime(db).stop()
    const off = shown(await cycle())
    expect(off.length).toBeGreaterThan(0)
    expect(off.some((f) => f.rule.startsWith('intelligence.'))).toBe(false)

    writeSettings(db, { enabled: true, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure(); getIntelRuntime(db).stop()
    const on = shown(await cycle())

    const nonIntel = (l: typeof off) => l.filter((f) => !f.rule.startsWith('intelligence.'))
    expect(nonIntel(on)).toEqual(nonIntel(off))
    // Enabling intelligence without a model is reported plainly by its own rule, and by nothing else.
    expect(on.filter((f) => f.rule.startsWith('intelligence.')).every((f) => f.severity !== 'action')).toBe(true)
  })

  it('every admin route answers with intelligence disabled', async () => {
    writeSettings(db, { enabled: false, embedding: null, semanticWeight: 1 }); getIntelRuntime(db).reconfigure(); getIntelRuntime(db).stop()
    for (const url of ['/api/v1/admin/health/summary', '/api/v1/admin/health/findings', '/api/v1/admin/actions/registry', '/api/v1/admin/schedules', '/api/v1/admin/digests', '/api/v1/admin/governor', '/api/v1/admin/backups']) {
      const r = await app.inject({ method: 'GET', url, headers: { cookie: adminCookie } })
      expect(r.statusCode, url).toBe(200)
    }
  })
})
