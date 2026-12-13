import { existsSync, lstatSync, readdirSync, readFileSync, renameSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import {
  ContractError, LIMITS, acknowledge, activate, advanceAnchor, anchorOf, assess, availability, buildView, canonical, decodeUtf8, newState,
  parseStrict, parseTrustRoot, pendingAcknowledgements, readPackagePath, rollback, sha256Hex, verifyPackage,
  type AvailabilityReport, type ConsumerState, type CulturalView, type PackageFiles, type TrustRoot, type VerifiedPackage,
} from './contract'
import { resolveCulturalProfile, type CulturalProfile } from './profile'
import { bridgePaths, ensureBridgeRow, readAnchor, readBridge, removeTree, stateJson, writeAnchor, writePackageDir, type BridgePaths, type BridgeRow } from './store'

/**
 * The Cultural Bridge: an additive, administrator-driven consumer of signed aravien.cultural-package files.
 *
 * Disabled by default. Local file import only: the administrator places a package in the inbox folder on the Home and
 * selects it by name. Nothing is downloaded, no URL found in a package is fetched, nothing in a package is executed,
 * no Helix inventory, query or member data is sent anywhere. Every change goes through the Wave IX
 * preview → approve → execute contract (actionsCultural.ts); this module holds the logic those actions call.
 */
export interface BridgeCtx {
  db: DrizzleDB
  dataDir: string
  now: () => Date
  profile?: CulturalProfile
  paths?: BridgePaths
  /** Test seam: simulate a crash at a named commit point. */
  fault?: (point: 'after_generation_files' | 'after_state_commit') => void
}

export type Refusal = { refuse: { code: string; message: string } }
const refuse = (code: string, message: string): Refusal => ({ refuse: { code, message } })
const ENTRY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_EVENTS = 500
const profileOf = (c: BridgeCtx) => c.profile ?? resolveCulturalProfile()
const pathsOf = (c: BridgeCtx) => c.paths ?? bridgePaths(c.dataDir)
const at = (c: BridgeCtx) => c.now().toISOString()

export function recordEvent(c: BridgeCtx, e: { entry: string; outcome: 'activated' | 'refused' | 'rotation_proposed' | 'staged'; code?: string | null; message?: string | null; generation?: number | null; manifestSha256?: string | null; actor?: string | null }): void {
  try {
    c.db.run(sql`INSERT INTO cultural_import_events (id, at, entry, outcome, code, message, generation, manifest_sha256, actor_user_id)
      VALUES (${randomUUID()}, ${at(c)}, ${e.entry.slice(0, 128)}, ${e.outcome}, ${e.code ?? null}, ${(e.message ?? '').slice(0, 300) || null}, ${e.generation ?? null}, ${e.manifestSha256 ?? null}, ${e.actor ?? null})`)
    c.db.run(sql`DELETE FROM cultural_import_events WHERE id NOT IN (SELECT id FROM cultural_import_events ORDER BY at DESC, rowid DESC LIMIT ${MAX_EVENTS})`)
  } catch { /* events are diagnostics: never let them break an import */ }
}

// ---- inbox --------------------------------------------------------------------------------------------------------

export interface InboxEntry { name: string; kind: 'directory' | 'archive' | 'json' | 'other' }
export function listInbox(c: BridgeCtx): InboxEntry[] {
  const dir = pathsOf(c).inbox
  if (!existsSync(dir)) return []
  const out: InboxEntry[] = []
  for (const name of readdirSync(dir).sort()) {
    if (!ENTRY.test(name) || out.length >= 100) continue
    let st
    try { st = lstatSync(join(dir, name)) } catch { continue }
    out.push({ name, kind: st.isSymbolicLink() ? 'other' : st.isDirectory() ? 'directory' : name.endsWith('.tar') && st.isFile() ? 'archive' : name.endsWith('.json') && st.isFile() ? 'json' : 'other' })
  }
  return out
}

function inboxPath(c: BridgeCtx, entry: string): string | Refusal {
  if (typeof entry !== 'string' || !ENTRY.test(entry)) return refuse('invalid_entry', 'Choose a package by its name in the cultural inbox folder')
  const p = join(pathsOf(c).inbox, entry)
  if (!existsSync(p)) return refuse('entry_missing', 'That package is not in the cultural inbox folder')
  return p
}

// ---- trust root ---------------------------------------------------------------------------------------------------

export interface TrustPinPreview { trustRoot: TrustRoot; trustSha256: string }
export function previewPinTrustRoot(c: BridgeCtx, entry: string): TrustPinPreview | Refusal {
  const row = readBridge(c.db)
  if (!row.enabled) return refuse('bridge_disabled', 'Enable the Cultural Bridge first')
  if (row.trustRoot) return refuse('already_pinned', 'A trust root is already pinned. New keys arrive only as rotation proposals that you approve by fingerprint.')
  const p = inboxPath(c, entry)
  if (typeof p !== 'string') return p
  let tr: TrustRoot
  try {
    const st = lstatSync(p)
    if (!st.isFile() || st.size > 64 * 1024) return refuse('TRUST_ROOT_INVALID', 'A trust root is a small regular JSON file')
    tr = parseTrustRoot(parseStrict(decodeUtf8(new Uint8Array(readFileSync(p)), entry), LIMITS))
  } catch (e) { return refuse(e instanceof ContractError ? e.code : 'TRUST_ROOT_INVALID', 'The trust root could not be read') }
  const profile = profileOf(c)
  if (tr.environment === 'development' && profile.environment === 'production') return refuse('TRUST_ROOT_INVALID', 'Development trust roots are refused outside an isolated development or qualification Home')
  if (tr.environment === 'production') return refuse('PRODUCTION_NOT_ADMITTED', 'Production cultural packages are not admitted yet')
  return { trustRoot: tr, trustSha256: sha256Hex(canonical(tr)) }
}

export function pinTrustRoot(c: BridgeCtx, p: TrustPinPreview, actor: string | null): void {
  c.db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    ensureBridgeRow(t, at(c))
    const r = t.run(sql`UPDATE cultural_bridge SET trust_root_json = ${canonical(p.trustRoot)}, trust_pinned_at = ${at(c)}, trust_pinned_by = ${actor},
      state_json = COALESCE(state_json, ${stateJson(newState(p.trustRoot.publisherId, p.trustRoot.packageId))}), updated_at = ${at(c)} WHERE id = 'default' AND trust_root_json IS NULL`)
    if (Number(r.changes) !== 1) throw new Error('already_pinned')
  })
}

