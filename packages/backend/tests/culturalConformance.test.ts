import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { createHash } from 'crypto'
import {
  activate, acknowledge, advanceAnchor, availability, buildView, newState, readPackagePath, rollback, ContractError,
  type ConsumerState, type LedgerAnchor, type VerifiedPackage,
} from '../src/services/cultural/contract'
import { PINNED_FIXTURE_HASHES } from '../src/services/cultural/provenance'

/**
 * External conformance: the exact Aravien fixture sets frozen at contract revision 50428f0, read from a local copy
 * (HELIX_CULTURAL_FIXTURES_DIR = the `packages/publication/fixtures` folder of that revision). The fixtures are not
 * redistributed in this repository; every file used is pinned by SHA-256 before it is trusted. Without the folder this
 * suite reports itself skipped and the release gate `cultural_contract_conformance` is NOT_RUN, never PASS.
 */
const ROOT = process.env.HELIX_CULTURAL_FIXTURES_DIR ? resolve(process.env.HELIX_CULTURAL_FIXTURES_DIR) : ''
const present = !!ROOT && existsSync(join(ROOT, 'cultural-package-v1'))
const V1 = join(ROOT, 'cultural-package-v1')
const EXT = join(ROOT, 'cultural-package-v1-extension-001')
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

function load(dir: string, rel: string) {
  try { return { files: readPackagePath(join(dir, rel)) } } catch (e) {
    if (e instanceof ContractError) return { code: e.code }
    throw e
  }
}

