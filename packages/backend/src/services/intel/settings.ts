import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { guardEndpoint, EndpointRefused, type LanApproval } from './providers/endpointGuard'
import { getProfile } from './providers/modelProfiles'
import { DEFAULT_GOVERNOR, validateGovernor, type GovernorSettings } from './governor'

/** Administrator configuration. Intelligence is OFF by default; nothing runs until an admin enables it. */
export interface IntelSettings {
  enabled: boolean
  embedding: null | {
    profile: string
    endpoint: string
    model: string
    modelSha256?: string
    lanApproval?: LanApproval | null
  }
  /** Weight of the semantic list in rank fusion (lexical = 1). */
  semanticWeight: number
  /** Resource governor: hardware profile, optional indexing window, pause when the machine is busy. */
  governor: GovernorSettings
  /** A second model being indexed beside the active one. It serves nothing until an administrator activates it. */
  candidate: IntelSettings['embedding']
  /** The model that was active before the last activation, kept so it can be rolled back to. */
  previous: IntelSettings['embedding']
}

export const DEFAULT_SETTINGS: IntelSettings = { enabled: false, embedding: null, semanticWeight: 1, governor: { ...DEFAULT_GOVERNOR }, candidate: null, previous: null }

export class SettingsError extends Error {}

export function readSettings(db: DrizzleDB): IntelSettings {
  let row: { value_json: string } | undefined
  try { row = db.get<{ value_json: string }>(sql`SELECT value_json FROM intel_settings WHERE key = 'settings'`) } catch { return structuredClone(DEFAULT_SETTINGS) }
  if (!row) return structuredClone(DEFAULT_SETTINGS)
  try {
    return validateSettings(JSON.parse(row.value_json))
  } catch {
    return structuredClone(DEFAULT_SETTINGS)
  }
}

function parseEmbedding(raw: unknown): IntelSettings['embedding'] {
  let embedding: IntelSettings['embedding'] = null
  if (raw !== undefined && raw !== null) {
    const e = raw as Record<string, unknown>
    if (typeof e !== 'object' || Array.isArray(e)) throw new SettingsError('embedding must be an object')
    for (const k of Object.keys(e)) if (!['profile', 'endpoint', 'model', 'modelSha256', 'lanApproval'].includes(k)) throw new SettingsError(`Unknown embedding setting: ${k}`)
    if (typeof e.profile !== 'string' || !getProfile(e.profile)) throw new SettingsError('Unknown model profile')
    if (typeof e.endpoint !== 'string' || e.endpoint.length > 200) throw new SettingsError('endpoint is required')
    if (typeof e.model !== 'string' || !e.model.trim() || e.model.length > 200) throw new SettingsError('model name is required')
    if (e.modelSha256 !== undefined && (typeof e.modelSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.modelSha256))) throw new SettingsError('modelSha256 must be 64 hex characters')
    let lan: LanApproval | null = null
    if (e.lanApproval !== undefined && e.lanApproval !== null) {
      const l = e.lanApproval as Record<string, unknown>
      if (typeof l.endpoint !== 'string' || typeof l.ip !== 'string' || l.disclosure !== 'catalog-text-and-queries') throw new SettingsError('Invalid LAN approval')
      lan = { endpoint: l.endpoint, ip: l.ip, disclosure: 'catalog-text-and-queries', approvedAt: typeof l.approvedAt === 'string' ? l.approvedAt : new Date().toISOString() }
    }
    try { guardEndpoint(e.endpoint, lan) } catch (err) { throw new SettingsError(err instanceof EndpointRefused ? err.message : 'Invalid endpoint') }
    embedding = { profile: e.profile, endpoint: e.endpoint.replace(/\/+$/, ''), model: e.model.trim(), ...(e.modelSha256 ? { modelSha256: e.modelSha256 as string } : {}), lanApproval: lan }
  }
  return embedding
}

export function validateSettings(raw: unknown): IntelSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SettingsError('Settings must be an object')
  const r = raw as Record<string, unknown>
  for (const k of Object.keys(r)) if (!['enabled', 'embedding', 'semanticWeight', 'governor', 'candidate', 'previous'].includes(k)) throw new SettingsError(`Unknown setting: ${k}`)
  const enabled = r.enabled === undefined ? false : r.enabled
  if (typeof enabled !== 'boolean') throw new SettingsError('enabled must be true or false')
  const semanticWeight = r.semanticWeight === undefined ? 1 : r.semanticWeight
  if (typeof semanticWeight !== 'number' || !(semanticWeight >= 0 && semanticWeight <= 4)) throw new SettingsError('semanticWeight must be between 0 and 4')
  const embedding = parseEmbedding(r.embedding)
  const candidate = parseEmbedding(r.candidate)
  const previous = parseEmbedding(r.previous)
  let governor: GovernorSettings
  try { governor = validateGovernor(r.governor) } catch (e) { throw new SettingsError(e instanceof Error ? e.message : 'Invalid governor settings') }
  return { enabled, embedding, semanticWeight, governor, candidate, previous }
}

export function writeSettings(db: DrizzleDB, input: Pick<IntelSettings, 'enabled' | 'embedding' | 'semanticWeight'> & Partial<IntelSettings>): void {
  const s: IntelSettings = { governor: { ...DEFAULT_GOVERNOR }, candidate: null, previous: null, ...input }
  db.run(sql`INSERT INTO intel_settings (key, value_json, updated_at) VALUES ('settings', ${JSON.stringify(s)}, ${new Date().toISOString()})
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
}
