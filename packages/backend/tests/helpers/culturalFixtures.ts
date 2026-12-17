/**
 * Helix-authored SYNTHETIC cultural packages (Layer 1 qualification). Every title, name and claim is invented.
 * Signing keys are disposable: generated in memory for one test run, never written anywhere. Nothing here is derived
 * from Aravien fixtures; the packages are built from the published specification only.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { canonical, canonicalBytes, SET_NAMES, setPath, DOMAIN_MANIFEST, DOMAIN_ROTATION, type SetName, type PackageFiles, type TrustRoot } from '../../src/services/cultural/contract'

export const NOTICE = 'DEVELOPMENT FIXTURE: Helix synthetic qualification data signed with a disposable key. Not a cultural publication.'
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

/** Deterministic lowercase UUID-shaped id from a label (so fixtures are readable and stable within a run). */
export function uid(label: string): string {
  const h = sha(`helix-synthetic:${label}`)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
export const urn = (label: string) => `urn:uuid:${uid(label)}`

export interface DevKey { privateKey: KeyObject; raw: Buffer; keyId: string; fingerprint: string; publicKey: string }
export function devKey(): DevKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  const raw = Buffer.from(der.subarray(der.length - 32))
  return { privateKey, raw, keyId: `ed25519:${sha(raw).slice(0, 16)}`, fingerprint: `sha256:${sha(raw)}`, publicKey: raw.toString('base64url') }
}
const signB64 = (k: DevKey, domain: string, msg: Uint8Array) => sign(null, Buffer.concat([Buffer.from(domain), Buffer.from(msg)]), k.privateKey).toString('base64url')

export const PUBLISHER = urn('publisher')
export const STREAM = urn('stream')

export function trustRoot(keys: Array<{ k: DevKey; from?: number; to?: number; status?: 'active' | 'retired' | 'revoked' }>, o: { environment?: 'development' | 'production'; publisherId?: string; packageId?: string } = {}): TrustRoot {
  return {
    contract: 'aravien.cultural-package.trust-root', version: 1, environment: o.environment ?? 'development', publisherId: o.publisherId ?? PUBLISHER, packageId: o.packageId ?? STREAM,
    keys: keys.map(({ k, from, to, status }) => ({ keyId: k.keyId, algorithm: 'ed25519' as const, publicKey: k.publicKey, fingerprint: k.fingerprint, status: status ?? 'active', validFromGeneration: from ?? 1, ...(to !== undefined ? { validToGeneration: to } : {}) })),
  }
}

// ---- synthetic corpus ------------------------------------------------------------------------------------------------
type Rec = Record<string, unknown>
export type Sets = Record<SetName, Rec[]>
const P_SRC = uid('prov:public-source'), P_REC = uid('prov:studio-record')
const fact = (...prov: string[]) => ({ rights: 'FACTUAL', prov: prov.length ? prov : [P_REC] })
const original = () => ({ rights: 'ARAVIEN_ORIGINAL', licence: 'synthetic-licence', prov: [P_REC] })

export const W = {
  lantern: uid('work:lantern-keeper'), lanternRemake: uid('work:lantern-keeper-remake'), tidesSeries: uid('work:tides-series'),
  tidesFilm: uid('work:tides-film'), novel: uid('work:glass-orchard-novel'), adaptation: uid('work:glass-orchard-film'), late: uid('work:late-addition'),
}
export const E = { director: uid('entity:director-ama'), region: uid('entity:region-coast') }