export function setEnabled(c: BridgeCtx, enabled: boolean): void {
  ensureBridgeRow(c.db, at(c))
  c.db.run(sql`UPDATE cultural_bridge SET enabled = ${enabled ? 1 : 0}, updated_at = ${at(c)} WHERE id = 'default'`)
}

// ---- import -------------------------------------------------------------------------------------------------------

export interface ImportPreview {
  fingerprint: string
  pkg: VerifiedPackage
  next: ConsumerState
  summary: {
    generation: number; manifestSha256: string; packageId: string; publisherId: string; keyId: string; keyFingerprint: string
    publishedAt: string; expiresAt: string | null; profile: string; records: Record<string, number>
    newRevocations: number; newReinstatements: number; reinstatementsNeedingAck: number; skippedGenerations: number
    strippedByRights: number; attribution: string
  }
}

export function readEntry(c: BridgeCtx, entry: string): PackageFiles | Refusal {
  const p = inboxPath(c, entry)
  if (typeof p !== 'string') return p
  try { return readPackagePath(p) } catch (e) {
    if (e instanceof ContractError) return refuse(e.code, e.message.slice(0, 200))
    return refuse('READ_FAILED', 'The package could not be read')
  }
}

function fingerprintOf(pkg: VerifiedPackage, state: ConsumerState, trust: TrustRoot): string {
  return sha256Hex(canonical({ manifest: pkg.manifestSha256, files: pkg.fileDigests, state: sha256Hex(stateJson(state)), trust: sha256Hex(canonical(trust)) }))
}

