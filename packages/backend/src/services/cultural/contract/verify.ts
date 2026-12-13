import * as C from './constants'
import { ContractError, fail, problem, type ContractCode, type Problem } from './errors'
import { b64url, fingerprintOf, keyIdOf, sha256Hex, verifyEd25519 } from './crypto'
import { canonical, canonicalBytes, decodeUtf8, parseStrict, sameBytes, type JsonBounds } from './json'
import type { PackageFiles } from './io'
import { MANIFEST, RECORDS, SIGNATURE, TRUST_ROOT, check, recordShape } from './shapes'

/**
 * Stateless verification of one package, in the contract's order (§8): bounds → manifest → signature file →
 * freshness and profile → trust and signature → object checksums → records → semantics. Content is never interpreted
 * before the manifest vouching for it is authenticated. The first refusal stops verification.
 */
export type Rec = Record<string, any>
export type Sets = Record<C.SetName, Rec[]>

export interface TrustKey { keyId: string; algorithm: 'ed25519'; publicKey: string; fingerprint: string; status: 'active' | 'retired' | 'revoked'; validFromGeneration: number; validToGeneration?: number }
export interface TrustRoot { contract: string; version: 1; environment: 'development' | 'production'; publisherId: string; packageId: string; keys: TrustKey[] }

export interface Manifest extends Rec {
  schemaVersion: string; requiredFeatures: string[]; profile: 'development-fixture' | 'production'; notices: string[]; packageId: string; generation: number
  previous?: { generation: number; manifestSha256: string }; publishedAt: string; expiresAt?: string
  producer: { publisherId: string; name: string; exporter: string }; signingKeyId: string
  keyRotation?: { fromKeyId: string; toKeyId: string; toPublicKey: string }
  attribution: { required: true; producerName: string; statement: string; url?: string }
  licences: Array<{ id: string; name: string; url?: string }>
  objectSets: Array<{ name: C.SetName; path: string; sha256: string; bytes: number; records: number }>
}

export interface VerifiedPackage { manifest: Manifest; manifestSha256: string; signature: Rec; sets: Sets; fileDigests: Record<string, string> }
export interface RotationProposal { fromKeyId: string; toKeyId: string; toPublicKey: string; toFingerprint: string; generation: number }
export interface Verdict { ok: boolean; problems: Problem[]; pkg?: VerifiedPackage; rotation?: RotationProposal }
/** `development` = an isolated development/qualification consumer; `production` = everything else. */
export type ConsumerEnvironment = 'development' | 'production'
export interface VerifyOptions { trustRoot: unknown; now: Date; environment: ConsumerEnvironment; limits?: C.Limits; skewSeconds?: number; /** Re-reading an already accepted, retained generation for display: expiry is a status, not a refusal. */ allowExpired?: boolean }

const bounds = (l: C.Limits): JsonBounds => ({ maxDepth: l.maxDepth, maxStringChars: l.maxStringChars, maxArrayItems: l.maxArrayItems })
const isObj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

export function parseTrustRoot(raw: unknown): TrustRoot {
  const out: Problem[] = []
  check(TRUST_ROOT, raw, '$', false, out)
  if (out.length) fail('TRUST_ROOT_INVALID', out.map((p) => `${p.where}: ${p.message}`).join('; '))
  const tr = raw as TrustRoot
  const seen = new Set<string>()
  for (const k of tr.keys) {
    if (seen.has(k.keyId)) fail('TRUST_ROOT_INVALID', `duplicate key ${k.keyId}`)
    seen.add(k.keyId)
    const raw32 = b64url(k.publicKey)
    if (!raw32 || raw32.length !== 32) fail('TRUST_ROOT_INVALID', `key ${k.keyId} is not 32 bytes`)
    if (fingerprintOf(raw32!) !== k.fingerprint || keyIdOf(raw32!) !== k.keyId) fail('TRUST_ROOT_FINGERPRINT_MISMATCH', `key ${k.keyId} does not match its public key`)
    if (k.validToGeneration !== undefined && k.validToGeneration < k.validFromGeneration) fail('TRUST_ROOT_INVALID', `key ${k.keyId} has an empty window`)
    if (k.status === 'retired' && k.validToGeneration === undefined) fail('TRUST_ROOT_INVALID', `retired key ${k.keyId} needs validToGeneration`)
  }
  return tr
}