export function baseSets(): Sets {
  const work = (id: string, title: string, family: string, format: string, year: number, extra: Rec = {}): Rec => ({
    id, workType: { family, format }, title, year, ...extra,
    meta: { workType: fact(), title: fact(), year: fact(), ...Object.fromEntries(Object.keys(extra).map((k) => [k, k === 'summary' ? original() : fact()])) },
  })
  const s = Object.fromEntries(SET_NAMES.map((n) => [n, [] as Rec[]])) as Sets
  s.works = [
    work(W.lantern, 'The Lantern Keeper', 'FILM_TV', 'feature_film', 1961, { originalTitle: 'Le Gardien de la Lanterne', primaryLanguage: 'fr', summary: 'An invented keeper tends an invented lighthouse.' }),
    work(W.lanternRemake, 'The Lantern Keeper', 'FILM_TV', 'feature_film', 2004),
    work(W.tidesSeries, 'Tides of Orrin', 'FILM_TV', 'television_series', 1998),
    work(W.tidesFilm, 'Tides of Orrin', 'FILM_TV', 'feature_film', 2001),
    work(W.novel, 'The Glass Orchard', 'LITERATURE', 'novel', 1932),
    work(W.adaptation, 'Glass Orchard', 'FILM_TV', 'feature_film', 1979),
  ]
  s.entities = [
    { id: E.director, entityKind: 'CREATOR', name: 'Ama Lindqvist-Oduya', meta: { name: fact() } },
    { id: E.region, entityKind: 'REGION', name: 'The Salt Coast', meta: { name: fact() } },
  ]
  s['alternate-titles'] = [
    { id: uid('alt:lantern-fr'), workId: W.lantern, text: 'Le Gardien de la Lanterne', aliasType: 'ORIGINAL_LANGUAGE_TITLE', language: 'fr', meta: { text: fact(), language: fact(), assertion: fact() } },
    { id: uid('alt:tides-short'), workId: W.tidesSeries, text: 'Orrin', aliasType: 'SHORT_TITLE', meta: { text: fact(), assertion: fact() } },
  ]
  s.identifiers = [
    { id: uid('id:lantern'), workId: W.lantern, namespace: 'x-fixture-catalog', value: 'LK-1961', relation: 'IDENTIFIES', basis: 'CURATED_ASSERTION', meta: { value: fact(), assertion: fact() } },
    { id: uid('id:remake'), workId: W.lanternRemake, namespace: 'x-fixture-catalog', value: 'LK-2004', relation: 'IDENTIFIES', basis: 'AUTHORITY_RECORD', meta: { value: fact(), assertion: fact() } },
    { id: uid('id:tides-a'), workId: W.tidesSeries, namespace: 'x-fixture-catalog', value: 'TIDES', relation: 'AMBIGUOUS', basis: 'CURATED_ASSERTION', meta: { value: fact(), assertion: fact() } },
    { id: uid('id:tides-b'), workId: W.tidesFilm, namespace: 'x-fixture-catalog', value: 'TIDES', relation: 'AMBIGUOUS', basis: 'CURATED_ASSERTION', meta: { value: fact(), assertion: fact() } },
    { id: uid('id:novel'), workId: W.novel, namespace: 'x-fixture-catalog', value: 'GO-1932', relation: 'IDENTIFIES', basis: 'CURATED_ASSERTION', meta: { value: fact(), assertion: fact() } },
    { id: uid('id:adaptation'), workId: W.adaptation, namespace: 'x-fixture-catalog', value: 'GO-1979', relation: 'IDENTIFIES', basis: 'CURATED_ASSERTION', meta: { value: fact(), assertion: fact() } },
  ]
  s['title-groups'] = [{ id: uid('group:tides'), groupType: 'OTHER', memberIds: [W.tidesSeries, W.tidesFilm].sort(), meta: { assertion: fact() } }]
  s.claims = [{ id: uid('claim:lantern-director'), subjectId: W.lantern, kind: 'FACTUAL', text: 'Directed by the invented Ama Lindqvist-Oduya.', confidence: 'HIGH', sources: [{ provenanceId: P_SRC, link: 'SUPPORTS' }], meta: { text: fact(P_SRC) } }]
  s.relationships = [
    { id: uid('rel:remake'), subjectId: W.lanternRemake, predicate: 'REMAKE_OF', objectId: W.lantern, meta: { assertion: fact() } },
    { id: uid('rel:adaptation'), subjectId: W.adaptation, predicate: 'ADAPTED_FROM', objectId: W.novel, meta: { assertion: fact() } },
    { id: uid('rel:director'), subjectId: W.lantern, predicate: 'CREATED_BY', objectId: E.director, meta: { assertion: fact() } },
  ]
  s.pathways = [{ id: uid('pathway:coast'), title: 'Stories of the Salt Coast', difficulty: 'INTRODUCTORY', meta: { title: fact() } }]
  s['pathway-steps'] = [
    { id: uid('step:0'), pathwayId: uid('pathway:coast'), position: 0, stepType: 'ENTITY', targetId: W.lantern, meta: { assertion: fact() } },
    { id: uid('step:1'), pathwayId: uid('pathway:coast'), position: 1, stepType: 'ENTITY', targetId: W.lanternRemake, meta: { assertion: fact() } },
  ]
  s.provenance = [
    { id: P_SRC, type: 'PUBLIC_SOURCE', label: 'Invented public almanac', url: 'https://example.invalid/almanac' },
    { id: P_REC, type: 'STUDIO_RECORD', label: 'Synthetic publication gate record' },
  ]
  return s
}

