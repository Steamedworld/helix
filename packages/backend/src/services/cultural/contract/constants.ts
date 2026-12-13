/**
 * aravien.cultural-package v1 — consumer-side constants.
 *
 * Helix implements the contract independently from its published specification (CULTURAL_PACKAGE_V1_SPEC.md,
 * frozen at Aravien Studio revision 50428f003189d5c108f255f2c0b3707bc363424e). No Aravien source is vendored: the
 * reference verifier is used only as an external behavioural oracle (see docs/wave-xi/CONTRACT_PROVENANCE.md).
 * Nothing in this directory performs I/O beyond what io.ts is handed, calls the network, or spawns a process.
 */
export const CONTRACT = 'aravien.cultural-package'
export const TRUST_ROOT_CONTRACT = 'aravien.cultural-package.trust-root'
export const READER_MAJOR = 1
export const READER_MINOR = 0
/** The frozen contract revision Helix was written and qualified against. */
export const CONTRACT_REVISION = '50428f003189d5c108f255f2c0b3707bc363424e'
export const SPEC_SHA256 = '4bde0dd6d46ce13ea3000c6ef65333b665f96fc86268f439b5d45873b7d713ef'

export const DOMAIN_MANIFEST = 'aravien.cultural-package.v1/manifest\n'
export const DOMAIN_ROTATION = 'aravien.cultural-package.v1/key-rotation\n'
export const DEV_NOTICE_MARKER = 'DEVELOPMENT FIXTURE'

export const MANIFEST_FILE = 'manifest.json'
export const SIGNATURE_FILE = 'signature.json'

export const SET_NAMES = [
  'works', 'entities', 'alternate-titles', 'identifiers', 'title-groups', 'claims',
  'relationships', 'pathways', 'pathway-steps', 'provenance', 'revocations', 'reinstatements',
] as const
export type SetName = (typeof SET_NAMES)[number]
export const SORTED_SET_NAMES: readonly SetName[] = [...SET_NAMES].sort()
export const setPath = (s: SetName): string => `objects/${s}.jsonl`
export const PACKAGE_FILES: readonly string[] = [MANIFEST_FILE, SIGNATURE_FILE, ...SET_NAMES.map(setPath)]

/** The only record kinds a newer MINOR may extend; unknown fields there are dropped, never stored or shown. */
export const EXTENSIBLE_SETS: ReadonlySet<SetName> = new Set<SetName>(['works', 'entities', 'alternate-titles', 'title-groups', 'pathways', 'pathway-steps'])

export interface Limits {
  maxPackageBytes: number; maxFileBytes: number; maxFiles: number; maxLineBytes: number; maxRecordsPerFile: number
  maxTotalRecords: number; maxStringChars: number; maxDepth: number; maxArrayItems: number; maxRedirectDepth: number
}
export const LIMITS: Readonly<Limits> = Object.freeze({
  maxPackageBytes: 32 * 1024 * 1024, maxFileBytes: 16 * 1024 * 1024, maxFiles: 32, maxLineBytes: 128 * 1024,
  maxRecordsPerFile: 100_000, maxTotalRecords: 400_000, maxStringChars: 8192, maxDepth: 8, maxArrayItems: 1000, maxRedirectDepth: 8,
})

export const EXPORTABLE_RIGHTS = ['FACTUAL', 'ARAVIEN_ORIGINAL', 'PUBLIC_DOMAIN_VERIFIED'] as const
export const BLOCKED_RIGHTS = ['THIRD_PARTY_RESTRICTED', 'UNKNOWN', 'WITHHELD'] as const
export const ALL_RIGHTS: readonly string[] = [...EXPORTABLE_RIGHTS, ...BLOCKED_RIGHTS]

export const FAMILY_FORMATS: Readonly<Record<string, readonly string[]>> = {
  LITERATURE: ['novel', 'novella', 'short_story', 'poetry', 'essay', 'anthology', 'serial'],
  FILM_TV: ['feature_film', 'short_film', 'television_series', 'limited_series', 'episode', 'documentary', 'animation'],
  VIDEO_GAME: ['video_game', 'episodic_game', 'interactive_fiction', 'visual_novel', 'expansion', 'downloadable_content', 'game_collection'],
  SEQUENTIAL_ART: ['comic_series', 'comic_issue', 'graphic_novel', 'manga', 'webcomic', 'anthology', 'collected_edition'],
  VISUAL_ART: ['painting', 'sculpture', 'installation', 'photography', 'print', 'mural', 'digital_artwork', 'mixed_media_work', 'textile_art', 'performance_artwork'],
  MUSIC: ['album', 'ep', 'single', 'composition', 'song', 'score', 'live_recording', 'opera'],
  PERFORMANCE: ['play', 'musical', 'dance_work', 'opera_production', 'live_art', 'spoken_word'],
}
export const FAMILIES = Object.keys(FAMILY_FORMATS)
export const FORMATS = [...new Set(Object.values(FAMILY_FORMATS).flat())].sort()