export function verifyPackage(files: PackageFiles, o: VerifyOptions): Verdict {
  try { return verifyInner(files, o, o.limits ?? C.LIMITS) } catch (e) {
    if (e instanceof ContractError) return { ok: false, problems: [problem(e.code, e.message, e.where)] }
    throw e
  }
}

function verifyInner(files: PackageFiles, o: VerifyOptions, limits: C.Limits): Verdict {
  // 1. exact file set and size bounds
  if (files.size > limits.maxFiles) fail('TOO_MANY_FILES', 'too many files')
  let total = 0
  for (const [name, b] of files) {
    if (!C.PACKAGE_FILES.includes(name)) fail('FILE_SET_MISMATCH', `unexpected file ${JSON.stringify(name)}`)
    if (b.length > limits.maxFileBytes) fail('FILE_TOO_LARGE', `${name} too large`)
    total += b.length
  }
  if (total > limits.maxPackageBytes) fail('PACKAGE_TOO_LARGE', 'package too large')
  for (const p of C.PACKAGE_FILES) if (!files.has(p)) fail('FILE_SET_MISMATCH', `missing ${p}`)

  // 2. manifest: strict parse, contract and version gate, structure, canonical bytes
  const mBytes = files.get(C.MANIFEST_FILE)!
  const rm = parseStrict(decodeUtf8(mBytes, C.MANIFEST_FILE), bounds(limits))
  if (!isObj(rm)) fail('SCHEMA_INVALID', 'manifest must be an object')
  const m0 = rm as Rec
  if (m0.contract !== C.CONTRACT) fail('UNSUPPORTED_CONTRACT', 'not an aravien.cultural-package')
  if (typeof m0.schemaVersion !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(m0.schemaVersion)) fail('SCHEMA_INVALID', 'schemaVersion must be MAJOR.MINOR.PATCH')
  const [major, minor] = (m0.schemaVersion as string).split('.').map(Number)
  if (major !== C.READER_MAJOR) fail('UNSUPPORTED_MAJOR_VERSION', `major version ${major} is not supported`)
  const tolerant = minor > C.READER_MINOR
  if (Array.isArray(m0.requiredFeatures) && m0.requiredFeatures.length > 0) fail('UNKNOWN_REQUIRED_FEATURE', 'the package requires features this reader does not know')
  const mp: Problem[] = []
  check(MANIFEST, rm, '$', tolerant, mp)
  if (mp.length) return { ok: false, problems: mp }
  if (!sameBytes(mBytes, canonicalBytes(rm))) fail('NON_CANONICAL', 'manifest.json is not canonical')
  const manifest = rm as Manifest
  const manifestSha256 = sha256Hex(mBytes)

  // 3. signature file
  const sBytes = files.get(C.SIGNATURE_FILE)!
  const rs = parseStrict(decodeUtf8(sBytes, C.SIGNATURE_FILE), bounds(limits))
  const sp: Problem[] = []
  check(SIGNATURE, rs, '$', tolerant, sp)
  if (sp.length) return { ok: false, problems: sp.map((p) => problem('SIGNATURE_MALFORMED', p.message, p.where)) }
  if (!sameBytes(sBytes, canonicalBytes(rs))) fail('NON_CANONICAL', 'signature.json is not canonical')
  const sig = rs as Rec
  if (sig.keyId !== manifest.signingKeyId) fail('SIGNATURE_INVALID', 'signature keyId differs from manifest.signingKeyId')

  // 4. freshness, profile, chain shape
  const now = o.now.getTime()
  const published = Date.parse(manifest.publishedAt)
  if (published > now + (o.skewSeconds ?? 300) * 1000) fail('PUBLISHED_IN_FUTURE', 'publishedAt is in the future')
  if (manifest.expiresAt !== undefined) {
    const exp = Date.parse(manifest.expiresAt)
    if (exp <= published) fail('SCHEMA_INVALID', 'expiresAt must follow publishedAt')
    if (exp <= now && !o.allowExpired) fail('EXPIRED', 'the package has expired')
  }
  if (manifest.profile === 'development-fixture') {
    if (o.environment === 'production') fail('PROFILE_NOT_ALLOWED', 'development-fixture packages are refused outside an isolated development environment')
    if (!manifest.notices.some((x) => x.includes(C.DEV_NOTICE_MARKER))) fail('PROFILE_NOT_ALLOWED', 'development fixtures must carry the development notice')
  }
  if (manifest.generation === 1 && manifest.previous !== undefined) fail('CHAIN_MISMATCH', 'generation 1 has no predecessor')
  if (manifest.generation > 1 && manifest.previous === undefined) fail('CHAIN_MISMATCH', 'a later generation must name its predecessor')
  if (manifest.previous && manifest.previous.generation >= manifest.generation) fail('CHAIN_MISMATCH', 'previous.generation must be lower')

  // 5. trust and authenticity
  const tr = parseTrustRoot(o.trustRoot)
  if (tr.environment === 'development' && o.environment === 'production') fail('TRUST_ROOT_INVALID', 'a development trust root is refused outside an isolated development environment')
  if (manifest.profile === 'production' && tr.environment !== 'production') fail('PROFILE_NOT_ALLOWED', 'production packages need a production trust root')
  if (manifest.producer.publisherId !== tr.publisherId) fail('PUBLISHER_MISMATCH', 'publisher is not the pinned publisher')
  if (manifest.packageId !== tr.packageId) fail('PACKAGE_ID_MISMATCH', 'package stream is not the pinned stream')
  const key = tr.keys.find((k) => k.keyId === sig.keyId)
  if (key) {
    if (key.status === 'revoked') fail('KEY_REVOKED', `key ${key.keyId} is revoked`)
    const g = manifest.generation
    if (g < key.validFromGeneration || (key.validToGeneration !== undefined && g > key.validToGeneration)) fail('KEY_NOT_ACTIVE_FOR_GENERATION', `key ${key.keyId} is not valid for generation ${g}`)
    if (!verifyEd25519(b64url(key.publicKey)!, C.DOMAIN_MANIFEST, mBytes, sig.signature)) fail('SIGNATURE_INVALID', 'signature does not verify over manifest.json')
    const endorse = sig.rotation as { fromKeyId: string; signature: string } | undefined
    if (endorse !== undefined) {
      const declared = manifest.keyRotation
      if (!declared || declared.toKeyId !== sig.keyId || declared.fromKeyId !== endorse.fromKeyId) fail('ROTATION_ENDORSEMENT_INVALID', 'a rotation endorsement the manifest does not declare')
      const from = tr.keys.find((k) => k.keyId === endorse.fromKeyId)
      if (from && !verifyEd25519(b64url(from.publicKey)!, C.DOMAIN_ROTATION, mBytes, endorse.signature)) fail('ROTATION_ENDORSEMENT_INVALID', 'rotation endorsement does not verify')
    }
  } else {
    // An unknown key is at most a rotation PROPOSAL. It never activates anything and never changes the trust root.
    const rot = manifest.keyRotation
    const endorse = sig.rotation as { fromKeyId: string; signature: string } | undefined
    if (!rot || !endorse || rot.toKeyId !== sig.keyId || rot.fromKeyId !== endorse.fromKeyId) fail('UNTRUSTED_KEY', `signing key ${String(sig.keyId)} is not pinned`)
    const toRaw = b64url(rot!.toPublicKey)
    if (!toRaw || toRaw.length !== 32 || keyIdOf(toRaw) !== rot!.toKeyId) fail('ROTATION_ENDORSEMENT_INVALID', 'proposed key does not match its key id')
    if (!verifyEd25519(toRaw!, C.DOMAIN_MANIFEST, mBytes, sig.signature)) fail('SIGNATURE_INVALID', 'signature does not verify under the proposed key')
    const from = tr.keys.find((k) => k.keyId === endorse!.fromKeyId)
    if (!from || from.status === 'revoked') fail('ROTATION_ENDORSEMENT_INVALID', 'rotation not endorsed by a pinned, unrevoked key')
    if (!verifyEd25519(b64url(from!.publicKey)!, C.DOMAIN_ROTATION, mBytes, endorse!.signature)) fail('ROTATION_ENDORSEMENT_INVALID', 'rotation endorsement does not verify')
    const rotation: RotationProposal = { fromKeyId: from!.keyId, toKeyId: rot!.toKeyId, toPublicKey: rot!.toPublicKey, toFingerprint: fingerprintOf(toRaw!), generation: manifest.generation }
    return { ok: false, problems: [problem('ROTATION_PROPOSED', `new key ${rotation.toKeyId} (${rotation.toFingerprint}) is endorsed by ${rotation.fromKeyId} but is not trusted until an administrator approves its full fingerprint`)], rotation }
  }

  // 6. object sets against the authenticated manifest (before any record is parsed)
  const names = manifest.objectSets.map((s) => s.name)
  if (names.length !== C.SORTED_SET_NAMES.length || C.SORTED_SET_NAMES.some((n, i) => names[i] !== n)) fail('CONTENT_SET_INCONSISTENT', 'objectSets must list every set once, sorted')
  const fileDigests: Record<string, string> = { [C.MANIFEST_FILE]: manifestSha256, [C.SIGNATURE_FILE]: sha256Hex(sBytes) }
  for (const e of manifest.objectSets) {
    if (e.path !== C.setPath(e.name)) fail('CONTENT_SET_INCONSISTENT', `path of ${e.name}`)
    const b = files.get(e.path)!
    if (b.length !== e.bytes) fail('CHECKSUM_MISMATCH', `${e.path} length differs from the manifest`)
    const d = sha256Hex(b)
    if (d !== e.sha256) fail('CHECKSUM_MISMATCH', `${e.path} digest differs from the manifest`)
    fileDigests[e.path] = d
  }

  // 7. records
  const problems: Problem[] = []
  const sets = {} as Sets
  let count = 0
  for (const e of manifest.objectSets) {
    const recs = parseLines(files.get(e.path)!, e.name, limits, tolerant, problems)
    if (recs.length !== e.records) problems.push(problem('CONTENT_SET_INCONSISTENT', `${e.path} holds ${recs.length} records, the manifest says ${e.records}`))
    count += recs.length
    if (count > limits.maxTotalRecords) fail('TOO_MANY_RECORDS', 'too many records')
    sets[e.name] = recs
  }
  // 8. semantics
  if (problems.length === 0) semantics(manifest, sets, limits, problems)
  if (problems.length) return { ok: false, problems }
  return { ok: true, problems: [], pkg: { manifest, manifestSha256, signature: sig, sets, fileDigests } }
}

