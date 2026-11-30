import { registerPreferenceField, PreferenceValidationError } from './preferences'

/**
 * Personal-experience preference fields (Phase 4), registered on the shared
 * per-member preference document.
 */

export const HOME_ROW_KINDS = ['continue', 'next_up', 'watchlist', 'because', 'recommended', 'recently_added', 'collections'] as const
export type HomeRowKind = typeof HOME_ROW_KINDS[number]

const bool = (field: string) => (v: unknown) => {
  if (typeof v !== 'boolean') throw new PreferenceValidationError(`${field} must be true or false`)
  return v
}

let registered = false
export function registerPersonalPreferences(): void {
  if (registered) return
  registered = true
  registerPreferenceField('autoplayNext', true, bool('autoplayNext'))
  registerPreferenceField('recommendationsEnabled', true, bool('recommendationsEnabled'))
  registerPreferenceField('homeHiddenRows', [], (v) => {
    if (!Array.isArray(v) || v.length > HOME_ROW_KINDS.length || v.some((x) => !(HOME_ROW_KINDS as readonly string[]).includes(x as string))) {
      throw new PreferenceValidationError(`homeHiddenRows must list row kinds from: ${HOME_ROW_KINDS.join(', ')}`)
    }
    return [...new Set(v as string[])]
  })
}

registerPersonalPreferences()

export interface PersonalPreferences {
  autoplayNext: boolean
  recommendationsEnabled: boolean
  homeHiddenRows: HomeRowKind[]
}