/** Verifies a package from the inbox against the pinned trust root AND the durable state. Writes nothing but an event. */
export function previewImport(c: BridgeCtx, entry: string, actor: string | null, files?: PackageFiles): ImportPreview | Refusal {
  const row = readBridge(c.db)
  if (!row.enabled) return refuse('bridge_disabled', 'Enable the Cultural Bridge first')
  if (row.stateError) return refuse('STATE_INVALID', 'The stored cultural state is unreadable')
  if (!row.trustRoot || !row.state) return refuse('no_trust_root', 'Pin a trust root before importing a package')
  const read = files ?? readEntry(c, entry)
  if ('refuse' in read) { recordEvent(c, { entry, outcome: 'refused', code: read.refuse.code, message: read.refuse.message, actor }); return read }
  const profile = profileOf(c)
  const r = activate(row.state, read, { trustRoot: row.trustRoot, now: c.now(), environment: profile.environment })
  if (!r.ok || !r.pkg) {
    const first = r.problems[0]
    if (first?.code === 'ROTATION_PROPOSED' && r.verdict.rotation) {
      const rp = r.verdict.rotation
      c.db.run(sql`UPDATE cultural_bridge SET rotation_proposal_json = ${JSON.stringify({ ...rp, proposedAt: at(c), manifestSha256: sha256Hex(read.get('manifest.json')!) })}, updated_at = ${at(c)} WHERE id = 'default'`)
      recordEvent(c, { entry, outcome: 'rotation_proposed', code: first.code, message: `new key ${rp.toKeyId} awaits fingerprint approval`, generation: rp.generation, actor })
      return refuse('ROTATION_PROPOSED', `This package is signed by a new key (${rp.toFingerprint}). Compare the full fingerprint out of band, approve it, then import again.`)
    }
    recordEvent(c, { entry, outcome: 'refused', code: first?.code ?? 'REFUSED', message: first?.message ?? null, actor })
    return refuse(first?.code ?? 'REFUSED', (first?.message ?? 'refused').slice(0, 200))
  }
  if (r.pkg.manifest.profile === 'production') {
    recordEvent(c, { entry, outcome: 'refused', code: 'PRODUCTION_NOT_ADMITTED', actor })
    return refuse('PRODUCTION_NOT_ADMITTED', 'Production cultural packages are not admitted yet')
  }
  const m = r.pkg.manifest
  const key = row.trustRoot.keys.find((k) => k.keyId === m.signingKeyId)!
  const view = buildView(r.pkg, r.state)
  const records: Record<string, number> = {}
  for (const [k, v] of Object.entries(r.pkg.sets)) records[k] = v.length
  const held = row.state.ledger
  return {
    fingerprint: fingerprintOf(r.pkg, row.state, row.trustRoot),
    pkg: r.pkg,
    next: r.state,
    summary: {
      generation: m.generation, manifestSha256: r.pkg.manifestSha256, packageId: m.packageId, publisherId: m.producer.publisherId, keyId: key.keyId, keyFingerprint: key.fingerprint,
      publishedAt: m.publishedAt, expiresAt: m.expiresAt ?? null, profile: m.profile, records,
      newRevocations: r.pkg.sets.revocations.filter((x) => !held.revocations[x.id]).length,
      newReinstatements: r.pkg.sets.reinstatements.filter((x) => !held.reinstatements[x.id]).length,
      reinstatementsNeedingAck: pendingAcknowledgements(r.state).length,
      skippedGenerations: Math.max(0, m.generation - row.state.highestSeenGeneration - 1),
      strippedByRights: view.strippedByRights.length,
      attribution: `${m.attribution.producerName}: ${m.attribution.statement}`.slice(0, 300),
    },
  }
}

const genDir = (c: BridgeCtx, g: number, sha: string) => join(pathsOf(c).generations, `g${g}-${sha.slice(0, 16)}`)

/** Stages the verified bytes so that execution uses exactly what was previewed, never a file swapped afterwards. */
export function stageImport(c: BridgeCtx, files: PackageFiles, fingerprint: string): void {
  writePackageDir(join(pathsOf(c).staging, fingerprint), files)
}

export type ImportOutcome = { ok: true; generation: number; manifestSha256: string; anchor: 'advanced' | 'held' } | { ok: false; code: string }

