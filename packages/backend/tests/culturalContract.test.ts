import { describe, it, expect } from 'vitest'
import {
  activate, acknowledge, advanceAnchor, anchorOf, assess, availability, buildView, canonical, newState, parseStrict, readTar, rollback,
  verifyPackage, LIMITS, ContractError, type ConsumerState, type PackageFiles,
} from '../src/services/cultural/contract'
import { E, NOTICE, REV, W, baseSets, buildPackage, devKey, standardStream, tar, tarOf, trustRoot, uid, type Sets } from './helpers/culturalFixtures'

/**
 * Layer 1: Helix self-contained qualification of the independent contract implementation, on Helix-authored synthetic
 * packages signed with disposable keys. Runs without any private repository. It does NOT prove cross-product
 * conformance; that is Layer 2 (culturalConformance.test.ts, frozen Aravien fixtures, NOT_RUN when absent).
 */
const NOW = new Date('2026-12-10T00:00:00Z')
const k1 = devKey(), k2 = devKey(), stranger = devKey()
const TR = trustRoot([{ k: k1 }])
const fresh = (): ConsumerState => newState(TR.publisherId, TR.packageId)
const code = (files: PackageFiles, o: { trust?: unknown; env?: 'development' | 'production'; now?: Date; state?: ConsumerState } = {}) => {
  const r = activate(o.state ?? fresh(), files, { trustRoot: o.trust ?? TR, now: o.now ?? NOW, environment: o.env ?? 'development' })
  return r.ok ? 'ACCEPTED' : r.problems[0].code
}
const g1 = (o: Partial<Parameters<typeof buildPackage>[0]> = {}) => buildPackage({ key: k1, generation: 1, ...o }).files
const withSets = (f: (s: Sets) => void) => { const s = baseSets(); f(s); return g1({ sets: s }) }
const enc = (s: string) => new TextEncoder().encode(s)

describe('canonical serialization and strict JSON', () => {
  it('canonical form sorts keys, escapes minimally and refuses non-NFC, floats, -0 and undefined', () => {
    expect(canonical({ b: 1, a: 'x\n"é', c: [true, { z: 0, y: -2 }] })).toBe('{"a":"x\\n\\"é","b":1,"c":[true,{"y":-2,"z":0}]}')
    expect(() => canonical('é')).toThrow(ContractError)
    expect(() => canonical(1.5)).toThrow(ContractError)
    expect(() => canonical(-0)).toThrow(ContractError)
    expect(() => canonical({ a: undefined })).toThrow(ContractError)
  })
  it.each([
    ['{"a":1,"a":2}', 'DUPLICATE_KEY'], ['{"a":null}', 'SCHEMA_INVALID'], ['{"a":1.0}', 'SCHEMA_INVALID'], ['{"a":1e3}', 'SCHEMA_INVALID'],
    ['{"a":-0}', 'SCHEMA_INVALID'], ['{"a":9007199254740993}', 'SCHEMA_INVALID'], ['{"__proto__":1}', 'SCHEMA_INVALID'], ['{"a":"\\ud800"}', 'SCHEMA_INVALID'],
    ['[[[[[[[[[[1]]]]]]]]]]', 'DEPTH_EXCEEDED'], ['{"a":1} x', 'PARSE_ERROR'], ['{"a":"\u0001"}', 'PARSE_ERROR'], ['﻿{}', 'PARSE_ERROR'],
  ])('strict parser refuses %s with %s', (text, want) => {
    let got = 'ACCEPTED'
    try { parseStrict(text, LIMITS) } catch (e) { got = (e as ContractError).code }
    expect(got).toBe(want)
  })
  it('refuses over-long strings and arrays', () => {
    expect(() => parseStrict(JSON.stringify('x'.repeat(LIMITS.maxStringChars + 1)), LIMITS)).toThrow(/string too long/)
    expect(() => parseStrict(JSON.stringify(Array(LIMITS.maxArrayItems + 1).fill(1)), LIMITS)).toThrow(/array too long/)
  })
  it('a record re-serialized with whitespace is NON_CANONICAL; a non-sorted file is ORDERING_VIOLATION', () => {
    expect(code(g1({ lines: (n, l) => (n === 'works' ? [l[0].replace(':', ': '), ...l.slice(1)] : l) }))).toBe('NON_CANONICAL')
    expect(code(g1({ lines: (n, l) => (n === 'works' ? [...l].reverse() : l) }))).toBe('ORDERING_VIOLATION')
  })
  it('invalid UTF-8 is refused before parsing', () => {
    expect(code(g1({ after: (f) => { const b = f.get('objects/works.jsonl')!; f.set('objects/works.jsonl', b) }, lines: (n, l) => l }))).toBe('ACCEPTED')
    const bad = g1()
    bad.set('manifest.json', new Uint8Array([0x7b, 0xff, 0x7d]))
    expect(code(bad)).toBe('PARSE_ERROR')
  })
})