// ---- package writer ---------------------------------------------------------------------------------------------------
export interface BuildOpts {
  key: DevKey
  generation: number
  previousSha?: string
  publishedAt?: string
  expiresAt?: string
  profile?: 'development-fixture' | 'production'
  schemaVersion?: string
  sets?: Sets
  rotation?: { from: DevKey }
  /** Mutate the manifest object before it is serialized and signed. */
  manifest?: (m: Rec) => void
  /** Mutate record lines before hashing (the package stays validly signed). */
  lines?: (set: SetName, lines: string[]) => string[]
  /** Mutate files after signing (tampering). */
  after?: (f: PackageFiles) => void
  /** Sign with this key instead (forgery) while keeping the declared key id. */
  signWith?: DevKey
  signatureExtra?: Rec
}

export function buildPackage(o: BuildOpts): { files: PackageFiles; manifestSha256: string } {
  const sets = o.sets ?? baseSets()
  const files: PackageFiles = new Map()
  const objectSets = []
  for (const name of [...SET_NAMES].sort()) {
    let lines = [...sets[name]].sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : 1)).map((r) => canonical(r))
    if (o.lines) lines = o.lines(name, lines)
    const bytes = new TextEncoder().encode(lines.length ? lines.join('\n') + '\n' : '')
    files.set(setPath(name), bytes)
    objectSets.push({ name, path: setPath(name), sha256: sha(bytes), bytes: bytes.length, records: lines.length })
  }
  const m: Rec = {
    contract: 'aravien.cultural-package', schemaVersion: o.schemaVersion ?? '1.0.0', requiredFeatures: [], profile: o.profile ?? 'development-fixture', notices: [NOTICE],
    packageId: STREAM, generation: o.generation, publishedAt: o.publishedAt ?? '2026-12-01T00:00:00Z',
    producer: { publisherId: PUBLISHER, name: 'Helix synthetic producer', exporter: 'helix-tests/1' }, signingKeyId: o.key.keyId,
    policy: { policyVersion: 'rights-policy/1', vocabularyVersion: 'vocabulary/1' },
    attribution: { required: true, producerName: 'Synthetic Publisher', statement: 'Synthetic cultural data for Helix qualification.' },
    licences: [{ id: 'synthetic-licence', name: 'Synthetic test licence' }], objectSets,
  }
  if (o.previousSha) m.previous = { generation: o.generation - 1, manifestSha256: o.previousSha }
  if (o.expiresAt) m.expiresAt = o.expiresAt
  if (o.rotation) m.keyRotation = { fromKeyId: o.rotation.from.keyId, toKeyId: o.key.keyId, toPublicKey: o.key.publicKey }
  o.manifest?.(m)
  const mBytes = canonicalBytes(m)
  files.set('manifest.json', mBytes)
  const sig: Rec = { contract: 'aravien.cultural-package', algorithm: 'ed25519', keyId: o.key.keyId, signature: signB64(o.signWith ?? o.key, DOMAIN_MANIFEST, mBytes), ...o.signatureExtra }
  if (o.rotation) sig.rotation = { fromKeyId: o.rotation.from.keyId, signature: signB64(o.rotation.from, DOMAIN_ROTATION, mBytes) }
  files.set('signature.json', canonicalBytes(sig))
  o.after?.(files)
  return { files, manifestSha256: sha(mBytes) }
}