/** Atomic activation of a previewed import. Re-verifies the staged bytes against the live state first. */
export function executeImport(c: BridgeCtx, entry: string, approvedFingerprint: string, actor: string | null): ImportOutcome {
  const staged = join(pathsOf(c).staging, approvedFingerprint)
  if (!existsSync(staged)) return { ok: false, code: 'not_staged' }
  let files: PackageFiles
  try { files = readPackagePath(staged) } catch { return { ok: false, code: 'staged_unreadable' } }
  const p = previewImport(c, entry, actor, files)
  if ('refuse' in p) return { ok: false, code: p.refuse.code }
  if (p.fingerprint !== approvedFingerprint) return { ok: false, code: 'fingerprint_changed' }
  const g = p.summary.generation
  // 1. retained generation files
  writePackageDir(genDir(c, g, p.pkg.manifestSha256), files)
  c.fault?.('after_generation_files')
  // 2. one transaction: state + generation record + event
  const before = readBridge(c.db).state!
  c.db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    const cur = t.get<{ state_json: string }>(sql`SELECT state_json FROM cultural_bridge WHERE id = 'default'`)
    if (!cur || cur.state_json !== stateJson(before)) throw new Error('state_changed')
    t.run(sql`UPDATE cultural_bridge SET state_json = ${stateJson(p.next)}, rotation_proposal_json = NULL, updated_at = ${at(c)} WHERE id = 'default'`)
    t.run(sql`INSERT OR REPLACE INTO cultural_generations (generation, manifest_sha256, package_id, key_id, published_at, expires_at, file_digests_json, record_counts_json, imported_at, imported_by)
      VALUES (${g}, ${p.pkg.manifestSha256}, ${p.summary.packageId}, ${p.summary.keyId}, ${p.summary.publishedAt}, ${p.summary.expiresAt}, ${canonical(p.pkg.fileDigests)}, ${canonical(p.summary.records)}, ${at(c)}, ${actor})`)
  })
  recordEvent(c, { entry, outcome: 'activated', generation: g, manifestSha256: p.pkg.manifestSha256, actor })
  c.fault?.('after_state_commit')
  // 3. the anchor follows the committed state
  const anchor = advanceAnchorFor(c, p.next)
  removeTree(staged)
  return { ok: true, generation: g, manifestSha256: p.pkg.manifestSha256, anchor }
}

function advanceAnchorFor(c: BridgeCtx, s: ConsumerState): 'advanced' | 'held' {
  const path = pathsOf(c).anchor
  const cur = readAnchor(path)
  if (!cur.ok) {
    // An unreadable anchor is treated like a missing one: only a successful import of a verified package re-establishes
    // it, and the unreadable file is kept aside as evidence, never silently overwritten.
    try { renameSync(path, `${path}.unreadable-${c.now().getTime()}`) } catch { return 'held' }
    writeAnchor(path, anchorOf(s))
    return 'advanced'
  }
  try { writeAnchor(path, advanceAnchor(cur.anchor, s)); return 'advanced' } catch (e) {
    // The anchor is ahead of the committed state (an older Home was restored and the package does not reach the anchor
    // yet). The anchor never moves backwards; cultural content stays withheld until a package reaches it.
    if (e instanceof ContractError && e.code === 'ANCHOR_REGRESSION') return 'held'
    throw e
  }
}

/** Writes a new state (acknowledgement, rollback, rotation) in one transaction, guarded against concurrent change. */
function commitState(c: BridgeCtx, before: ConsumerState, next: ConsumerState, extra?: (t: DrizzleDB) => void): void {
  c.db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    const cur = t.get<{ state_json: string }>(sql`SELECT state_json FROM cultural_bridge WHERE id = 'default'`)
    if (!cur || cur.state_json !== stateJson(before)) throw new Error('state_changed')
    t.run(sql`UPDATE cultural_bridge SET state_json = ${stateJson(next)}, updated_at = ${at(c)} WHERE id = 'default'`)
    extra?.(t)
  })
}

export function acknowledgeReinstatement(c: BridgeCtx, reinstatementId: string): void {
  const s = readBridge(c.db).state
  if (!s) throw new ContractError('STATE_INVALID', 'no state')
  commitState(c, s, acknowledge(s, reinstatementId))
}

export function retainedGenerationAvailable(c: BridgeCtx, g: number): boolean {
  return !!loadGeneration(c, g)
}

export function rollbackTo(c: BridgeCtx, g: number): void {
  const s = readBridge(c.db).state
  if (!s) throw new ContractError('STATE_INVALID', 'no state')
  if (!loadGeneration(c, g)) throw new ContractError('ROLLBACK_NOT_RETAINED', `generation ${g} files are not retained intact`)
  commitState(c, s, rollback(s, g))
}

