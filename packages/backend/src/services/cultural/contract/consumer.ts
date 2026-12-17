import * as C from './constants'
import { fail, problem, type Problem } from './errors'
import { canonical } from './json'
import { RECORDS } from './shapes'
import { REF_KEYS, blockedBy, verifyPackage, type Rec, type Sets, type VerifiedPackage, type Verdict, type VerifyOptions } from './verify'
import type { PackageFiles } from './io'

/**
 * Consumer state machine (§9 and the revocation contract). Pure functions over plain data: the Helix store persists the
 * result. The cumulative ledger only grows; rollback moves the active pointer only; every view is filtered through the
 * DURABLE ledger, so no rollback, restore or skipped generation can bring revoked content back.
 */
export interface ConsumerState {
  stateVersion: 1
  publisherId: string
  packageId: string
  highestSeenGeneration: number
  /** 0 = nothing active. */
  activeGeneration: number
  /** generation → manifest sha256 of every generation ever accepted. */
  seen: Record<string, string>
  retained: number[]
  ledger: { revocations: Record<string, Rec>; reinstatements: Record<string, Rec>; acknowledged: Record<string, true> }
}

export const newState = (publisherId: string, packageId: string): ConsumerState => ({
  stateVersion: 1, publisherId, packageId, highestSeenGeneration: 0, activeGeneration: 0, seen: {}, retained: [],
  ledger: { revocations: {}, reinstatements: {}, acknowledged: {} },
})

export function assertState(s: unknown): asserts s is ConsumerState {
  const o = s as ConsumerState
  const ok = !!o && o.stateVersion === 1 && typeof o.publisherId === 'string' && typeof o.packageId === 'string'
    && Number.isSafeInteger(o.highestSeenGeneration) && Number.isSafeInteger(o.activeGeneration) && o.activeGeneration >= 0
    && o.activeGeneration <= o.highestSeenGeneration && typeof o.seen === 'object' && Array.isArray(o.retained) && !!o.ledger
    && typeof o.ledger.revocations === 'object' && typeof o.ledger.reinstatements === 'object' && typeof o.ledger.acknowledged === 'object'
  if (!ok) fail('STATE_INVALID', 'cultural consumer state is malformed')
}

export interface Activation { ok: boolean; problems: Problem[]; state: ConsumerState; verdict: Verdict; pkg?: VerifiedPackage }

const same = (a: Rec, b: Rec) => canonical(a) === canonical(b)