describe.skipIf(!present)('aravien.cultural-package v1 conformance (frozen fixtures 50428f0)', () => {
  it('every fixture checksum list matches its pinned hash and every listed file matches the list', () => {
    for (const [rel, want] of Object.entries(PINNED_FIXTURE_HASHES)) expect(sha(join(ROOT, rel)), rel).toBe(want)
    for (const set of [V1, EXT]) {
      for (const line of readFileSync(join(set, 'checksums.sha256'), 'utf8').trim().split('\n')) {
        const [h, p] = line.split(/\s+/)
        expect(sha(join(set, p)), p).toBe(h)
      }
    }
  })

  for (const [label, dir] of [['qualified', V1], ['extension-001', EXT]] as const) {
    it(`${label}: every negative case is refused with exactly its expected first code`, () => {
      const spec = json(join(dir, 'negative', 'expected.json'))
      const trust = json(join(dir, spec.trustRoot))
      expect(spec.cases.length).toBe(label === 'qualified' ? 32 : 10)
      for (const c of spec.cases) {
        const l = load(dir, c.path)
        const code = l.code ?? (() => {
          const r = activate(newState(trust.publisherId, trust.packageId), l.files!, { trustRoot: trust, now: new Date(spec.now), environment: 'development' })
          return r.ok ? 'ACCEPTED' : r.problems[0].code
        })()
        expect(code, c.name).toBe(c.expect)
      }
      for (const c of spec.positive ?? []) {
        const l = load(dir, c.path)
        const r = activate(newState(trust.publisherId, trust.packageId), l.files!, { trustRoot: trust, now: new Date(spec.now), environment: 'development' })
        expect(r.ok ? 'ACCEPTED' : r.problems[0].code, c.name).toBe(c.expect)
        // the unknown descriptive field is dropped, never kept
        for (const w of r.pkg!.sets.works) for (const k of Object.keys(w)) expect(['id', 'workType', 'title', 'originalTitle', 'primaryLanguage', 'year', 'countryOrRegionText', 'summary', 'meta']).toContain(k)
      }
    })
  }

  it('consumer sequences produce exactly the expected outcome at every step', () => {
    const seq = json(join(V1, 'consumer-sequences.json'))
    for (const s of seq.sequences) {
      let st = newState(seq.publisherId, seq.packageId)
      const trust = json(join(V1, s.trust))
      for (const step of s.steps) {
        const r = activate(st, readPackagePath(join(V1, step.package)), { trustRoot: trust, now: new Date(seq.now), environment: 'development' })
        expect(r.ok ? 'ACCEPTED' : r.problems[0].code, `${s.name} ${step.package}`).toBe(step.expect)
        st = r.state
      }
    }
  })

  it('recovery sequences: restore, lost anchor, replay after restore, rollback, skipped generations, rotation', () => {
    const seq = json(join(EXT, 'recovery-sequences.json'))
    for (const s of seq.sequences) {
      let st: ConsumerState = newState(seq.publisherId, seq.packageId)
      let anchor: LedgerAnchor | undefined
      const snaps = new Map<string, ConsumerState>()
      const pkgs = new Map<number, VerifiedPackage>()
      for (const step of s.steps) {
        const now = new Date(seq.now)
        if (step.op === 'import') {
          const trust = json(join(EXT, step.trust))
          const r = activate(st, readPackagePath(join(EXT, step.package)), { trustRoot: trust, now, environment: 'development' })
          expect(r.ok ? 'ACCEPTED' : r.problems[0].code, `${s.name} import ${step.package}`).toBe(step.expect)
          if (r.ok) { st = r.state; pkgs.set(r.pkg!.manifest.generation, r.pkg!); anchor = advanceAnchor(anchor, st) }
        } else if (step.op === 'snapshot') snaps.set(step.name, structuredClone(st))
        else if (step.op === 'restore') st = structuredClone(snaps.get(step.name)!)
        else if (step.op === 'lose-anchor') anchor = undefined
        else if (step.op === 'rollback') st = rollback(st, step.generation)
        else if (step.op === 'view') {
          const trust = json(join(EXT, step.trust))
          const viewed = activate(newState(seq.publisherId, seq.packageId), readPackagePath(join(EXT, step.package)), { trustRoot: trust, now, environment: 'development' }).pkg
            ?? pkgs.get(st.activeGeneration)!
          const m = viewed.manifest
          const a = availability(st, { anchor, active: { generation: st.activeGeneration, publishedAt: m.publishedAt, expiresAt: m.expiresAt }, now })
          expect(a.status, `${s.name} view`).toBe(step.expectStatus)
          if (a.status === 'AVAILABLE') {
            const v = buildView(viewed, st)
            for (const id of step.expectAbsentWorks ?? []) expect(v.records.works.some((w) => w.id === id), `${s.name} ${id}`).toBe(false)
            for (const f of step.expectAbsentFields ?? []) {
              const rec = Object.values(v.records).flat().find((r) => r.id === f.id)
              expect(rec?.[f.field], `${s.name} ${f.id}.${f.field}`).toBeUndefined()
            }
          }
        }
      }
    }
  })

  it('acknowledgement is required before a LEGAL/RIGHTS/SUPPRESSION reinstatement shows content', () => {
    const trust = json(join(V1, 'trust-root.json'))
    let st = newState(trust.publisherId, trust.packageId)
    for (const g of ['g1', 'g2', 'g3', 'g4']) st = activate(st, readPackagePath(join(V1, 'generations', g)), { trustRoot: trust, now: new Date('2027-02-01T00:00:00Z'), environment: 'development' }).state
    expect(st.activeGeneration).toBe(4)
    const reins = Object.values(st.ledger.reinstatements)
    expect(reins.length).toBeGreaterThan(0)
    const g4 = activate(newState(trust.publisherId, trust.packageId), readPackagePath(join(V1, 'generations', 'g4')), { trustRoot: trust, now: new Date('2027-02-01T00:00:00Z'), environment: 'development' }).pkg!
    const before = buildView(g4, st)
    let after = st
    for (const r of reins) after = acknowledge(after, r.id)
    const v2 = buildView(g4, after)
    // the withheld subject is read from the fixtures at run time; no Aravien identifier is written into this repository
    const suppressed = before.withheldAwaitingAck.map((x) => x.id).find((id) => g4.sets.works.some((w) => w.id === id))
    expect(suppressed).toBeTruthy()
    expect(before.records.works.some((w) => w.id === suppressed)).toBe(false)
    expect(v2.withheldAwaitingAck.length).toBe(0)
    expect(v2.records.works.some((w) => w.id === suppressed)).toBe(true)
  })

  it('a production consumer refuses every development fixture and development trust root', () => {
    const trust = json(join(V1, 'trust-root.json'))
    for (const g of ['g1', 'g2', 'g3', 'g4', 'g5']) {
      const r = activate(newState(trust.publisherId, trust.packageId), readPackagePath(join(V1, 'generations', g)), { trustRoot: trust, now: new Date('2027-02-01T00:00:00Z'), environment: 'production' })
      expect(r.ok).toBe(false)
      expect(['PROFILE_NOT_ALLOWED', 'TRUST_ROOT_INVALID']).toContain(r.problems[0].code)
    }
  })
})