describe('signature and trust', () => {
  it('accepts a correctly signed synthetic package', () => expect(code(g1())).toBe('ACCEPTED'))
  it('a flipped content byte is CHECKSUM_MISMATCH; a forged signature SIGNATURE_INVALID; an unknown key UNTRUSTED_KEY', () => {
    expect(code(g1({ after: (f) => { const b = Uint8Array.from(f.get('objects/works.jsonl')!); b[10] ^= 1; f.set('objects/works.jsonl', b) } }))).toBe('CHECKSUM_MISMATCH')
    expect(code(g1({ signWith: stranger }))).toBe('SIGNATURE_INVALID')
    expect(code(buildPackage({ key: stranger, generation: 1 }).files)).toBe('UNTRUSTED_KEY')
    expect(code(g1({ after: (f) => f.set('manifest.json', enc(new TextDecoder().decode(f.get('manifest.json')!).replace('"generation":1', '"generation":2'))) }))).not.toBe('ACCEPTED')
  })
  it('the manifest byte and record counts must match the files', () => {
    expect(code(g1({ manifest: (m) => { (m.objectSets as Array<Record<string, unknown>>)[0].records = 99 } }))).not.toBe('ACCEPTED')
  })
  it('retired keys stop at their window, revoked keys verify nothing, mismatched fingerprints are refused', () => {
    expect(code(buildPackage({ key: k1, generation: 2, previousSha: 'a'.repeat(64) }).files, { trust: trustRoot([{ k: k1, to: 1, status: 'retired' }]) })).toBe('KEY_NOT_ACTIVE_FOR_GENERATION')
    expect(code(g1(), { trust: trustRoot([{ k: k1, status: 'revoked' }]) })).toBe('KEY_REVOKED')
    const bad = trustRoot([{ k: k1 }]); bad.keys[0].fingerprint = 'sha256:' + '0'.repeat(64)
    expect(code(g1(), { trust: bad })).toBe('TRUST_ROOT_FINGERPRINT_MISMATCH')
    expect(code(g1(), { trust: trustRoot([{ k: k1 }], { publisherId: `urn:uuid:${uid('other')}` }) })).toBe('PUBLISHER_MISMATCH')
  })
  it('a rotation block the manifest does not declare is refused', () => {
    expect(code(g1({ signatureExtra: { rotation: { fromKeyId: k1.keyId, signature: 'A'.repeat(86) } } }))).toBe('ROTATION_ENDORSEMENT_INVALID')
  })
})

describe('profiles: development fixtures never reach a production consumer', () => {
  it('a production consumer refuses development packages and development trust roots', () => {
    expect(code(g1(), { env: 'production' })).toBe('PROFILE_NOT_ALLOWED')
    const prodPkg = g1({ profile: 'production' })
    expect(code(prodPkg, { env: 'production' })).toBe('TRUST_ROOT_INVALID')
    expect(code(prodPkg)).toBe('PROFILE_NOT_ALLOWED')
  })
  it('a development package without the development notice is refused', () => {
    expect(code(g1({ manifest: (m) => { m.notices = ['nothing to see'] } }))).toBe('PROFILE_NOT_ALLOWED')
    expect(NOTICE).toContain('DEVELOPMENT FIXTURE')
  })
})