export const ENTITY_KINDS = ['REGION', 'ERA', 'CREATOR', 'ORGANIZATION', 'CURRENT', 'MOTIF'] as const
export const ALIAS_TYPES = ['ALTERNATE_TITLE', 'TRANSLATED_TITLE', 'TRANSLITERATED_TITLE', 'ORIGINAL_LANGUAGE_TITLE', 'FORMER_TITLE', 'SHORT_TITLE', 'REGIONAL_TITLE', 'SPELLING_VARIANT'] as const
export const GROUP_TYPES = ['EDITION', 'TRANSLATION', 'RELEASE', 'VOLUME', 'ISSUE', 'EPISODE', 'COLLECTED_EDITION', 'REMASTER', 'RECORDING', 'STAGED_PRODUCTION', 'OTHER'] as const
export const PREDICATES = [
  'CREATED_BY', 'SET_IN', 'ASSOCIATED_WITH', 'EXPRESSES_CURRENT', 'CONTAINS_MOTIF', 'BELONGS_TO_REGION', 'INFLUENCED_BY', 'RESPONDS_TO',
  'CONTRASTS_WITH', 'ADJACENT_TO', 'BELONGS_TO_ERA', 'PRODUCED_BY', 'PUBLISHED_BY', 'DISTRIBUTED_BY', 'MEMBER_OF', 'FOUNDED_BY',
  'ADAPTED_FROM', 'ADAPTED_INTO', 'REMAKE_OF', 'SPIRITUAL_SUCCESSOR_TO', 'REFERENCES', 'FEATURES_MOTIF', 'USES_FORM', 'SET_DURING',
  'CREATED_DURING', 'COLLECTS', 'TRANSLATED_FROM', 'PERFORMANCE_OF',
] as const
export const CLAIM_KINDS = ['FACTUAL', 'INTERPRETIVE', 'CHRONOLOGY', 'RELATIONSHIP', 'OTHER', 'CONTEXTUAL', 'PROVENANCE', 'CURATORIAL'] as const
export const CONFIDENCES = ['LOW', 'MEDIUM', 'HIGH'] as const
export const SOURCE_LINKS = ['SUPPORTS', 'PARTIAL_SUPPORT', 'CONTEXTUALIZES', 'DISPUTES'] as const
export const DIFFICULTIES = ['INTRODUCTORY', 'INTERMEDIATE', 'DEEP_DIVE'] as const
export const STEP_TYPES = ['ENTITY', 'SECTION', 'PAUSE', 'NOTE'] as const
export const PROVENANCE_TYPES = ['PUBLIC_SOURCE', 'STUDIO_RECORD', 'RIGHTS_CLEARANCE', 'VERIFICATION'] as const
export const ID_RELATIONS = ['IDENTIFIES', 'IDENTIFIES_MANIFESTATION', 'RELATED', 'AMBIGUOUS'] as const
export const ID_BASES = ['CURATED_ASSERTION', 'AUTHORITY_RECORD', 'APPROVED_IMPORT'] as const

/**
 * Namespace approval as Helix sees it. Helix approves NO external namespace: real ones (tmdb, tvdb, imdb, …) are refused
 * in every profile, and the synthetic `x-fixture-*` pattern is accepted only from development-fixture packages.
 */
export const APPROVED_NAMESPACES: ReadonlySet<string> = new Set<string>()
export const FIXTURE_NAMESPACE = /^x-fixture(-[a-z0-9]{1,24}){0,3}$/

export const SUBJECT_KINDS = ['work', 'entity', 'alternate-title', 'identifier', 'title-group', 'claim', 'relationship', 'pathway', 'pathway-step'] as const
export const SUBJECT_SET: Readonly<Record<string, SetName>> = {
  work: 'works', entity: 'entities', 'alternate-title': 'alternate-titles', identifier: 'identifiers', 'title-group': 'title-groups',
  claim: 'claims', relationship: 'relationships', pathway: 'pathways', 'pathway-step': 'pathway-steps',
}
export const REASON_CLASSES = ['EDITORIAL', 'RIGHTS', 'LEGAL', 'SUPPRESSION', 'MERGED', 'SUPERSEDED', 'DEPENDENCY'] as const
export const CONSUMER_ACTIONS = ['PURGE', 'PURGE_FIELD', 'REDIRECT'] as const
/** A reinstatement of these is held back until a local administrator acknowledges it. Never automatic. */
export const ACK_REQUIRED: ReadonlySet<string> = new Set(['LEGAL', 'RIGHTS', 'SUPPRESSION'])

// eslint-disable-next-line no-control-regex -- control characters are exactly what this refuses
export const UNSAFE_TEXT = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200e\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069\\ufeff\\ufdd0-\\ufdef\\ufff9-\\uffff]', 'u')

export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  'internalNotes', 'internalNote', 'internalNarration', 'internalPlanningNotes', 'internalRightsNotes', 'passwordHash', 'tokenHash', 'secret',
  'privateKey', 'sessionToken', 'email', 'claimantEmail', 'claimantContact', 'contactEmail', 'noticeText', 'affectedUrls', 'reviewCandidateId',
  'rejectionReason', 'userId', 'createdBy', 'updatedBy', 'reviewedBy', 'workspaceId',
])