/** The administrator verified the FULL fingerprint out of band. Adds the proposed key; nothing else changes. */
export function approveRotation(c: BridgeCtx, verifiedFingerprint: string): void {
  const row = readBridge(c.db)
  const rp = row.rotationProposal
  if (!row.trustRoot || !rp) throw new ContractError('TRUST_ROOT_INVALID', 'no rotation proposal')
  if (rp.toFingerprint !== verifiedFingerprint) throw new ContractError('TRUST_ROOT_FINGERPRINT_MISMATCH', 'fingerprint mismatch')
  if (row.trustRoot.keys.some((k) => k.keyId === rp.toKeyId)) throw new ContractError('TRUST_ROOT_INVALID', 'key already pinned')
  const next = structuredClone(row.trustRoot)
  next.keys.push({ keyId: rp.toKeyId, algorithm: 'ed25519', publicKey: rp.toPublicKey, fingerprint: rp.toFingerprint, status: 'active', validFromGeneration: rp.generation })
  parseTrustRoot(JSON.parse(JSON.stringify(next)))
  c.db.run(sql`UPDATE cultural_bridge SET trust_root_json = ${canonical(next)}, rotation_proposal_json = NULL, updated_at = ${at(c)} WHERE id = 'default'`)
}

// ---- retained content and availability ------------------------------------------------------------------------------

interface GenRow { generation: number; manifest_sha256: string; published_at: string; expires_at: string | null; file_digests_json: string; imported_at: string; key_id: string }

/** Reads a retained generation back from disk and checks every file against the hashes recorded at activation. */
export function loadGeneration(c: BridgeCtx, g: number): VerifiedPackage | null {
  const row = readBridge(c.db)
  const gr = c.db.get<GenRow>(sql`SELECT * FROM cultural_generations WHERE generation = ${g}`)
  if (!gr || !row.trustRoot || !row.state || row.state.seen[String(g)] !== gr.manifest_sha256) return null
  const dir = genDir(c, g, gr.manifest_sha256)
  if (!existsSync(dir)) return null
  try {
    // Re-verification is deterministic for the same bytes, trust root and profile, so a verified generation is memoised
    // under a key that changes whenever any file's size or modification time changes (no member data is involved).
    const env = profileOf(c).environment
    const key = [dir, gr.manifest_sha256, gr.file_digests_json, canonical(row.trustRoot), env, fileStamp(dir)].join('|')
    const hit = verified.get(key)
    if (hit) return hit
    const files = readPackagePath(dir)
    const v = verifyPackage(files, { trustRoot: row.trustRoot, now: c.now(), environment: env, allowExpired: true })
    if (!v.ok || !v.pkg || v.pkg.manifestSha256 !== gr.manifest_sha256 || canonical(v.pkg.fileDigests) !== gr.file_digests_json) return null
    verified.set(key, v.pkg)
    while (verified.size > 4) verified.delete(verified.keys().next().value as string)
    return v.pkg
  } catch { return null }
}
const verified = new Map<string, VerifiedPackage>()
function fileStamp(dir: string): string {
  const out: string[] = []
  const walk = (d: string) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); const s = lstatSync(p); if (s.isDirectory()) walk(p); else out.push(`${p.slice(dir.length)}:${s.size}:${s.mtimeMs}:${s.ino}`) } }
  walk(dir)
  return out.join(',')
}

/** PROFILE_REFUSED: development content pinned on this Home while the process runs with the production profile; it is withheld, not lost. */
export interface BridgeAvailability extends Omit<AvailabilityReport, 'status'> { status: AvailabilityReport['status'] | 'PROFILE_REFUSED'; anchorReadable: boolean }