function scanForbidden(v: unknown, at: string, out: Problem[]): void {
  if (out.length >= 50) return
  if (Array.isArray(v)) v.forEach((x, i) => scanForbidden(x, `${at}[${i}]`, out))
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) {
    if (C.FORBIDDEN_KEYS.has(k)) out.push(problem('FORBIDDEN_KEY', `forbidden key "${k}"`, `${at}.${k}`))
    scanForbidden(x, `${at}.${k}`, out)
  }
}

function parseLines(bytes: Uint8Array, set: C.SetName, limits: C.Limits, tolerant: boolean, problems: Problem[]): Rec[] {
  if (bytes.length === 0) return []
  const text = decodeUtf8(bytes, C.setPath(set))
  if (!text.endsWith('\n')) fail('PARSE_ERROR', `${C.setPath(set)} must end with a newline`)
  const lines = text.slice(0, -1).split('\n')
  if (lines.length > limits.maxRecordsPerFile) fail('TOO_MANY_RECORDS', `${C.setPath(set)} has too many records`)
  const open = C.EXTENSIBLE_SETS.has(set)
  const shape = recordShape(set, open)
  const out: Rec[] = []
  let prev: string | undefined
  lines.forEach((line, idx) => {
    const at = `${C.setPath(set)}:${idx + 1}`
    if (line.length === 0) fail('PARSE_ERROR', `blank line at ${at}`)
    if (Buffer.byteLength(line, 'utf8') > limits.maxLineBytes) fail('LINE_TOO_LONG', `line too long at ${at}`)
    const v = parseStrict(line, bounds(limits))
    if (!isObj(v)) fail('SCHEMA_INVALID', `record at ${at} is not an object`)
    if (canonical(v) !== line) fail('NON_CANONICAL', `record at ${at} is not canonical`)
    const before = problems.length
    scanForbidden(v, at, problems)
    check(shape, v, at, tolerant, problems)
    const r = v as Rec
    // A newer-minor descriptive field this reader does not know is dropped HERE: never stored, shown or indexed.
    if (tolerant && open && shape.k === 'obj') for (const k of Object.keys(r)) if (!(k in shape.f)) delete r[k]
    if (problems.length === before && typeof r.id === 'string') {
      if (prev !== undefined) {
        if (r.id === prev) problems.push(problem('DUPLICATE_ID', `duplicate id ${r.id}`, at))
        else if (r.id < prev) problems.push(problem('ORDERING_VIOLATION', 'records must be sorted by id', at))
      }
      prev = r.id
    }
    out.push(r)
  })
  return out
}