/** Verify a package against trust AND this consumer's durable state. Returns the advanced state; never mutates input. */
export function activate(state: ConsumerState, files: PackageFiles, o: VerifyOptions): Activation {
  assertState(state)
  const verdict = verifyPackage(files, o)
  const no = (problems: Problem[]): Activation => ({ ok: false, problems, state, verdict })
  if (!verdict.ok || !verdict.pkg) return no(verdict.problems)
  const pkg = verdict.pkg
  const m = pkg.manifest
  if (m.producer.publisherId !== state.publisherId) return no([problem('PUBLISHER_MISMATCH', 'publisher differs from this state')])
  if (m.packageId !== state.packageId) return no([problem('PACKAGE_ID_MISMATCH', 'stream differs from this state')])
  const known = state.seen[String(m.generation)]
  if (known !== undefined && known !== pkg.manifestSha256) return no([problem('EQUIVOCATION', `a different generation ${m.generation} was already accepted`)])
  if (m.generation === state.highestSeenGeneration) return no([problem('REPLAY', `generation ${m.generation} was already accepted`)])
  if (m.generation < state.highestSeenGeneration) return no([problem('DOWNGRADE', `generation ${m.generation} is older than ${state.highestSeenGeneration}`)])
  if (m.previous) {
    const kp = state.seen[String(m.previous.generation)]
    if (kp !== undefined && kp !== m.previous.manifestSha256) return no([problem('CHAIN_MISMATCH', 'predecessor hash differs from the accepted one')])
    if (m.generation === state.highestSeenGeneration + 1 && state.highestSeenGeneration > 0 && m.previous.generation !== state.highestSeenGeneration) return no([problem('CHAIN_MISMATCH', 'predecessor must be the immediately preceding generation')])
  }
  const inRev = new Map(pkg.sets.revocations.map((r) => [r.id as string, r]))
  const inRei = new Map(pkg.sets.reinstatements.map((r) => [r.id as string, r]))
  const issues: Problem[] = []
  for (const [id, held] of Object.entries(state.ledger.revocations)) {
    const x = inRev.get(id)
    if (!x) issues.push(problem('LEDGER_REGRESSION', `revocation ${id} is missing; absence is never a reversal`))
    else if (!same(x, held)) issues.push(problem('LEDGER_REGRESSION', `revocation ${id} was altered`))
  }
  for (const [id, held] of Object.entries(state.ledger.reinstatements)) {
    const x = inRei.get(id)
    if (!x) issues.push(problem('LEDGER_REGRESSION', `reinstatement ${id} is missing`))
    else if (!same(x, held)) issues.push(problem('LEDGER_REGRESSION', `reinstatement ${id} was altered`))
  }
  if (issues.length) return no(issues)
  const blocked = blockedBy([...inRev.values()], [...inRei.values()])
  for (const name of C.SET_NAMES) {
    if (name === 'revocations' || name === 'reinstatements' || name === 'provenance') continue
    for (const r of pkg.sets[name]) if (blocked.whole.has(r.id)) issues.push(problem('REVOKED_CONTENT_PRESENT', `${name} ${r.id} is revoked`))
  }
  if (issues.length) return no(issues)
  const next: ConsumerState = structuredClone(state)
  next.highestSeenGeneration = m.generation
  next.activeGeneration = m.generation
  next.seen[String(m.generation)] = pkg.manifestSha256
  if (!next.retained.includes(m.generation)) next.retained = [...next.retained, m.generation].sort((a, b) => a - b)
  for (const r of pkg.sets.revocations) next.ledger.revocations[r.id] = r
  for (const r of pkg.sets.reinstatements) next.ledger.reinstatements[r.id] = r
  return { ok: true, problems: [], state: next, verdict, pkg }
}

/** A local administrator acknowledges one reinstatement. Required for LEGAL / RIGHTS / SUPPRESSION; never automatic. */
export function acknowledge(state: ConsumerState, reinstatementId: string): ConsumerState {
  assertState(state)
  if (!state.ledger.reinstatements[reinstatementId]) fail('REINSTATEMENT_INVALID', 'unknown reinstatement')
  const next = structuredClone(state)
  next.ledger.acknowledged[reinstatementId] = true
  return next
}

/** Moves the active pointer to a retained generation. The ledger and highestSeenGeneration are untouched. */
export function rollback(state: ConsumerState, generation: number): ConsumerState {
  assertState(state)
  if (!state.retained.includes(generation)) fail('ROLLBACK_NOT_RETAINED', `generation ${generation} is not retained`)
  const next = structuredClone(state)
  next.activeGeneration = generation
  return next
}

/** Reinstatements still waiting for a local acknowledgement (their subjects stay withheld). */
export function pendingAcknowledgements(state: ConsumerState): Array<{ reinstatementId: string; revocationId: string; reasonClass: string; subjectKind: string; subjectId: string; field: string | null }> {
  const out = []
  for (const ri of Object.values(state.ledger.reinstatements)) {
    const rev = state.ledger.revocations[ri.revocationId]
    if (!rev || !C.ACK_REQUIRED.has(rev.reasonClass) || state.ledger.acknowledged[ri.id]) continue
    out.push({ reinstatementId: ri.id, revocationId: rev.id, reasonClass: rev.reasonClass, subjectKind: rev.subjectKind, subjectId: rev.subjectId, field: rev.field ?? null })
  }
  return out.sort((a, b) => a.reinstatementId.localeCompare(b.reinstatementId))
}

export const DEFAULT_ALLOWED_RIGHTS: readonly string[] = C.EXPORTABLE_RIGHTS