export function bridgeAvailability(c: BridgeCtx): BridgeAvailability {
  const row = readBridge(c.db)
  const s = row.state ?? newState('urn:uuid:00000000-0000-0000-0000-000000000000', 'urn:uuid:00000000-0000-0000-0000-000000000000')
  const a = readAnchor(pathsOf(c).anchor)
  if (row.stateError) return { status: 'RECONCILIATION_REQUIRED', cultureAvailable: false, hostUnaffected: true, reason: 'the stored cultural state is unreadable', restore: { status: 'LEDGER_DIVERGED', reason: row.stateError }, anchorReadable: a.ok }
  if (!a.ok) return { status: 'RECONCILIATION_REQUIRED', cultureAvailable: false, hostUnaffected: true, reason: 'the ledger anchor is unreadable, so the current revocation state cannot be established', restore: { status: 'LEDGER_DIVERGED', reason: 'anchor unreadable' }, anchorReadable: false }
  if (row.trustRoot?.environment === 'development' && profileOf(c).environment === 'production') return { status: 'PROFILE_REFUSED', cultureAvailable: false, hostUnaffected: true, reason: 'development cultural content is withheld because this process runs with the production profile', restore: { status: 'CURRENT', reason: 'nothing to reconcile; start the Home in an isolated qualification profile to use development packages' }, anchorReadable: a.ok }
  const gr = s.activeGeneration ? c.db.get<GenRow>(sql`SELECT * FROM cultural_generations WHERE generation = ${s.activeGeneration}`) : undefined
  const intact = s.activeGeneration ? !!loadGeneration(c, s.activeGeneration) : false
  const active = gr && intact ? { generation: gr.generation, publishedAt: gr.published_at, ...(gr.expires_at ? { expiresAt: gr.expires_at } : {}) } : (s.activeGeneration ? { generation: -1, publishedAt: '' } : undefined)
  return { ...availability(s, { anchor: a.anchor, active, now: c.now() }), anchorReadable: true }
}

/** The cultural view a Helix feature may use: present only when the Bridge is enabled AND AVAILABLE. */
export function activeCulturalView(c: BridgeCtx): { view: CulturalView | null; availability: BridgeAvailability; enabled: boolean } {
  const row = readBridge(c.db)
  if (!row.enabled) return { view: null, availability: { status: 'UNINITIALISED', cultureAvailable: false, hostUnaffected: true, reason: 'the Cultural Bridge is disabled', restore: { status: 'CURRENT', reason: 'disabled' }, anchorReadable: true }, enabled: false }
  const av = bridgeAvailability(c)
  if (!av.cultureAvailable || !row.state) return { view: null, availability: av, enabled: true }
  const pkg = loadGeneration(c, row.state.activeGeneration)
  return { view: pkg ? buildView(pkg, row.state) : null, availability: av, enabled: true }
}

/**
 * Start-up reconciliation. Completes an anchor advance interrupted after a state commit (state ahead of anchor),
 * discards half-written temporary files. Never moves an anchor backwards and never resurrects anything.
 */
export function reconcileAtStartup(c: BridgeCtx): { anchorAdvanced: boolean; status: string } {
  const p = pathsOf(c)
  for (const d of [p.staging, p.generations]) {
    if (!existsSync(d)) continue
    for (const n of readdirSync(d)) if (n.endsWith('.tmp')) removeTree(join(d, n))
  }
  const row = readBridge(c.db)
  if (!row.state || row.stateError) return { anchorAdvanced: false, status: row.stateError ?? 'uninitialised' }
  const a = readAnchor(p.anchor)
  if (!a.ok) return { anchorAdvanced: false, status: 'anchor_unreadable' }
  // Only a state STRICTLY AHEAD of an existing anchor is completed here. A missing anchor is not recreated from a
  // possibly restored state: that would launder an older backup. It is re-established by the next import.
  if (a.anchor && assess(row.state, a.anchor).status === 'CURRENT' && row.state.highestSeenGeneration > a.anchor.highestSeenGeneration) {
    writeAnchor(p.anchor, advanceAnchor(a.anchor, row.state))
    return { anchorAdvanced: true, status: 'completed_interrupted_commit' }
  }
  return { anchorAdvanced: false, status: assess(row.state, a.anchor).status }
}

// ---- Control status ------------------------------------------------------------------------------------------------

export interface BridgeStatus {
  enabled: boolean
  profile: { label: string; reason: string; productionPackagesAdmitted: false }
  trustRoot: null | { publisherId: string; packageId: string; environment: string; pinnedAt: string | null; keys: Array<{ keyId: string; fingerprint: string; status: string; validFromGeneration: number; validToGeneration: number | null }> }
  activeGeneration: number | null
  highestSeenGeneration: number | null
  retainedGenerations: Array<{ generation: number; manifestSha256: string; publishedAt: string; expiresAt: string | null; importedAt: string; intact: boolean }>
  verification: 'verified' | 'unverifiable' | 'none'
  lastSuccessfulImport: { at: string; generation: number | null; manifestSha256: string | null } | null
  expiration: { expiresAt: string | null; expired: boolean } | null
  revocations: { total: number; reinstatements: number; awaitingAcknowledgement: Array<{ reinstatementId: string; reasonClass: string; subjectKind: string }> }
  availability: { status: string; reason: string; restore: string; asOf: string | null }
  rotationProposal: null | { toKeyId: string; toFingerprint: string; fromKeyId: string; generation: number; proposedAt: string }
  recentFailures: Array<{ at: string; entry: string; code: string | null; outcome: string }>
}