function semantics(m: Manifest, sets: Sets, limits: C.Limits, out: Problem[]): void {
  const push = (code: ContractCode, msg: string, where?: string) => { if (out.length < 50) out.push(problem(code, msg, where)) }
  const owner = new Map<string, C.SetName>()
  for (const name of C.SET_NAMES) for (const r of sets[name]) {
    const prior = owner.get(r.id)
    if (prior) push('DUPLICATE_ID', `id ${r.id} appears in ${prior} and ${name}`)
    else owner.set(r.id, name)
  }
  const is = (set: C.SetName, id: string) => owner.get(id) === set
  const workOrEntity = (id: string) => is('works', id) || is('entities', id)
  const dangling = (what: string, where: string, id: string) => push('DANGLING_REFERENCE', `${what} ${id} does not resolve`, where)

  for (const w of sets.works) if (!C.FAMILY_FORMATS[w.workType.family].includes(w.workType.format)) push('SCHEMA_INVALID', 'format does not belong to family', w.id)
  for (const e of sets.entities) if (e.startYear !== undefined && e.endYear !== undefined && e.startYear > e.endYear) push('SCHEMA_INVALID', 'startYear after endYear', e.id)

  const altSeen = new Set<string>()
  for (const a of sets['alternate-titles']) {
    if (!is('works', a.workId)) dangling('workId', a.id, a.workId)
    const k = [a.workId, a.aliasType, a.language ?? '', a.text].join('\u0000')
    if (altSeen.has(k)) push('DUPLICATE_RECORD', 'duplicate alternate title', a.id)
    altSeen.add(k)
  }
  for (const g of sets['title-groups']) {
    for (const x of g.memberIds) if (!is('works', x)) dangling('memberId', g.id, x)
    if (g.representativeId !== undefined && !g.memberIds.includes(g.representativeId)) push('DANGLING_REFERENCE', 'representativeId must be a member', g.id)
  }
  const edgeSeen = new Set<string>()
  for (const r of sets.relationships) {
    if (!workOrEntity(r.subjectId)) dangling('subjectId', r.id, r.subjectId)
    if (!workOrEntity(r.objectId)) dangling('objectId', r.id, r.objectId)
    if (r.subjectId === r.objectId) push('SCHEMA_INVALID', 'a relationship cannot join a record to itself', r.id)
    const k = `${r.subjectId}|${r.predicate}|${r.objectId}`
    if (edgeSeen.has(k)) push('DUPLICATE_RECORD', 'duplicate relationship', r.id)
    edgeSeen.add(k)
  }
  const provById = new Map(sets.provenance.map((p) => [p.id as string, p]))
  for (const c of sets.claims) {
    if (!workOrEntity(c.subjectId)) dangling('subjectId', c.id, c.subjectId)
    let supports = 0
    const seen = new Set<string>()
    for (const s of c.sources) {
      const p = provById.get(s.provenanceId)
      if (!p || p.type !== 'PUBLIC_SOURCE') push('PROVENANCE_INCOMPLETE', 'claim sources must be PUBLIC_SOURCE provenance', c.id)
      if (seen.has(s.provenanceId)) push('DUPLICATE_RECORD', 'duplicate claim source', c.id)
      seen.add(s.provenanceId)
      if (s.link === 'SUPPORTS') supports++
    }
    if (supports === 0) push('PROVENANCE_INCOMPLETE', 'a claim needs at least one SUPPORTS source', c.id)
  }
  const steps = new Map<string, number[]>()
  for (const s of sets['pathway-steps']) {
    if (!is('pathways', s.pathwayId)) dangling('pathwayId', s.id, s.pathwayId)
    if (s.stepType === 'ENTITY') { if (s.targetId === undefined) push('SCHEMA_INVALID', 'ENTITY steps need targetId', s.id); else if (!workOrEntity(s.targetId)) dangling('targetId', s.id, s.targetId) }
    else if (s.targetId !== undefined) push('SCHEMA_INVALID', 'only ENTITY steps carry targetId', s.id)
    steps.set(s.pathwayId, [...(steps.get(s.pathwayId) ?? []), s.position])
  }
  for (const [pid, ps] of steps) if (!ps.sort((a, b) => a - b).every((p, i) => p === i)) push('ORDERING_VIOLATION', 'step positions must be exactly 0..n-1', pid)

  // field-level rights and provenance (§6)
  const referenced = new Set<string>()
  for (const c of sets.claims) for (const s of c.sources) referenced.add(s.provenanceId)
  const licences = new Set(m.licences.map((l) => l.id))
  for (const name of C.SET_NAMES) {
    const shape = RECORDS[name]
    if (!shape.meta) continue
    for (const r of sets[name]) {
      const meta: Rec = r.meta ?? {}
      const expected = new Set(Object.entries(shape.fields).filter(([f, d]) => d.rights && r[f] !== undefined).map(([f]) => f))
      if (shape.assertion) expected.add('assertion')
      for (const f of expected) if (meta[f] === undefined) push('RIGHTS_META_INCOMPLETE', `"${f}" has no rights classification`, `${name}:${r.id}`)
      for (const f of Object.keys(meta)) if (!expected.has(f)) push('RIGHTS_META_INCOMPLETE', `classification for absent "${f}"`, `${name}:${r.id}`)
      for (const [f, e] of Object.entries<Rec>(meta)) {
        const where = `${name}:${r.id}.meta.${f}`
        if ((C.BLOCKED_RIGHTS as readonly string[]).includes(e.rights)) push('RIGHTS_CLASS_NEVER_EXPORTABLE', `${e.rights} may never appear`, where)
        else if (!(C.EXPORTABLE_RIGHTS as readonly string[]).includes(e.rights)) push('RIGHTS_CLASS_INVALID', 'unknown rights class', where)
        for (const pid of e.prov as string[]) { if (!provById.has(pid)) push('PROVENANCE_INCOMPLETE', `provenance ${pid} does not resolve`, where); referenced.add(pid) }
        if (e.rights === 'ARAVIEN_ORIGINAL') {
          if (e.licence === undefined || !licences.has(e.licence)) push('RIGHTS_META_INCOMPLETE', 'ARAVIEN_ORIGINAL needs a declared licence', where)
          if (!m.attribution?.required) push('ATTRIBUTION_MISSING', 'attribution is mandatory', where)
        } else if (e.licence !== undefined) push('RIGHTS_META_INCOMPLETE', 'licence only for ARAVIEN_ORIGINAL', where)
        if (e.rights === 'PUBLIC_DOMAIN_VERIFIED') {
          const v = e.verification ? provById.get(e.verification) : undefined
          if (!v || v.type !== 'VERIFICATION') push('RIGHTS_META_INCOMPLETE', 'PUBLIC_DOMAIN_VERIFIED needs VERIFICATION provenance', where)
          else referenced.add(v.id)
        } else if (e.verification !== undefined) push('RIGHTS_META_INCOMPLETE', 'verification only for PUBLIC_DOMAIN_VERIFIED', where)
      }
    }
  }
  for (const p of sets.provenance) if (!referenced.has(p.id)) push('CONTENT_SET_INCONSISTENT', 'orphan provenance record', p.id)

  // identifier crosswalks (§7). Helix approves no namespace; synthetic x-fixture-* only from development fixtures.
  const byKey = new Map<string, Rec[]>()
  for (const r of sets.identifiers) {
    if (!is('works', r.workId)) dangling('workId', r.id, r.workId)
    const fixtureOk = m.profile === 'development-fixture' && C.FIXTURE_NAMESPACE.test(r.namespace)
    if (!fixtureOk && !C.APPROVED_NAMESPACES.has(r.namespace)) push('NAMESPACE_NOT_ALLOWED', `namespace "${r.namespace}" is not approved`, r.id)
    const k = `${r.namespace}\u0000${r.value}`
    byKey.set(k, [...(byKey.get(k) ?? []), r])
  }
  for (const [k, recs] of byKey) {
    const works = new Set(recs.map((r) => r.workId))
    const amb = recs.filter((r) => r.relation === 'AMBIGUOUS')
    if (amb.length > 0) {
      if (amb.length !== recs.length || works.size < 2 || works.size !== recs.length) push('IDENTIFIER_CONFLICT', `ambiguous identifier ${k.replace('\u0000', ':')} must map only AMBIGUOUS records to distinct works`)
      continue
    }
    if (new Set(recs.filter((r) => r.relation === 'IDENTIFIES' || r.relation === 'IDENTIFIES_MANIFESTATION').map((r) => r.workId)).size > 1) push('IDENTIFIER_CONFLICT', `identifier ${k.replace('\u0000', ':')} identifies several works`)
    const pairs = new Set<string>()
    for (const r of recs) { const pk = `${r.workId}|${r.relation}`; if (pairs.has(pk)) push('DUPLICATE_RECORD', 'duplicate identifier mapping', r.id); pairs.add(pk) }
  }
  revocationRules(m, sets, limits, push)
}