/** The standard synthetic five-generation stream: publish, amend, suppress, reinstate, rotate. */
export function standardStream(k1: DevKey, k2: DevKey) {
  const g1 = buildPackage({ key: k1, generation: 1, publishedAt: '2026-12-01T00:00:00Z' })
  const s2 = baseSets()
  s2.works.push({ id: W.late, workType: { family: 'FILM_TV', format: 'short_film' }, title: 'A Late Addition', year: 2020, meta: { workType: fact(), title: fact(), year: fact() } })
  const g2 = buildPackage({ key: k1, generation: 2, previousSha: g1.manifestSha256, publishedAt: '2026-12-02T00:00:00Z', sets: s2 })
  const s3 = suppressed(s2)
  const g3 = buildPackage({ key: k1, generation: 3, previousSha: g2.manifestSha256, publishedAt: '2026-12-03T00:00:00Z', sets: s3 })
  const s4 = reinstated(s3)
  const g4 = buildPackage({ key: k1, generation: 4, previousSha: g3.manifestSha256, publishedAt: '2026-12-04T00:00:00Z', sets: s4 })
  const g5 = buildPackage({ key: k2, generation: 5, previousSha: g4.manifestSha256, publishedAt: '2026-12-05T00:00:00Z', sets: s4, rotation: { from: k1 } })
  return { g1, g2, g3, g4, g5 }
}

export const REV = { suppressRemake: uid('rev:suppress-remake'), dropSummary: uid('rev:lantern-summary'), relDep: uid('rev:dep-rel-remake'), stepDep: uid('rev:dep-step-remake'), reinstate: uid('rei:remake') }

/** Generation 3: the remake is suppressed (SUPPRESSION), its dependants revoked, and one summary field withdrawn (RIGHTS). */
export function suppressed(prev: Sets): Sets {
  const s = structuredClone(prev)
  s.works = s.works.filter((w) => w.id !== W.lanternRemake)
  const lantern = s.works.find((w) => w.id === W.lantern)!
  delete lantern.summary; delete (lantern.meta as Rec).summary
  s.identifiers = s.identifiers.filter((r) => r.workId !== W.lanternRemake)
  s.relationships = s.relationships.filter((r) => r.subjectId !== W.lanternRemake)
  s['pathway-steps'] = s['pathway-steps'].filter((r) => r.targetId !== W.lanternRemake)
  s.revocations = [
    { id: REV.suppressRemake, subjectKind: 'work', subjectId: W.lanternRemake, reasonClass: 'SUPPRESSION', effectiveGeneration: 3, consumerAction: 'PURGE' },
    { id: REV.dropSummary, subjectKind: 'work', subjectId: W.lantern, field: 'summary', reasonClass: 'RIGHTS', effectiveGeneration: 3, consumerAction: 'PURGE_FIELD' },
    { id: REV.relDep, subjectKind: 'relationship', subjectId: uid('rel:remake'), reasonClass: 'DEPENDENCY', causeId: REV.suppressRemake, effectiveGeneration: 3, consumerAction: 'PURGE' },
    { id: REV.stepDep, subjectKind: 'pathway-step', subjectId: uid('step:1'), reasonClass: 'DEPENDENCY', causeId: REV.suppressRemake, effectiveGeneration: 3, consumerAction: 'PURGE' },
    { id: uid('rev:dep-id-remake'), subjectKind: 'identifier', subjectId: uid('id:remake'), reasonClass: 'DEPENDENCY', causeId: REV.suppressRemake, effectiveGeneration: 3, consumerAction: 'PURGE' },
  ]
  return s
}

/** Generation 4: the publisher reinstates the remake (a SUPPRESSION reinstatement: needs a local acknowledgement). */
export function reinstated(prev: Sets): Sets {
  const s = structuredClone(prev)
  const b = baseSets()
  s.works.push(b.works.find((w) => w.id === W.lanternRemake)!)
  s.reinstatements = [{ id: REV.reinstate, revocationId: REV.suppressRemake, authorizationRef: 'synthetic:owner-decision-1', effectiveGeneration: 4 }]
  return s
}