describe('rights and provenance', () => {
  it.each([
    ['blocked class', (s: Sets) => { (s.works[0].meta as Record<string, Record<string, unknown>>).title.rights = 'THIRD_PARTY_RESTRICTED' }, 'RIGHTS_CLASS_NEVER_EXPORTABLE'],
    ['unknown class', (s: Sets) => { (s.works[0].meta as Record<string, Record<string, unknown>>).title.rights = 'MAYBE' }, 'RIGHTS_CLASS_INVALID'],
    ['missing meta', (s: Sets) => { delete (s.works[0].meta as Record<string, unknown>).title }, 'RIGHTS_META_INCOMPLETE'],
    ['original without licence', (s: Sets) => { const w = s.works.find((x) => x.id === W.lantern)!; delete ((w.meta as Record<string, Record<string, unknown>>).summary).licence }, 'RIGHTS_META_INCOMPLETE'],
    ['orphan provenance', (s: Sets) => { s.provenance.push({ id: uid('prov:orphan'), type: 'STUDIO_RECORD', label: 'Orphan' }) }, 'CONTENT_SET_INCONSISTENT'],
    ['claim without support', (s: Sets) => { (s.claims[0].sources as Array<Record<string, string>>)[0].link = 'CONTEXTUALIZES' }, 'PROVENANCE_INCOMPLETE'],
    ['forbidden key', (s: Sets) => { s.works[0].internalNotes = 'x' }, 'FORBIDDEN_KEY'],
    ['dangling reference', (s: Sets) => { s.relationships[0].objectId = uid('nowhere') }, 'DANGLING_REFERENCE'],
    ['duplicate id', (s: Sets) => { s.entities[1].id = s.entities[0].id }, 'DUPLICATE_ID'],
  ])('%s', (_n, mutate, want) => expect(code(withSets(mutate))).toBe(want))
  it('attribution is mandatory', () => expect(code(g1({ manifest: (m) => { (m.attribution as Record<string, unknown>).required = false } }))).toBe('SCHEMA_INVALID'))
  it('the view strips fields whose class the consumer policy does not allow and keeps attribution', () => {
    const r = activate(fresh(), g1(), { trustRoot: TR, now: NOW, environment: 'development' })
    const v = buildView(r.pkg!, r.state, ['FACTUAL'])
    expect(v.records.works.find((w) => w.id === W.lantern)!.summary).toBeUndefined()
    expect(v.strippedByRights.some((x) => x.field === 'summary' && x.rights === 'ARAVIEN_ORIGINAL')).toBe(true)
    expect(v.attribution.required).toBe(true)
  })
})

describe('identity validation', () => {
  it.each([
    ['real namespace (tmdb) is never approved', (s: Sets) => { s.identifiers[0].namespace = 'tmdb' }, 'NAMESPACE_NOT_ALLOWED'],
    ['an unregistered namespace', (s: Sets) => { s.identifiers[0].namespace = 'helix-local' }, 'NAMESPACE_NOT_ALLOWED'],
    ['title and year as identity basis', (s: Sets) => { s.identifiers[0].basis = 'TITLE_YEAR' }, 'IDENTITY_BASIS_FORBIDDEN'],
    ['one identifier claimed by two works', (s: Sets) => { s.identifiers[1].value = 'LK-1961' }, 'IDENTIFIER_CONFLICT'],
    ['an ambiguous identifier mixed with IDENTIFIES', (s: Sets) => { s.identifiers[3].relation = 'IDENTIFIES' }, 'IDENTIFIER_CONFLICT'],
  ])('%s', (_n, mutate, want) => expect(code(withSets(mutate))).toBe(want))
  it('a fixture namespace is refused in a production-profile package', () => {
    expect(code(g1({ profile: 'production' }), { trust: trustRoot([{ k: k1 }], { environment: 'production' }) })).toBe('NAMESPACE_NOT_ALLOWED')
  })
})

