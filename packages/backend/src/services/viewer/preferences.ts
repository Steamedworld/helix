import { eq } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { userPreferences } from '../../db/schema'
import { canonicalLanguage } from '../playback/codecs'
import type { QualityPreference, SubtitleMode } from '../playback/decision'

/**
 * Per-user viewer preferences.
 *
 * Stored as validated JSON keyed by user id. Unknown keys are dropped and invalid
 * values rejected, so the stored document always matches this schema. Every viewer
 * edits only their own document; defaults apply until they change something.
 */

export interface ViewerPreferences {
  audioLanguage: string | null
  subtitleLanguage: string | null
  subtitleMode: SubtitleMode
  playbackQuality: QualityPreference
}

export const DEFAULT_PREFERENCES: ViewerPreferences = {
  audioLanguage: null,
  subtitleLanguage: null,
  subtitleMode: 'auto',
  playbackQuality: 'original',
}

const SUBTITLE_MODES: SubtitleMode[] = ['off', 'auto', 'always', 'forced_only']
const QUALITIES: QualityPreference[] = ['original', '2160p', '1080p', '720p', '480p']

export class PreferenceValidationError extends Error {}

type Validator = (value: unknown) => unknown

const VALIDATORS: Record<keyof ViewerPreferences, Validator> = {
  audioLanguage: validateLanguage('audioLanguage'),
  subtitleLanguage: validateLanguage('subtitleLanguage'),
  subtitleMode: (v) => {
    if (typeof v !== 'string' || !SUBTITLE_MODES.includes(v as SubtitleMode)) throw new PreferenceValidationError(`subtitleMode must be one of: ${SUBTITLE_MODES.join(', ')}`)
    return v
  },
  playbackQuality: (v) => {
    if (typeof v !== 'string' || !QUALITIES.includes(v as QualityPreference)) throw new PreferenceValidationError(`playbackQuality must be one of: ${QUALITIES.join(', ')}`)
    return v
  },
}

function validateLanguage(field: string): Validator {
  return (v) => {
    if (v === null || v === '') return null
    if (typeof v !== 'string' || v.length > 32) throw new PreferenceValidationError(`${field} must be a language code or null`)
    const c = canonicalLanguage(v)
    if (!c) throw new PreferenceValidationError(`${field} is not a recognised language`)
    return c
  }
}

type PreferenceListener = (db: DrizzleDB, userId: string, prev: ViewerPreferences, next: ViewerPreferences) => void
const listeners: PreferenceListener[] = []
/** Extension point: derived data that depends on a preference (e.g. a consent) learns when it changed. Must not throw. */
export function registerPreferenceListener(fn: PreferenceListener): void {
  if (!listeners.includes(fn)) listeners.push(fn)
}

/** Register extra preference fields (later phases extend the schema here). */
export function registerPreferenceField<K extends string>(key: K, defaultValue: unknown, validator: Validator): void {
  ;(DEFAULT_PREFERENCES as unknown as Record<string, unknown>)[key] = defaultValue
  ;(VALIDATORS as unknown as Record<string, Validator>)[key] = validator
}

function sanitize(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, validator] of Object.entries(VALIDATORS)) {
    if (k in raw) {
      try {
        out[k] = validator(raw[k])
      } catch {
        // Stored value no longer valid (e.g. schema evolved) — fall back to default.
      }
    }
  }
  return out
}

export async function getPreferences(db: DrizzleDB, userId: string): Promise<ViewerPreferences> {
  const [row] = await db.select().from(userPreferences).where(eq(userPreferences.user_id, userId)).limit(1)
  let stored: Record<string, unknown> = {}
  if (row) {
    try {
      const parsed = JSON.parse(row.prefs_json)
      if (parsed && typeof parsed === 'object') stored = sanitize(parsed as Record<string, unknown>)
    } catch { /* corrupt row → defaults */ }
  }
  return { ...structuredClone(DEFAULT_PREFERENCES), ...stored } as ViewerPreferences
}

/** Partial update. Throws PreferenceValidationError on any invalid or unknown field. */
export async function updatePreferences(db: DrizzleDB, userId: string, patch: Record<string, unknown>): Promise<ViewerPreferences> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new PreferenceValidationError('Body must be an object')
  const validated: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    const validator = (VALIDATORS as Record<string, Validator>)[k]
    if (!validator) throw new PreferenceValidationError(`Unknown preference: ${k}`)
    validated[k] = validator(v)
  }
  const current = await getPreferences(db, userId)
  const next = { ...current, ...validated }
  const now = new Date().toISOString()
  await db.insert(userPreferences)
    .values({ user_id: userId, prefs_json: JSON.stringify(next), updated_at: now })
    .onConflictDoUpdate({ target: userPreferences.user_id, set: { prefs_json: JSON.stringify(next), updated_at: now } })
  for (const fn of listeners) {
    try { fn(db, userId, current, next as ViewerPreferences) } catch { /* a listener must never break a preference save */ }
  }
  return next as ViewerPreferences
}