/** Writes a package to a directory (for inbox / Control tests). */
export function writePackage(dir: string, files: PackageFiles): void {
  for (const [rel, b] of files) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), b) }
}

/** Minimal ustar writer for transport tests (regular files, sorted, fixed metadata). */
export function tar(entries: Array<{ name: string; data: Uint8Array; type?: string; linkname?: string; prefix?: string }>): Uint8Array {
  const chunks: Buffer[] = []
  const oct = (v: number, w: number) => Buffer.from(v.toString(8).padStart(w - 1, '0') + '\0', 'ascii')
  for (const e of entries) {
    const h = Buffer.alloc(512, 0)
    h.write(e.name, 0, 'utf8')
    oct(0o644, 8).copy(h, 100); oct(0, 8).copy(h, 108); oct(0, 8).copy(h, 116); oct(e.data.length, 12).copy(h, 124); oct(0, 12).copy(h, 136)
    h.fill(0x20, 148, 156)
    h[156] = (e.type ?? '0').charCodeAt(0)
    if (e.linkname) h.write(e.linkname, 157, 'utf8')
    h.write('ustar\0', 257, 'ascii'); h.write('00', 263, 'ascii')
    if (e.prefix) h.write(e.prefix, 345, 'utf8')
    let sum = 0
    for (const b of h) sum += b
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
    chunks.push(h, Buffer.from(e.data), Buffer.alloc((512 - (e.data.length % 512)) % 512, 0))
  }
  chunks.push(Buffer.alloc(1024, 0))
  return new Uint8Array(Buffer.concat(chunks))
}
export const tarOf = (files: PackageFiles) => tar([...files.keys()].sort().map((name) => ({ name, data: files.get(name)! })))

// ---- Wave XI-B identity corpus (synthetic, invented titles) ---------------------------------------------------------------
export const WI = {
  lanternDup: uid('work:lantern-keeper-duplicate'), harbour: uid('work:harbour-lights-film'), harbourSeries: uid('work:harbour-lights-series'),
  salt1950: uid('work:salt-1950'), salt1951: uid('work:salt-1951'),
}
export const REV_MERGE = uid('rev:merge-lantern-duplicate')
/** Generation 1 of the identity stream: the base corpus plus remakes, film/series twins, translated titles, near-year twins and a duplicate. */
export function identitySets(): Sets {
  const s = baseSets()
  const f = () => ({ rights: 'FACTUAL', prov: [P_REC] })
  const work = (id: string, title: string, format: string, year: number): Rec => ({ id, workType: { family: 'FILM_TV', format }, title, year, meta: { workType: f(), title: f(), year: f() } })
  s.works.push(
    work(WI.lanternDup, 'Lantern Keeper', 'feature_film', 1961),
    work(WI.harbour, 'Harbour Lights', 'feature_film', 1988), work(WI.harbourSeries, 'Harbour Lights', 'television_series', 1990),
    work(WI.salt1950, 'Salt', 'feature_film', 1950), work(WI.salt1951, 'Salt', 'feature_film', 1951),
  )
  s['alternate-titles'].push({ id: uid('alt:harbour-es'), workId: WI.harbour, text: 'Luces del Puerto', aliasType: 'TRANSLATED_TITLE', language: 'es', meta: { text: f(), language: f(), assertion: f() } })
  return s
}
/** Generation 2: the duplicate record is merged into the canonical work (MERGED → REDIRECT). */
export function identityMerged(prev: Sets): Sets {
  const s = structuredClone(prev)
  s.works = s.works.filter((w) => w.id !== WI.lanternDup)
  s.revocations = [{ id: REV_MERGE, subjectKind: 'work', subjectId: WI.lanternDup, reasonClass: 'MERGED', effectiveGeneration: 2, consumerAction: 'REDIRECT', supersededBy: W.lantern }]
  return s
}
export function identityStream(k: DevKey) {
  const g1 = buildPackage({ key: k, generation: 1, sets: identitySets() })
  const g2 = buildPackage({ key: k, generation: 2, previousSha: g1.manifestSha256, publishedAt: '2026-12-02T00:00:00Z', sets: identityMerged(identitySets()) })
  const g3sets = suppressed(identityMerged(identitySets())); g3sets.revocations = [...identityMerged(identitySets()).revocations, ...g3sets.revocations]
  const g3 = buildPackage({ key: k, generation: 3, previousSha: g2.manifestSha256, publishedAt: '2026-12-03T00:00:00Z', sets: g3sets })
  return { g1, g2, g3 }
}