describe('import safety (transport and bounds)', () => {
  const files = g1()
  it('the exact file set is required', () => {
    const missing = new Map(files); missing.delete('signature.json')
    expect(code(missing)).toBe('FILE_SET_MISMATCH')
    const extra = new Map(files); extra.set('objects/notes.jsonl', new Uint8Array())
    expect(code(extra)).toBe('FILE_SET_MISMATCH')
  })
  it('a well-formed archive reads back identically', () => {
    const back = readTar(tarOf(files))
    expect(code(back)).toBe('ACCEPTED')
  })
  it.each([
    ['path traversal', [{ name: '../manifest.json', data: enc('{}') }], 'ARCHIVE_UNSAFE_PATH'],
    ['absolute path', [{ name: '/etc/manifest.json', data: enc('{}') }], 'ARCHIVE_UNSAFE_PATH'],
    ['symbolic link', [{ name: 'manifest.json', data: new Uint8Array(), type: '2', linkname: '/etc/passwd' }], 'ARCHIVE_UNSUPPORTED_ENTRY'],
    ['hard link', [{ name: 'manifest.json', data: new Uint8Array(), type: '1', linkname: 'signature.json' }], 'ARCHIVE_UNSUPPORTED_ENTRY'],
    ['device', [{ name: 'manifest.json', data: new Uint8Array(), type: '3' }], 'ARCHIVE_UNSUPPORTED_ENTRY'],
    ['ustar prefix', [{ name: 'manifest.json', data: enc('{}'), prefix: 'x' }], 'ARCHIVE_UNSUPPORTED_ENTRY'],
    ['duplicate entry', [{ name: 'manifest.json', data: enc('{}') }, { name: 'manifest.json', data: enc('{}') }], 'DUPLICATE_ENTRY'],
    ['unexpected entry', [{ name: 'run.sh', data: enc('echo') }], 'FILE_SET_MISMATCH'],
  ])('archive: %s', (_n, entries, want) => {
    let got = 'ACCEPTED'
    try { readTar(tar(entries as never)) } catch (e) { got = (e as ContractError).code }
    expect(got).toBe(want)
  })
  it('trailing data and truncated archives are malformed', () => {
    const t = tarOf(files)
    const trailing = new Uint8Array(t.length + 512); trailing.set(t); trailing[t.length + 10] = 1
    expect(() => readTar(trailing)).toThrow(/after the end-of-archive|multiple of 512/)
    expect(() => readTar(t.subarray(0, 1024))).toThrow(ContractError)
  })
  it('size bounds are checked before content is read', () => {
    const big = new Map(files); big.set('objects/works.jsonl', new Uint8Array(LIMITS.maxFileBytes + 1))
    expect(code(big)).toBe('FILE_TOO_LARGE')
    expect(code(g1({ lines: (n, l) => (n === 'works' ? l.map((x) => x.replace('"An invented keeper', `"${'x'.repeat(140_000)}`)) : l) }))).toBe('LINE_TOO_LONG')
  })
  it('version gates: another MAJOR and any unknown required feature are refused', () => {
    expect(code(g1({ schemaVersion: '2.0.0' }))).toBe('UNSUPPORTED_MAJOR_VERSION')
    expect(code(g1({ manifest: (m) => { m.requiredFeatures = ['time-travel'] } }))).toBe('UNKNOWN_REQUIRED_FEATURE')
  })
  it('a newer MINOR may extend only descriptive records, and the unknown field is dropped', () => {
    const s = baseSets(); s.works[0].futureField = 'kept out'
    const r = activate(fresh(), g1({ sets: s, schemaVersion: '1.1.0' }), { trustRoot: TR, now: NOW, environment: 'development' })
    expect(r.ok).toBe(true)
    expect(r.pkg!.sets.works.every((w) => !('futureField' in w))).toBe(true)
    const s2 = baseSets(); s2.identifiers[0].futureField = 'x'
    expect(code(g1({ sets: s2, schemaVersion: '1.1.0' }))).toBe('SCHEMA_INVALID')
    expect(code(g1({ schemaVersion: '1.1.0', manifest: (m) => { m.future = 1 } }))).toBe('SCHEMA_INVALID')
  })
})