export interface CulturalView {
  generation: number
  attribution: VerifiedPackage['manifest']['attribution']
  records: Sets
  removedRevoked: Array<{ set: C.SetName; id: string }>
  removedFields: Array<{ set: C.SetName; id: string; field: string }>
  strippedByRights: Array<{ set: C.SetName; id: string; field: string; rights: string }>
  withheldAwaitingAck: Array<{ set: C.SetName; id: string }>
  /** old id → surviving live id, or null when the chain ends at a withheld record. */
  redirects: Record<string, string | null>
}

/** What may be stored and shown: package content filtered through the durable ledger and the rights policy. */
export function buildView(pkg: VerifiedPackage, state: ConsumerState, allowedRights: readonly string[] = DEFAULT_ALLOWED_RIGHTS): CulturalView {
  const revs = new Map<string, Rec>(Object.entries(state.ledger.revocations))
  for (const r of pkg.sets.revocations) revs.set(r.id, r)
  const reis = new Map<string, Rec>(Object.entries(state.ledger.reinstatements))
  for (const r of pkg.sets.reinstatements) reis.set(r.id, r)
  const effective = new Set<string>(), awaiting = new Set<string>()
  for (const ri of reis.values()) {
    const rev = revs.get(ri.revocationId)
    if (!rev) continue
    if (C.ACK_REQUIRED.has(rev.reasonClass) && !state.ledger.acknowledged[ri.id]) awaiting.add(rev.id)
    else effective.add(rev.id)
  }
  const whole = new Set<string>(), held = new Set<string>()
  const fieldBlock = new Map<string, Set<string>>()
  for (const r of revs.values()) {
    if (effective.has(r.id)) continue
    if (awaiting.has(r.id)) { held.add(r.subjectId); whole.add(r.subjectId); continue }
    if (r.field === undefined) whole.add(r.subjectId)
    else fieldBlock.set(r.subjectId, new Set([...(fieldBlock.get(r.subjectId) ?? []), r.field]))
  }
  const refs = new Map(REF_KEYS)
  const allowed = new Set(allowedRights)
  const v: CulturalView = { generation: pkg.manifest.generation, attribution: pkg.manifest.attribution, records: {} as Sets, removedRevoked: [], removedFields: [], strippedByRights: [], withheldAwaitingAck: [], redirects: {} }
  for (const name of C.SET_NAMES) {
    if (name === 'revocations' || name === 'reinstatements') { v.records[name] = pkg.sets[name].map((r) => structuredClone(r)); continue }
    const kept: Rec[] = []
    for (const r of pkg.sets[name]) {
      if (whole.has(r.id)) { (held.has(r.id) ? v.withheldAwaitingAck : v.removedRevoked).push({ set: name, id: r.id }); continue }
      if ((refs.get(name) ?? []).some((k) => r[k] !== undefined && whole.has(r[k]))) { v.removedRevoked.push({ set: name, id: r.id }); continue }
      if (name === 'title-groups' && (r.memberIds as string[]).filter((x) => !whole.has(x)).length < 2) { v.removedRevoked.push({ set: name, id: r.id }); continue }
      const out: Rec = structuredClone(r)
      for (const f of fieldBlock.get(r.id) ?? []) if (out[f] !== undefined) { delete out[f]; if (out.meta) delete out.meta[f]; v.removedFields.push({ set: name, id: r.id, field: f }) }
      if (out.meta) for (const [f, e] of Object.entries<Rec>(out.meta)) {
        if (f === 'assertion') continue
        if (!allowed.has(e.rights)) {
          if (RECORDS[name].fields[f]?.opt) delete out[f]
          v.strippedByRights.push({ set: name, id: r.id, field: f, rights: e.rights })
          delete out.meta[f]
        }
      }
      kept.push(out)
    }
    v.records[name] = kept
  }
  const next = new Map<string, string>()
  for (const r of revs.values()) if (r.supersededBy !== undefined && !effective.has(r.id)) next.set(r.subjectId, r.supersededBy)
  const live = new Set([...v.records.works, ...v.records.entities].map((r) => r.id as string))
  for (const from of next.keys()) {
    let cur = from
    const seen = new Set<string>()
    while (next.has(cur) && !seen.has(cur)) { seen.add(cur); cur = next.get(cur)! }
    v.redirects[from] = live.has(cur) && !whole.has(cur) ? cur : null
  }
  return v
}