type Push = (code: ContractCode, msg: string, where?: string) => void

function revocationRules(m: Manifest, sets: Sets, limits: C.Limits, push: Push): void {
  const revById = new Map(sets.revocations.map((r) => [r.id as string, r]))
  const tuples = new Set<string>()
  for (const r of sets.revocations) {
    const where = `revocations:${r.id}`
    if (r.effectiveGeneration > m.generation) push('REVOCATION_INCONSISTENT', 'effectiveGeneration is in the future', where)
    const t = `${r.subjectKind}|${r.subjectId}|${r.field ?? ''}|${r.effectiveGeneration}`
    if (tuples.has(t)) push('DUPLICATE_RECORD', 'duplicate revocation', where)
    tuples.add(t)
    if (r.field !== undefined) {
      const f = RECORDS[C.SUBJECT_SET[r.subjectKind]].fields[r.field]
      if (!f || !f.rights) push('REVOCATION_INCONSISTENT', `"${r.field}" is not a revocable field`, where)
      if (r.consumerAction !== 'PURGE_FIELD') push('REVOCATION_INCONSISTENT', 'field revocations use PURGE_FIELD', where)
    } else if (r.consumerAction === 'PURGE_FIELD') push('REVOCATION_INCONSISTENT', 'PURGE_FIELD needs a field', where)
    if (r.supersededBy !== undefined) {
      if (r.consumerAction !== 'REDIRECT') push('REVOCATION_INCONSISTENT', 'supersededBy needs REDIRECT', where)
      if (r.field !== undefined) push('REVOCATION_INCONSISTENT', 'field revocations cannot redirect', where)
      if (r.subjectKind !== 'work' && r.subjectKind !== 'entity') push('REVOCATION_INCONSISTENT', 'only works and entities redirect', where)
      if (r.supersededBy === r.subjectId) push('REDIRECT_CYCLE', 'a record cannot supersede itself', where)
    } else if (r.consumerAction === 'REDIRECT') push('REVOCATION_INCONSISTENT', 'REDIRECT needs supersededBy', where)
    if ((r.reasonClass === 'MERGED' || r.reasonClass === 'SUPERSEDED') && r.supersededBy === undefined) push('REVOCATION_INCONSISTENT', `${r.reasonClass} needs supersededBy`, where)
    if (r.reasonClass === 'DEPENDENCY') {
      const cause = r.causeId ? revById.get(r.causeId) : undefined
      if (!cause) push('REVOCATION_INCONSISTENT', 'DEPENDENCY needs a resolvable causeId', where)
      else if (cause.id === r.id) push('REVOCATION_INCONSISTENT', 'a revocation cannot cause itself', where)
    } else if (r.causeId !== undefined) push('REVOCATION_INCONSISTENT', 'causeId only for DEPENDENCY', where)
  }
  const next = new Map<string, string>()
  for (const r of sets.revocations) if (r.supersededBy !== undefined) next.set(r.subjectId, r.supersededBy)
  for (const start of next.keys()) {
    let cur = start
    const seen = new Set([cur])
    for (let d = 0; next.has(cur); d++) {
      cur = next.get(cur)!
      if (seen.has(cur)) { push('REDIRECT_CYCLE', 'redirect cycle', start); break }
      seen.add(cur)
      if (d + 1 > limits.maxRedirectDepth) { push('REDIRECT_TOO_DEEP', 'redirect chain too deep', start); break }
    }
  }
  const reinstated = new Set<string>()
  for (const ri of sets.reinstatements) {
    const where = `reinstatements:${ri.id}`
    const rev = revById.get(ri.revocationId)
    if (!rev) { push('REINSTATEMENT_INVALID', 'revocationId does not resolve', where); continue }
    if (ri.effectiveGeneration <= rev.effectiveGeneration) push('REINSTATEMENT_INVALID', 'a reinstatement must be strictly later than its revocation', where)
    if (ri.effectiveGeneration > m.generation) push('REINSTATEMENT_INVALID', 'effectiveGeneration is in the future', where)
    if (reinstated.has(ri.revocationId)) push('DUPLICATE_RECORD', 'revocation reinstated twice', where)
    reinstated.add(ri.revocationId)
  }
  const blocked = blockedBy(sets.revocations, sets.reinstatements)
  for (const name of C.SET_NAMES) {
    if (name === 'revocations' || name === 'reinstatements' || name === 'provenance') continue
    for (const r of sets[name]) {
      if (blocked.whole.has(r.id)) push('REVOKED_CONTENT_PRESENT', `${name} ${r.id} is revoked and not reinstated`, `${name}:${r.id}`)
      for (const f of blocked.fields.get(r.id) ?? []) if (r[f] !== undefined) push('REVOKED_CONTENT_PRESENT', `field "${f}" of ${r.id} is revoked`, `${name}:${r.id}`)
    }
  }
  for (const [name, keys] of REF_KEYS) for (const r of sets[name]) for (const k of keys) if (r[k] !== undefined && blocked.whole.has(r[k])) push('REVOKED_CONTENT_PRESENT', `${name} ${r.id} references a revoked subject`, `${name}:${r.id}`)
  for (const g of sets['title-groups']) for (const x of g.memberIds) if (blocked.whole.has(x)) push('REVOKED_CONTENT_PRESENT', 'title group references a revoked work', g.id)
}

export const REF_KEYS: ReadonlyArray<[C.SetName, string[]]> = [
  ['alternate-titles', ['workId']], ['identifiers', ['workId']], ['claims', ['subjectId']], ['relationships', ['subjectId', 'objectId']], ['pathway-steps', ['targetId', 'pathwayId']],
]

/** Subjects with an unreinstated revocation, whole-record and per field. */
export function blockedBy(revocations: Rec[], reinstatements: Rec[]): { whole: Set<string>; fields: Map<string, Set<string>> } {
  const back = new Set(reinstatements.map((r) => r.revocationId as string))
  const whole = new Set<string>()
  const fields = new Map<string, Set<string>>()
  for (const r of revocations) {
    if (back.has(r.id)) continue
    if (r.field === undefined) whole.add(r.subjectId)
    else fields.set(r.subjectId, new Set([...(fields.get(r.subjectId) ?? []), r.field]))
  }
  return { whole, fields }
}