describe('state: replay, downgrade, equivocation, chain, expiry, rotation', () => {
  const st = standardStream(k1, k2)
  const run = (pkgs: PackageFiles[], o: { trust?: unknown; now?: Date } = {}) => {
    let s = fresh(); const out: string[] = []
    for (const p of pkgs) { const r = activate(s, p, { trustRoot: o.trust ?? TR, now: o.now ?? NOW, environment: 'development' }); out.push(r.ok ? 'ACCEPTED' : r.problems[0].code); s = r.state }
    return { out, s }
  }
  it('in-order generations are accepted; replay and downgrade are refused', () => {
    expect(run([st.g1.files, st.g2.files, st.g3.files, st.g4.files]).out).toEqual(['ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'ACCEPTED'])
    expect(run([st.g1.files, st.g1.files]).out).toEqual(['ACCEPTED', 'REPLAY'])
    expect(run([st.g1.files, st.g3.files, st.g2.files]).out).toEqual(['ACCEPTED', 'ACCEPTED', 'DOWNGRADE'])
  })
  it('a different package for an accepted generation is EQUIVOCATION; a forked predecessor CHAIN_MISMATCH', () => {
    const s = run([st.g1.files, st.g2.files]).s
    const other2 = buildPackage({ key: k1, generation: 2, previousSha: st.g1.manifestSha256, publishedAt: '2026-12-02T01:00:00Z' })
    expect(code(other2.files, { state: { ...s, highestSeenGeneration: 3 } })).toBe('EQUIVOCATION')
    const fork3 = buildPackage({ key: k1, generation: 3, previousSha: 'b'.repeat(64) })
    expect(code(fork3.files, { state: s })).toBe('CHAIN_MISMATCH')
  })
  it('skipped generations are allowed and the cumulative ledger still applies', () => {
    const { out, s } = run([st.g1.files, st.g4.files])
    expect(out).toEqual(['ACCEPTED', 'ACCEPTED'])
    expect(s.ledger.revocations[REV.suppressRemake]).toBeTruthy()
  })
  it('a package that drops or alters a held revocation is LEDGER_REGRESSION; revoked content cannot return silently', () => {
    const s = run([st.g1.files, st.g2.files, st.g3.files]).s
    const s4 = baseSets() // no ledger at all
    expect(code(buildPackage({ key: k1, generation: 4, previousSha: st.g3.manifestSha256, sets: s4 }).files, { state: s })).toBe('LEDGER_REGRESSION')
  })
  it('expiry: an expired package is refused; an active one past expiry becomes EXPIRED, never shown', () => {
    expect(code(g1({ expiresAt: '2026-12-05T00:00:00Z' }))).toBe('EXPIRED')
    const p = buildPackage({ key: k1, generation: 1, expiresAt: '2026-12-20T00:00:00Z' })
    const r = activate(fresh(), p.files, { trustRoot: TR, now: NOW, environment: 'development' })
    expect(r.ok).toBe(true)
    const a = anchorOf(r.state)
    const active = { generation: 1, publishedAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-20T00:00:00Z' }
    expect(availability(r.state, { anchor: a, active, now: NOW }).status).toBe('AVAILABLE')
    expect(availability(r.state, { anchor: a, active, now: new Date('2026-12-21T00:00:00Z') }).status).toBe('EXPIRED')
    expect(code(g1({ publishedAt: '2027-06-01T00:00:00Z' }))).toBe('PUBLISHED_IN_FUTURE')
  })
  it('rotation: an endorsed new key is only a PROPOSAL until an administrator adds it; then the ledger is unchanged', () => {
    const before = run([st.g1.files, st.g2.files, st.g3.files, st.g4.files])
    const p = activate(before.s, st.g5.files, { trustRoot: TR, now: NOW, environment: 'development' })
    expect(p.problems[0].code).toBe('ROTATION_PROPOSED')
    expect(p.verdict.rotation!.toFingerprint).toBe(k2.fingerprint)
    expect(p.state).toBe(before.s)
    const after = activate(before.s, st.g5.files, { trustRoot: trustRoot([{ k: k1 }, { k: k2, from: 5 }]), now: NOW, environment: 'development' })
    expect(after.ok).toBe(true)
    expect(Object.keys(after.state.ledger.revocations).sort()).toEqual(Object.keys(before.s.ledger.revocations).sort())
    // a rotation endorsed by a stranger is not even a proposal
    const bogus = buildPackage({ key: k2, generation: 5, previousSha: st.g4.manifestSha256, sets: st.g4 ? undefined : undefined, rotation: { from: stranger } })
    expect(code(bogus.files, { state: before.s })).toBe('ROTATION_ENDORSEMENT_INVALID')
  })
})

describe('revocation persistence, acknowledgement and rollback', () => {
  const st = standardStream(k1, k2)
  const chain = () => {
    let s = fresh()
    const pk: Record<number, ReturnType<typeof activate>['pkg']> = {}
    for (const [g, p] of [[1, st.g1], [2, st.g2], [3, st.g3], [4, st.g4]] as const) { const r = activate(s, p.files, { trustRoot: TR, now: NOW, environment: 'development' }); s = r.state; pk[g] = r.pkg }
    return { s, pk }
  }
  it('rollback to generation 1 never brings the suppressed work or the withdrawn field back', () => {
    const { s, pk } = chain()
    const back = rollback(s, 1)
    expect(back.highestSeenGeneration).toBe(4)
    const v = buildView(pk[1]!, back)
    expect(v.records.works.some((w) => w.id === W.lanternRemake)).toBe(false)
    expect(v.records.works.find((w) => w.id === W.lantern)!.summary).toBeUndefined()
    expect(v.records.relationships.some((r) => r.id === uid('rel:remake'))).toBe(false)
    expect(() => rollback(s, 9)).toThrow(/not retained/)
  })
  it('a SUPPRESSION reinstatement is withheld until a local administrator acknowledges it', () => {
    const { s, pk } = chain()
    const v = buildView(pk[4]!, s)
    expect(v.withheldAwaitingAck.some((x) => x.id === W.lanternRemake)).toBe(true)
    expect(v.records.works.some((w) => w.id === W.lanternRemake)).toBe(false)
    const acked = acknowledge(s, REV.reinstate)
    expect(buildView(pk[4]!, acked).records.works.some((w) => w.id === W.lanternRemake)).toBe(true)
    expect(() => acknowledge(s, uid('nope'))).toThrow(/unknown reinstatement/)
  })
  it('entities and relationships referencing a revoked subject cascade out of the view', () => {
    const { s, pk } = chain()
    const v = buildView(pk[3]!, s)
    expect(v.records.entities.some((e) => e.id === E.director)).toBe(true)
    expect(v.records['pathway-steps'].every((x) => x.targetId !== W.lanternRemake)).toBe(true)
  })
})

describe('backup restoration reconciliation (anchor)', () => {
  const st = standardStream(k1, k2)
  it('older state, missing anchor, divergence and recovery by a newer import', () => {
    let s = fresh(); let anchor: ReturnType<typeof advanceAnchor> | undefined
    const imp = (p: PackageFiles) => { const r = activate(s, p, { trustRoot: TR, now: NOW, environment: 'development' }); expect(r.ok).toBe(true); s = r.state; anchor = advanceAnchor(anchor, s) }
    imp(st.g1.files); imp(st.g2.files)
    const backup = structuredClone(s)
    imp(st.g3.files)
    expect(assess(s, anchor).status).toBe('CURRENT')
    s = structuredClone(backup) // an older Home database is restored; the anchor survives outside it
    expect(assess(s, anchor).status).toBe('RESTORED_OLDER')
    expect(availability(s, { anchor, active: { generation: 2, publishedAt: '2026-12-02T00:00:00Z' }, now: NOW }).status).toBe('RECONCILIATION_REQUIRED')
    expect(() => advanceAnchor(anchor, s)).toThrow(/backwards/)
    imp(st.g4.files) // the newer package carries the cumulative ledger: reconciled, nothing resurrected
    expect(assess(s, anchor).status).toBe('CURRENT')
    expect(s.ledger.revocations[REV.suppressRemake]).toBeTruthy()
    expect(assess(s, undefined).status).toBe('ANCHOR_MISSING')
    const diverged = structuredClone(s); delete diverged.ledger.revocations[REV.dropSummary]; diverged.ledger.revocations[uid('x')] = { id: uid('x') }
    expect(assess(diverged, anchor).status).toBe('LEDGER_DIVERGED')
  })
  it('an offline consumer never claims to know revocations newer than its latest package', () => {
    const r = activate(fresh(), st.g1.files, { trustRoot: TR, now: NOW, environment: 'development' })
    const a = availability(r.state, { anchor: anchorOf(r.state), active: { generation: 1, publishedAt: '2026-12-01T00:00:00Z' }, now: NOW })
    expect(a.status).toBe('AVAILABLE')
    expect(a.reason).toMatch(/later revocations are unknown/)
    expect(a.freshness!.asOfPublishedAt).toBe('2026-12-01T00:00:00Z')
  })
  it('a synthetic package verifies with the plain verifier as well (stateless)', () => {
    expect(verifyPackage(st.g1.files, { trustRoot: TR, now: NOW, environment: 'development' }).ok).toBe(true)
  })
})