export function bridgeStatus(c: BridgeCtx): BridgeStatus {
  const row = readBridge(c.db)
  const profile = profileOf(c)
  const s = row.state
  const gens = c.db.all<GenRow>(sql`SELECT * FROM cultural_generations ORDER BY generation DESC LIMIT 20`)
  const retained = gens.filter((g) => !s || s.retained.includes(g.generation)).map((g) => ({ generation: g.generation, manifestSha256: g.manifest_sha256, publishedAt: g.published_at, expiresAt: g.expires_at, importedAt: g.imported_at, intact: !!loadGeneration(c, g.generation) }))
  const active = s?.activeGeneration ? retained.find((g) => g.generation === s.activeGeneration) : undefined
  const last = c.db.get<{ at: string; generation: number | null; manifest_sha256: string | null }>(sql`SELECT at, generation, manifest_sha256 FROM cultural_import_events WHERE outcome = 'activated' ORDER BY at DESC, rowid DESC LIMIT 1`)
  const failures = c.db.all<{ at: string; entry: string; code: string | null; outcome: string }>(sql`SELECT at, entry, code, outcome FROM cultural_import_events WHERE outcome != 'activated' ORDER BY at DESC, rowid DESC LIMIT 20`)
  const av = row.enabled ? bridgeAvailability(c) : null
  return {
    enabled: row.enabled,
    profile: { label: profile.label, reason: profile.reason, productionPackagesAdmitted: false },
    trustRoot: row.trustRoot ? { publisherId: row.trustRoot.publisherId, packageId: row.trustRoot.packageId, environment: row.trustRoot.environment, pinnedAt: row.trustPinnedAt, keys: row.trustRoot.keys.map((k) => ({ keyId: k.keyId, fingerprint: k.fingerprint, status: k.status, validFromGeneration: k.validFromGeneration, validToGeneration: k.validToGeneration ?? null })) } : null,
    activeGeneration: s ? s.activeGeneration || null : null,
    highestSeenGeneration: s ? s.highestSeenGeneration || null : null,
    retainedGenerations: retained,
    verification: !s?.activeGeneration ? 'none' : active?.intact ? 'verified' : 'unverifiable',
    lastSuccessfulImport: last ? { at: last.at, generation: last.generation, manifestSha256: last.manifest_sha256 } : null,
    expiration: active ? { expiresAt: active.expiresAt, expired: !!active.expiresAt && Date.parse(active.expiresAt) <= c.now().getTime() } : null,
    revocations: { total: s ? Object.keys(s.ledger.revocations).length : 0, reinstatements: s ? Object.keys(s.ledger.reinstatements).length : 0, awaitingAcknowledgement: s ? pendingAcknowledgements(s).map((p) => ({ reinstatementId: p.reinstatementId, reasonClass: p.reasonClass, subjectKind: p.subjectKind })) : [] },
    availability: av ? { status: av.status, reason: av.reason, restore: av.restore.status === 'CURRENT' ? av.restore.reason === 'disabled' ? 'Nothing to restore' : av.restore.reason : `${av.restore.status.replace(/_/g, ' ').toLowerCase()}: ${av.restore.reason}`, asOf: av.freshness?.asOfPublishedAt ?? null } : { status: 'DISABLED', reason: 'The Cultural Bridge is disabled. Ordinary Helix functionality is unaffected.', restore: 'CURRENT', asOf: null },
    rotationProposal: row.rotationProposal ? { toKeyId: row.rotationProposal.toKeyId, toFingerprint: row.rotationProposal.toFingerprint, fromKeyId: row.rotationProposal.fromKeyId, generation: row.rotationProposal.generation, proposedAt: row.rotationProposal.proposedAt } : null,
    recentFailures: failures,
  }
}

export type { BridgeRow }
