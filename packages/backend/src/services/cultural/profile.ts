import type { ConsumerEnvironment } from './contract'

/**
 * Which cultural packages this Home may accept.
 *
 *   production (the default, and ALWAYS when NODE_ENV=production): development trust roots and development-fixture
 *     packages are refused by the contract verifier; production cultural packages are not admitted yet either, so a
 *     production configuration accepts nothing at all.
 *   development-qualification: only when HELIX_CULTURAL_PROFILE=development-qualification is set explicitly in a
 *     non-production process (an isolated development or qualification Home). Synthetic fixture packages only.
 */
export interface CulturalProfile {
  environment: ConsumerEnvironment
  /** The production cultural profile is not admitted: every package and every trust root is refused. */
  productionPackagesAdmitted: false
  label: 'production' | 'development-qualification'
  reason: string
}

export function resolveCulturalProfile(env: NodeJS.ProcessEnv = process.env): CulturalProfile {
  const asked = env.HELIX_CULTURAL_PROFILE === 'development-qualification'
  if (asked && env.NODE_ENV !== 'production') {
    return { environment: 'development', productionPackagesAdmitted: false, label: 'development-qualification', reason: 'isolated development or qualification Home: synthetic development-fixture packages only' }
  }
  return {
    environment: 'production', productionPackagesAdmitted: false, label: 'production',
    reason: asked ? 'HELIX_CULTURAL_PROFILE=development-qualification is ignored in a production process' : 'normal configuration: development fixtures are refused and production cultural packages are not admitted',
  }
}
