import * as C from './constants'
import { problem, type ContractCode, type Problem } from './errors'

/**
 * Structural shapes of every contract object, written from the specification's field tables (§4, §5, §6 and the
 * signing/trust documents). A shape check reports SCHEMA_INVALID except where the contract assigns a specific code
 * (an unknown rights class, a forbidden identity basis).
 */
export type Shape =
  | { k: 'uuid' } | { k: 'urn' } | { k: 'ts' } | { k: 'sha256' } | { k: 'url' } | { k: 'bool' }
  | { k: 'int'; min: number; max: number }
  | { k: 'str'; min: number; max: number; re?: RegExp; text?: boolean }
  | { k: 'enum'; of: readonly string[]; code?: ContractCode }
  | { k: 'const'; v: string | number | boolean }
  | { k: 'arr'; of: Shape; min?: number; max: number; unique?: boolean }
  | { k: 'obj'; f: Record<string, Field>; open?: boolean }
export interface Field { s: Shape; opt?: boolean; rights?: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const URN = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
const HEX64 = /^[0-9a-f]{64}$/
const KEYID = /^ed25519:[0-9a-f]{16}$/
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/
const IDVAL = /^[A-Za-z0-9._:/-]{1,128}$/

const uuid: Shape = { k: 'uuid' }
const text = (max: number): Shape => ({ k: 'str', min: 1, max, text: true })
const en = (of: readonly string[], code?: ContractCode): Shape => ({ k: 'enum', of, code })
const req = (s: Shape, rights = false): Field => ({ s, rights })
const opt = (s: Shape, rights = false): Field => ({ s, opt: true, rights })
const keyId: Shape = { k: 'str', min: 1, max: 64, re: KEYID }
const pub43: Shape = { k: 'str', min: 43, max: 43, re: /^[A-Za-z0-9_-]{43}$/ }
const sig86: Shape = { k: 'str', min: 86, max: 86, re: /^[A-Za-z0-9_-]{86}$/ }
const lang: Shape = { k: 'str', min: 2, max: 20, re: LANG }

export const META_ENTRY: Shape = { k: 'obj', f: {
  rights: req(en(C.ALL_RIGHTS, 'RIGHTS_CLASS_INVALID')),
  prov: req({ k: 'arr', of: uuid, min: 1, max: 16, unique: true }),
  licence: opt({ k: 'str', min: 1, max: 64, re: TOKEN }),
  verification: opt(uuid),
} }

export interface RecordShape { fields: Record<string, Field>; assertion: boolean; meta: boolean }
const rec = (fields: Record<string, Field>, o: { assertion?: boolean; meta?: boolean } = {}): RecordShape => ({ fields, assertion: !!o.assertion, meta: o.meta ?? true })

export const RECORDS: Record<C.SetName, RecordShape> = {
  works: rec({
    id: req(uuid),
    workType: req({ k: 'obj', f: { family: req(en(C.FAMILIES)), format: req(en(C.FORMATS)) } }, true),
    title: req(text(300), true), originalTitle: opt(text(300), true), primaryLanguage: opt(lang, true),
    year: opt({ k: 'int', min: -3000, max: 3000 }, true), countryOrRegionText: opt(text(200), true), summary: opt(text(2000), true),
  }),
  entities: rec({
    id: req(uuid), entityKind: req(en(C.ENTITY_KINDS)), name: req(text(300), true), summary: opt(text(2000), true),
    startYear: opt({ k: 'int', min: -10000, max: 3000 }, true), endYear: opt({ k: 'int', min: -10000, max: 3000 }, true),
  }),
  'alternate-titles': rec({ id: req(uuid), workId: req(uuid), text: req(text(300), true), aliasType: req(en(C.ALIAS_TYPES)), language: opt(lang, true) }, { assertion: true }),
  identifiers: rec({
    id: req(uuid), workId: req(uuid), namespace: req({ k: 'str', min: 2, max: 40, re: /^[a-z][a-z0-9-]{1,39}$/ }),
    value: req({ k: 'str', min: 1, max: 128, re: IDVAL }, true), relation: req(en(C.ID_RELATIONS)), basis: req(en(C.ID_BASES, 'IDENTITY_BASIS_FORBIDDEN')),
  }, { assertion: true }),
  'title-groups': rec({ id: req(uuid), groupType: req(en(C.GROUP_TYPES)), memberIds: req({ k: 'arr', of: uuid, min: 2, max: 200, unique: true }), representativeId: opt(uuid) }, { assertion: true }),
  claims: rec({
    id: req(uuid), subjectId: req(uuid), kind: req(en(C.CLAIM_KINDS)), text: req(text(1200), true), confidence: req(en(C.CONFIDENCES)),
    sources: req({ k: 'arr', min: 1, max: 16, of: { k: 'obj', f: { provenanceId: req(uuid), link: req(en(C.SOURCE_LINKS)) } } }),
  }),
  relationships: rec({ id: req(uuid), subjectId: req(uuid), predicate: req(en(C.PREDICATES)), objectId: req(uuid), publicNote: opt(text(600), true) }, { assertion: true }),
  pathways: rec({ id: req(uuid), title: req(text(300), true), summary: opt(text(2000), true), difficulty: opt(en(C.DIFFICULTIES)) }),
  'pathway-steps': rec({
    id: req(uuid), pathwayId: req(uuid), position: req({ k: 'int', min: 0, max: 100000 }), stepType: req(en(C.STEP_TYPES)), targetId: opt(uuid),
    sectionTitle: opt(text(300), true), narration: opt(text(2000), true),
  }, { assertion: true }),
  provenance: rec({ id: req(uuid), type: req(en(C.PROVENANCE_TYPES)), label: req(text(300)), citation: opt(text(1200)), url: opt({ k: 'url' }), ref: opt({ k: 'str', min: 1, max: 128, re: IDVAL }) }, { meta: false }),
  revocations: rec({
    id: req(uuid), subjectKind: req(en(C.SUBJECT_KINDS)), subjectId: req(uuid), field: opt({ k: 'str', min: 1, max: 64, re: /^[A-Za-z][A-Za-z0-9]{0,63}$/ }),
    reasonClass: req(en(C.REASON_CLASSES)), effectiveGeneration: req({ k: 'int', min: 1, max: 1_000_000 }), supersededBy: opt(uuid), causeId: opt(uuid),
    consumerAction: req(en(C.CONSUMER_ACTIONS)),
  }, { meta: false }),
  reinstatements: rec({ id: req(uuid), revocationId: req(uuid), authorizationRef: req({ k: 'str', min: 1, max: 128, re: IDVAL }), effectiveGeneration: req({ k: 'int', min: 1, max: 1_000_000 }) }, { meta: false }),
}

/** Full object shape of a record (declared fields plus its `meta`), open only for extensible kinds. */
export function recordShape(set: C.SetName, open: boolean): Shape {
  const r = RECORDS[set]
  const f: Record<string, Field> = { ...r.fields }
  if (r.meta) {
    const m: Record<string, Field> = {}
    for (const [name, def] of Object.entries(r.fields)) if (def.rights) m[name] = { s: META_ENTRY, opt: true }
    if (r.assertion) m.assertion = { s: META_ENTRY, opt: true }
    f.meta = req({ k: 'obj', f: m })
  }
  return { k: 'obj', f, open }
}

export const MANIFEST: Shape = { k: 'obj', f: {
  contract: req({ k: 'const', v: C.CONTRACT }),
  schemaVersion: req({ k: 'str', min: 5, max: 11, re: /^\d{1,3}\.\d{1,3}\.\d{1,3}$/ }),
  requiredFeatures: req({ k: 'arr', of: { k: 'str', min: 1, max: 64, re: TOKEN }, max: 16, unique: true }),
  profile: req(en(['development-fixture', 'production'])),
  notices: req({ k: 'arr', of: text(300), max: 8 }),
  packageId: req({ k: 'urn' }),
  generation: req({ k: 'int', min: 1, max: 1_000_000 }),
  previous: opt({ k: 'obj', f: { generation: req({ k: 'int', min: 1, max: 1_000_000 }), manifestSha256: req({ k: 'sha256' }) } }),
  publishedAt: req({ k: 'ts' }),
  expiresAt: opt({ k: 'ts' }),
  producer: req({ k: 'obj', f: { publisherId: req({ k: 'urn' }), name: req(text(100)), exporter: req(text(100)) } }),
  signingKeyId: req(keyId),
  keyRotation: opt({ k: 'obj', f: { fromKeyId: req(keyId), toKeyId: req(keyId), toPublicKey: req(pub43) } }),
  policy: req({ k: 'obj', f: { policyVersion: req(text(64)), vocabularyVersion: req(text(64)) } }),
  attribution: req({ k: 'obj', f: { required: req({ k: 'const', v: true }), producerName: req(text(100)), statement: req(text(1000)), url: opt({ k: 'url' }) } }),
  licences: req({ k: 'arr', max: 16, of: { k: 'obj', f: { id: req({ k: 'str', min: 1, max: 64, re: TOKEN }), name: req(text(200)), url: opt({ k: 'url' }) } } }),
  objectSets: req({ k: 'arr', min: 12, max: 12, of: { k: 'obj', f: {
    name: req(en(C.SET_NAMES)), path: req({ k: 'str', min: 1, max: 64, re: /^objects\/[a-z-]+\.jsonl$/ }), sha256: req({ k: 'sha256' }),
    bytes: req({ k: 'int', min: 0, max: 64 * 1024 * 1024 }), records: req({ k: 'int', min: 0, max: 1_000_000 }),
  } } }),
} }

export const SIGNATURE: Shape = { k: 'obj', f: {
  contract: req({ k: 'const', v: C.CONTRACT }), algorithm: req({ k: 'const', v: 'ed25519' }), keyId: req(keyId), signature: req(sig86),
  rotation: opt({ k: 'obj', f: { fromKeyId: req(keyId), signature: req(sig86) } }),
} }

export const TRUST_ROOT: Shape = { k: 'obj', f: {
  contract: req({ k: 'const', v: C.TRUST_ROOT_CONTRACT }), version: req({ k: 'const', v: 1 }), environment: req(en(['development', 'production'])),
  publisherId: req({ k: 'urn' }), packageId: req({ k: 'urn' }),
  keys: req({ k: 'arr', min: 1, max: 16, of: { k: 'obj', f: {
    keyId: req(keyId), algorithm: req({ k: 'const', v: 'ed25519' }), publicKey: req(pub43),
    fingerprint: req({ k: 'str', min: 71, max: 71, re: /^sha256:[0-9a-f]{64}$/ }), status: req(en(['active', 'retired', 'revoked'])),
    validFromGeneration: req({ k: 'int', min: 1, max: 1_000_000 }), validToGeneration: opt({ k: 'int', min: 1, max: 1_000_000 }),
  } } }),
} }

const MAX_PROBLEMS = 50
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Appends every structural problem of `v` (bounded). `tolerant` = newer MINOR: unknown fields allowed only in open objects. */
export function check(s: Shape, v: unknown, at: string, tolerant: boolean, out: Problem[]): void {
  if (out.length >= MAX_PROBLEMS) return
  const bad = (m: string) => { out.push(problem('SCHEMA_INVALID', m, at)) }
  switch (s.k) {
    case 'uuid': if (typeof v !== 'string' || !UUID.test(v)) bad('expected a lowercase UUID'); return
    case 'urn': if (typeof v !== 'string' || !URN.test(v)) bad('expected urn:uuid'); return
    case 'sha256': if (typeof v !== 'string' || !HEX64.test(v)) bad('expected lowercase hex SHA-256'); return
    case 'bool': if (typeof v !== 'boolean') bad('expected a boolean'); return
    case 'const': if (v !== s.v) bad(`must equal ${JSON.stringify(s.v)}`); return
    case 'int':
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) bad('expected an integer')
      else if (v < s.min || v > s.max) bad('integer out of range')
      return
    case 'enum': if (typeof v !== 'string' || !s.of.includes(v)) out.push(problem(s.code ?? 'SCHEMA_INVALID', 'not an allowed value', at)); return
    case 'ts': {
      if (typeof v !== 'string' || !TS.test(v)) { bad('expected YYYY-MM-DDTHH:MM:SSZ'); return }
      const d = new Date(v)
      if (Number.isNaN(d.getTime()) || `${d.toISOString().slice(0, 19)}Z` !== v) bad('not a real instant')
      return
    }
    case 'str':
      if (typeof v !== 'string') { bad('expected a string'); return }
      if (v.length < s.min || v.length > s.max) { bad('string length out of range'); return }
      if (v.normalize('NFC') !== v) { bad('string is not NFC'); return }
      if (s.text && C.UNSAFE_TEXT.test(v)) { bad('unsafe code points in text'); return }
      if (s.text && v.trim() !== v) { bad('leading or trailing whitespace'); return }
      if (s.re && !s.re.test(v)) bad('pattern mismatch')
      return
    case 'url': {
      if (typeof v !== 'string' || v.length > 2000 || C.UNSAFE_TEXT.test(v) || /\s/.test(v)) { bad('expected a URL'); return }
      // Parsed only to classify it. A URL in a package is descriptive data: Helix never fetches or follows it.
      let u: URL
      try { u = new URL(v) } catch { bad('not a URL'); return }
      if (u.protocol !== 'https:') bad('only https URLs')
      else if (u.username || u.password) bad('URL embeds credentials')
      return
    }
    case 'arr':
      if (!Array.isArray(v)) { bad('expected an array'); return }
      if (v.length > s.max || v.length < (s.min ?? 0)) { bad('array length out of range'); return }
      v.forEach((x, i) => check(s.of, x, `${at}[${i}]`, tolerant, out))
      if (s.unique) {
        const seen = new Set<string>()
        for (const x of v) { const key = typeof x === 'string' ? x : JSON.stringify(x); if (seen.has(key)) { bad('items must be unique'); break } seen.add(key) }
      }
      return
    case 'obj':
      if (!isObj(v)) { bad('expected an object'); return }
      for (const [name, f] of Object.entries(s.f)) {
        if (!Object.prototype.hasOwnProperty.call(v, name)) { if (!f.opt) out.push(problem('SCHEMA_INVALID', `missing field "${name}"`, at)); continue }
        check(f.s, v[name], `${at}.${name}`, tolerant, out)
      }
      if (!(tolerant && s.open)) for (const key of Object.keys(v)) if (!(key in s.f)) out.push(problem('SCHEMA_INVALID', `unknown field "${key}"`, at))
      return
  }
}