// ---- Wave XI-C..F experience corpus (synthetic, invented works, eras and currents) ------------------------------------
export const WX = { score: uid('work:lantern-suite-score'), outside: uid('work:harbour-of-lamps') }
export const EX = { era: uid('entity:era-lamp-years'), current: uid('entity:current-coastal-realism'), motif: uid('entity:motif-lighthouses'), composer: uid('entity:creator-composer') }
export const PX = { lamp: uid('pathway:lamp-years'), coast: uid('pathway:coast') }
export const OUTBOUND_URL = 'https://publisher.example.invalid/'
const P_SRC2 = uid('prov:public-source-2')
/**
 * Identity corpus plus eras, currents, motifs, a film score (another family), interpretive claims, a reading pathway with
 * sections and narration, and an outside-library work linked by a published relationship.
 */
export function experienceSets(): Sets {
  const s = identitySets()
  const f = (...prov: string[]) => ({ rights: 'FACTUAL', prov: prov.length ? prov : [P_REC] })
  const o = () => ({ rights: 'ARAVIEN_ORIGINAL', licence: 'synthetic-licence', prov: [P_REC] })
  s.works.push(
    { id: WX.score, workType: { family: 'MUSIC', format: 'score' }, title: 'Lantern Suite', year: 1962, meta: { workType: f(), title: f(), year: f() } },
    { id: WX.outside, workType: { family: 'FILM_TV', format: 'feature_film' }, title: 'Harbour of Lamps', year: 1966, meta: { workType: f(), title: f(), year: f() } },
  )
  s.entities.push(
    { id: EX.era, entityKind: 'ERA', name: 'The Lamp Years', startYear: 1955, endYear: 1970, summary: 'An invented period of coastal cinema.', meta: { name: f(), startYear: f(), endYear: f(), summary: o() } },
    { id: EX.current, entityKind: 'CURRENT', name: 'Coastal Realism', meta: { name: f() } },
    { id: EX.motif, entityKind: 'MOTIF', name: 'Lighthouses', meta: { name: f() } },
    { id: EX.composer, entityKind: 'CREATOR', name: 'Ione Varga-Sefton', meta: { name: f() } },
  )
  s['alternate-titles'].push({ id: uid('alt:lantern-es'), workId: W.lantern, text: 'El Guardián de la Linterna', aliasType: 'TRANSLATED_TITLE', language: 'es', meta: { text: f(), language: f(), assertion: f() } })
  const rel = (label: string, subjectId: string, predicate: string, objectId: string, publicNote?: string): Rec => ({ id: uid(`rel:${label}`), subjectId, predicate, objectId, ...(publicNote ? { publicNote } : {}), meta: { assertion: f(), ...(publicNote ? { publicNote: o() } : {}) } })
  s.relationships.push(
    rel('lantern-era', W.lantern, 'BELONGS_TO_ERA', EX.era), rel('lantern-current', W.lantern, 'EXPRESSES_CURRENT', EX.current), rel('lantern-motif', W.lantern, 'CONTAINS_MOTIF', EX.motif),
    rel('adaptation-current', W.adaptation, 'EXPRESSES_CURRENT', EX.current), rel('remake-motif', W.lanternRemake, 'CONTAINS_MOTIF', EX.motif),
    rel('score-lantern', WX.score, 'ASSOCIATED_WITH', W.lantern), rel('score-composer', WX.score, 'CREATED_BY', EX.composer),
    rel('outside-lantern', WX.outside, 'INFLUENCED_BY', W.lantern, 'An invented note on a shared harbour imagery.'), rel('outside-era', WX.outside, 'BELONGS_TO_ERA', EX.era),
  )
  s.claims.push(
    { id: uid('claim:lantern-interpretive'), subjectId: W.lantern, kind: 'INTERPRETIVE', text: 'The invented lamp reads as a figure for patience.', confidence: 'MEDIUM', sources: [{ provenanceId: P_SRC, link: 'SUPPORTS' }, { provenanceId: P_SRC2, link: 'CONTEXTUALIZES' }], meta: { text: o() } },
    { id: uid('claim:era'), subjectId: EX.era, kind: 'CONTEXTUAL', text: 'An invented era used only for Helix qualification.', confidence: 'HIGH', sources: [{ provenanceId: P_SRC2, link: 'SUPPORTS' }], meta: { text: f(P_SRC2) } },
  )
  s.provenance.push({ id: P_SRC2, type: 'PUBLIC_SOURCE', label: 'Invented regional gazette', citation: 'Invented Gazette, vol. 1 (synthetic).' })
  const step = (n: number, stepType: string, extra: Rec = {}): Rec => ({ id: uid(`step:lamp-${n}`), pathwayId: PX.lamp, position: n, stepType, ...extra, meta: { assertion: f(), ...(extra.narration ? { narration: o() } : {}), ...(extra.sectionTitle ? { sectionTitle: f() } : {}) } })
  s.pathways.push({ id: PX.lamp, title: 'The Lamp Years', summary: 'An invented route through an invented era.', difficulty: 'INTERMEDIATE', meta: { title: f(), summary: o() } })
  s['pathway-steps'].push(
    step(0, 'SECTION', { sectionTitle: 'Beginnings' }), step(1, 'ENTITY', { targetId: W.lantern, narration: 'Start with the invented original.' }),
    step(2, 'NOTE', { narration: 'An invented note between stops.' }), step(3, 'ENTITY', { targetId: EX.era }), step(4, 'ENTITY', { targetId: W.lanternRemake }),
    step(5, 'PAUSE', { narration: 'Pause here.' }), step(6, 'ENTITY', { targetId: WX.outside }), step(7, 'ENTITY', { targetId: WI.salt1950 }), step(8, 'ENTITY', { targetId: W.adaptation }),
  )
  return s
}
export function experienceStream(k: DevKey) {
  const url = (m: Rec) => { (m.attribution as Rec).url = OUTBOUND_URL }
  const g1 = buildPackage({ key: k, generation: 1, sets: experienceSets(), manifest: url })
  // Generation 2 suppresses the remake: its pathway stop, motif link and step must disappear everywhere.
  const s2 = suppressed(experienceSets())
  s2['pathway-steps'] = s2['pathway-steps'].filter((r) => r.targetId !== W.lanternRemake)
  s2['pathway-steps'].filter((r) => r.pathwayId === PX.lamp).sort((a, b) => (a.position as number) - (b.position as number)).forEach((r, i) => { r.position = i })
  s2.relationships = s2.relationships.filter((r) => r.subjectId !== W.lanternRemake)
  s2.revocations.push(
    { id: uid('rev:dep-step-lamp-remake'), subjectKind: 'pathway-step', subjectId: uid('step:lamp-4'), reasonClass: 'DEPENDENCY', causeId: REV.suppressRemake, effectiveGeneration: 2, consumerAction: 'PURGE' },
    { id: uid('rev:dep-rel-remake-motif'), subjectKind: 'relationship', subjectId: uid('rel:remake-motif'), reasonClass: 'DEPENDENCY', causeId: REV.suppressRemake, effectiveGeneration: 2, consumerAction: 'PURGE' },
  )
  for (const r of s2.revocations) r.effectiveGeneration = 2
  const g2 = buildPackage({ key: k, generation: 2, previousSha: g1.manifestSha256, publishedAt: '2026-12-02T00:00:00Z', sets: s2, manifest: url })
  return { g1, g2 }
}
