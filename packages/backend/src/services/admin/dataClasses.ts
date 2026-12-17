/**
 * Data classes. Every kind of data a Home holds is declared here once, as AUTHORITATIVE (cannot be rebuilt: it must be
 * protected), DERIVED (can be rebuilt from authoritative data: never needs backup) or EXTERNAL (the media itself: never
 * copied, moved or modified by administration). Backups, retention and restore verification all read this table, so a
 * new kind of data cannot be added without deciding how it is protected and how long it is kept.
 */
export type DataClassKind = 'authoritative' | 'derived' | 'external'

export interface DataClass {
  id: string
  kind: DataClassKind
  title: string
  /** Where it lives. `database` classes are inside the Home database file and travel with its snapshot. */
  location: 'database' | 'data_dir' | 'media_roots'
  /**
   * Backup treatment. `encrypted_only` data (secrets) may appear in an archive only when it is encrypted.
   * `outside_backup` is authoritative data that must deliberately survive a restore of an older backup (a monotonic
   * anchor that detects that restore). It is never written into a Home backup and never restored from one.
   */
  backup: 'include' | 'encrypted_only' | 'exclude' | 'outside_backup'
  /** How derived data comes back after a restore. */
  rebuild: string | null
  /** The retention policy id (retentionPolicies.ts) that governs how long this data is kept, when it ages out at all. */
  retentionPolicy: string | null
}

export const DATA_CLASSES: readonly DataClass[] = [
  { id: 'home.database', kind: 'authoritative', title: 'Home database (catalogue, accounts, progress, trusted Homes, audit)', location: 'database', backup: 'include', rebuild: null, retentionPolicy: null },
  { id: 'home.encryption_key', kind: 'authoritative', title: 'Credential encryption key', location: 'data_dir', backup: 'encrypted_only', rebuild: null, retentionPolicy: null },
  { id: 'admin.findings', kind: 'authoritative', title: 'Administration findings and their history', location: 'database', backup: 'include', rebuild: null, retentionPolicy: 'admin.findings' },
  { id: 'admin.actions', kind: 'authoritative', title: 'Administrative action ledger and approvals', location: 'database', backup: 'include', rebuild: null, retentionPolicy: 'admin.actions' },
  { id: 'admin.backup_records', kind: 'authoritative', title: 'Backup destinations and backup records', location: 'database', backup: 'include', rebuild: null, retentionPolicy: 'admin.backup_records' },
  { id: 'admin.samples', kind: 'derived', title: 'Diagnostic samples and job runs', location: 'database', backup: 'include', rebuild: 'Re-observed by the probes; history before the restore is lost', retentionPolicy: 'admin.samples' },
  { id: 'admin.trends', kind: 'derived', title: 'Aggregated trends and weekly digests', location: 'database', backup: 'include', rebuild: 'Rebuilt from new samples; earlier history is lost', retentionPolicy: 'admin.trends' },
  { id: 'intel.index', kind: 'derived', title: 'Intelligence index', location: 'database', backup: 'include', rebuild: 'Rebuilt by re-indexing; search works lexically meanwhile', retentionPolicy: null },
  { id: 'search.index', kind: 'derived', title: 'Search index', location: 'database', backup: 'include', rebuild: 'Rebuilt from the catalogue (the "Rebuild the search index" action, or automatically at start-up)', retentionPolicy: null },
  { id: 'cache.conversion', kind: 'derived', title: 'Converted offline copies', location: 'data_dir', backup: 'exclude', rebuild: 'Re-created on the next download request', retentionPolicy: null },
  { id: 'cache.metadata', kind: 'derived', title: 'Metadata image cache', location: 'data_dir', backup: 'exclude', rebuild: 'Re-fetched or re-enriched on demand', retentionPolicy: null },
  // Wave XI-A Cultural Bridge. The consumer state (pinned trust root, key approvals, cumulative revocation ledger,
  // reinstatement acknowledgements, generation hashes) is authoritative and travels with every Home backup. The ledger
  // anchor is authoritative too but lives OUTSIDE every backup, so a restored older Home cannot resurrect revoked
  // cultural content. Imported cultural records are re-importable from the package files.
  { id: 'cultural.state', kind: 'authoritative', title: 'Cultural Bridge trust, approvals and revocation obligations', location: 'database', backup: 'include', rebuild: null, retentionPolicy: null },
  { id: 'cultural.anchor', kind: 'authoritative', title: 'Cultural Bridge ledger anchor (kept outside every backup)', location: 'data_dir', backup: 'outside_backup', rebuild: null, retentionPolicy: null },
  { id: 'cultural.mappings', kind: 'authoritative', title: 'Cultural identity decisions (work to catalogue entry, confirmed or rejected by an administrator)', location: 'database', backup: 'include', rebuild: null, retentionPolicy: null },
  { id: 'cultural.member_settings', kind: 'authoritative', title: 'Each member\'s own switch for published cultural context in suggestions', location: 'database', backup: 'include', rebuild: null, retentionPolicy: null },
  { id: 'cultural.packages', kind: 'derived', title: 'Imported cultural package generations', location: 'data_dir', backup: 'exclude', rebuild: 'Re-import the signed package files from the cultural inbox; the revocation ledger in the Home database still applies', retentionPolicy: null },
  { id: 'media.files', kind: 'external', title: 'Media files in library roots', location: 'media_roots', backup: 'exclude', rebuild: null, retentionPolicy: null },
]

const byId = new Map(DATA_CLASSES.map((c) => [c.id, c]))
export const getDataClass = (id: string): DataClass | undefined => byId.get(id)
export const dataClassesOfKind = (k: DataClassKind): DataClass[] => DATA_CLASSES.filter((c) => c.kind === k)

export function validateDataClasses(classes: readonly DataClass[] = DATA_CLASSES, policyIds: ReadonlySet<string> = new Set()): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const c of classes) {
    if (seen.has(c.id)) problems.push(`duplicate data class ${c.id}`)
    seen.add(c.id)
    if (c.kind === 'authoritative' && c.backup === 'exclude') problems.push(`${c.id}: authoritative data must be backed up`)
    if (c.kind === 'derived' && !c.rebuild) problems.push(`${c.id}: derived data must say how it is rebuilt`)
    if (c.kind === 'external' && c.backup !== 'exclude') problems.push(`${c.id}: external media is never copied`)
    if (c.backup === 'outside_backup' && (c.kind !== 'authoritative' || c.location === 'database')) problems.push(`${c.id}: only authoritative data outside the database can be kept outside backups`)
    if (c.retentionPolicy && policyIds.size > 0 && !policyIds.has(c.retentionPolicy)) problems.push(`${c.id}: unknown retention policy ${c.retentionPolicy}`)
  }
  return problems
}
