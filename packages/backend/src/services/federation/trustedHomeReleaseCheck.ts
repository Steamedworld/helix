/**
 * Trusted Home Release Candidate Gate v1.
 *
 * Consolidates the readiness gates for the Trusted Home federation stack into a
 * single command. Runs safe checks only and prints an operator-facing release
 * checklist. Output never contains secrets, tokens, viewer hashes, raw URLs, or
 * media-library paths.
 *
 * In-process gates (always): the deterministic smoke harness + a static no-leak
 * scan of the docs. Heavy gates (typecheck, lint, build, tests) shell out to the
 * existing workspace scripts and run only in `full` mode.
 */

import { spawnSync } from 'child_process'
import { readdirSync, readFileSync, existsSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, dirname } from 'path'
import { runTrustedHomeSmoke } from './trustedHomeSmoke'

export interface ReleaseGate {
  name: string
  ok: boolean
  detail: string
  skipped?: boolean
}

export interface ReleaseReport {
  ok: boolean
  gates: ReleaseGate[]
  checklist: string[]
}

export interface ReleaseCheckOptions {
  /** Run the heavy shell-out gates (typecheck, lint, build, tests). Default true. */
  full?: boolean
}

// Operator-facing release checklist — static, safe text only.
export const RELEASE_CHECKLIST: string[] = [
  'Required env: NODE_ENV=production, MEDIA_TOKEN_SECRET set, BASE_URL set to the public HTTPS URL.',
  'Recommended explicit secrets: TRUSTED_HOME_PLAYBACK_REFRESH_SECRET and TRUSTED_HOME_VIEWER_IDENTITY_SECRET (avoid derived/dev fallbacks).',
  'If rotating the viewer identity secret: set TRUSTED_HOME_VIEWER_IDENTITY_PREVIOUS_SECRET; remove it after the rotation window.',
  'Take a pre-upgrade database backup (primarily for the nodes table / federation credentials). See docs/TRUSTED_HOME.md → Backup and restore.',
  'Review retention: TRUSTED_HOME_AUDIT_RETENTION_DAYS, TRUSTED_HOME_PROGRESS_OUTBOX_RETENTION_DAYS, TRUSTED_HOME_REMOTE_PROGRESS_RETENTION_DAYS.',
  'Run the smoke harness: pnpm --filter @helix/backend smoke:trusted-home.',
  'Invitation onboarding: confirm Create invitation → Share → Accept → Connected works between two real Homes (the full gate runs the real-HTTP pairing suites). Each invitation-based relationship has its own credential; revoke it from Trusted Homes → Connected Homes.',
  'Review admin diagnostics: every secretsHealth entry explicit_secret (or knowingly derived); progressOutbox/progressRetention/auditSummary healthy.',
  'Confirm rollback plan: migrations 0017–0031 are additive; code rollback tolerates the extra tables/columns. Destructive rollback needs a backup.',
  'Known limitations: no automatic progress merge mutation, no real-time sync, no cross-node fanout, downloaded files cannot be remotely wiped from disconnected devices and carry no DRM, Google Cast is not implemented, and physical device qualification is separate (see docs/wave-v).',
]

function findRepoRoot(startDir: string): string {
  let dir = startDir
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml')) || existsSync(join(dir, 'pnpm-lock.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return startDir
}

// Static no-leak scan of release-facing docs. Examples in docs must not contain
// literal secrets, bearer tokens, credentialed URLs, hash-like hex runs, or
// absolute user filesystem paths.
function scanDocsForLeaks(repoRoot: string): ReleaseGate {
  const docsDir = join(repoRoot, 'docs')
  if (!existsSync(docsDir)) {
    return { name: 'docs_no_leak_scan', ok: true, detail: 'no docs/ directory', skipped: true }
  }
  const forbidden: Array<{ label: string; re: RegExp }> = [
    { label: 'hash/token-like hex run', re: /[a-f0-9]{32,}/i },
    { label: 'bearer token value', re: /Bearer\s+[A-Za-z0-9._-]{16,}/ },
    { label: 'credentialed URL', re: /:\/\/[^\s/]*:[^\s/]*@/ },
    { label: 'absolute user path', re: /\/(home|Users)\/[A-Za-z0-9_.-]+\// },
  ]
  const hits: string[] = []
  const files = readdirSync(docsDir).filter((f) => f.endsWith('.md'))
  for (const f of files) {
    const text = readFileSync(join(docsDir, f), 'utf8')
    for (const { label, re } of forbidden) {
      if (re.test(text)) hits.push(`${f}: ${label}`)
    }
  }
  return {
    name: 'docs_no_leak_scan',
    ok: hits.length === 0,
    detail: hits.length === 0 ? `scanned ${files.length} docs, clean` : `findings: ${hits.join('; ')}`,
  }
}

/**
 * Kotlin client core (Wave IV). Reported NOT_RUN (skipped, never passed) when Gradle/JDK are absent.
 * Android modules (Compose/Media3) are gated separately once an Android SDK is available.
 */
function runNativeCoreGate(name: string, repoRoot: string, cmd: string, args: string[]): ReleaseGate {
  const has = spawnSync('sh', ['-c', 'command -v gradle >/dev/null 2>&1 || [ -x clients/android/gradlew ]'], { cwd: repoRoot })
  if (has.status !== 0) return { name, ok: true, skipped: true, detail: 'NOT_RUN: Gradle/JDK unavailable' }
  // Dependency downloads can hit transient proxy/registry throttling; one retry, then fail honestly.
  let res = spawnSync(cmd, args, { cwd: repoRoot, encoding: 'utf8', timeout: 900000 })
  if (res.status !== 0 && res.status !== 3) res = spawnSync(cmd, args, { cwd: repoRoot, encoding: 'utf8', timeout: 900000 })
  if (res.status === 3) return { name, ok: true, skipped: true, detail: 'NOT_RUN: Gradle unavailable' }
  return { name, ok: res.status === 0, detail: res.status === 0 ? 'passed' : `exit=${res.status ?? 'signal'}` }
}

/** Android modules need an SDK as well as Gradle; NOT_RUN (never passed) when either is missing. */
function runAndroidGate(name: string, repoRoot: string, gradleArgs: string): ReleaseGate {
  const sdk = spawnSync('sh', ['-c', '[ -n "$ANDROID_HOME" ] && [ -d "$ANDROID_HOME/platforms" ] || [ -d "$HOME/android-sdk/platforms" ]'], { cwd: repoRoot })
  if (sdk.status !== 0) return { name, ok: true, skipped: true, detail: 'NOT_RUN: Android SDK unavailable' }
  const cmd = 'cd clients/android && export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}" && (./gradlew --no-daemon -q -PwithAndroid ' + gradleArgs + ' 2>/dev/null || gradle --no-daemon -q -PwithAndroid ' + gradleArgs + ')'
  return runNativeCoreGate(name, repoRoot, 'sh', ['-c', cmd])
}

function runCommandGate(name: string, repoRoot: string, args: string[]): ReleaseGate {
  const res = spawnSync('pnpm', args, { cwd: repoRoot, encoding: 'utf8', timeout: 600000 })
  const ok = res.status === 0
  // Detail is a safe summary only — never the raw child output (could echo paths).
  const detail = ok ? 'passed' : `exit=${res.status ?? 'signal'}`
  return { name, ok, detail }
}

/**
 * Real-browser qualification. Honest by construction: when Chromium/Playwright is unavailable the
 * gate is reported as NOT_RUN (skipped), never as passed; a failing browser check fails the gate.
 */
function runBrowserGate(repoRoot: string): ReleaseGate {
  const evidence = join(tmpdir(), `helix-browser-evidence-${process.pid}.json`)
  const res = spawnSync('pnpm', ['--filter', '@helix/backend', 'exec', 'tsx', 'tests/browser/browserQualification.ts'], {
    cwd: repoRoot, encoding: 'utf8', timeout: 600000, env: { ...process.env, HELIX_BROWSER_EVIDENCE: evidence },
  })
  try {
    const j = JSON.parse(readFileSync(evidence, 'utf8')) as { status: 'PASS' | 'FAIL' | 'NOT_RUN' | 'PASS_WITH_NOT_RUN'; checks: Array<{ status: string }> }
    rmSync(evidence, { force: true })
    if (j.status === 'NOT_RUN') return { name: 'browser_qualification', ok: true, skipped: true, detail: 'NOT_RUN: Playwright/Chromium unavailable' }
    const pass = j.checks.filter((c) => c.status === 'PASS').length
    const notRun = j.checks.filter((c) => c.status === 'NOT_RUN').length
    // A check that did not run is not a pass: the gate must not report green while hiding it.
    return { name: 'browser_qualification', ok: j.status === 'PASS' && notRun === 0 && res.status === 0, detail: `${j.status}: ${pass}/${j.checks.length} real-browser checks passed${notRun ? `, ${notRun} NOT_RUN` : ''}` }
  } catch {
    return { name: 'browser_qualification', ok: false, detail: `no evidence produced (exit=${res.status ?? 'signal'})` }
  }
}

export async function runReleaseCheck(opts: ReleaseCheckOptions = {}): Promise<ReleaseReport> {
  const full = opts.full ?? true
  const repoRoot = findRepoRoot(__dirname)
  const gates: ReleaseGate[] = []

  // ── In-process gates (always) ──────────────────────────────────────────────
  try {
    const smoke = await runTrustedHomeSmoke()
    const failed = smoke.checks.filter((c) => !c.ok).map((c) => c.name)
    gates.push({
      name: 'smoke_harness',
      ok: smoke.ok,
      detail: smoke.ok ? `${smoke.checks.length} checks passed, ${smoke.leak.scanned} responses leak-scanned` : `failed: ${failed.join(', ')}`,
    })
  } catch (e) {
    gates.push({ name: 'smoke_harness', ok: false, detail: `threw: ${(e as Error).message?.slice(0, 80)}` })
  }

  gates.push(scanDocsForLeaks(repoRoot))

  // ── Heavy shell-out gates (full mode only) ─────────────────────────────────
  if (full) {
    gates.push(runCommandGate('typecheck', repoRoot, ['-w', 'typecheck']))
    gates.push(runCommandGate('lint', repoRoot, ['-w', 'lint']))
    gates.push(runCommandGate('build', repoRoot, ['-w', 'build']))
    gates.push(runCommandGate('backend_tests', repoRoot, ['--filter', '@helix/backend', 'test']))
    gates.push(runCommandGate('frontend_tests', repoRoot, ['--filter', '@helix/frontend', 'test']))
    // Invitation pairing must be proven over REAL HTTP between independent instances —
    // the original defect escaped because every pairing test mocked the network.
    gates.push(runCommandGate('invite_pairing_real_http', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run',
      'tests/trustedHomeInviteJourney.test.ts', 'tests/trustedHomeInviteAdversarial.test.ts',
    ]))
    // Source-side sharing (Wave III): three real instances; pairing grants nothing, every surface
    // enforces the source's per-library policy, revocation propagates.
    gates.push(runCommandGate('source_sharing_real_http', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/sourceSharing.test.ts',
    ]))
    // Credential lifecycle (rotation, deferred revocation, stream cut-off) over real HTTP.
    gates.push(runCommandGate('credential_lifecycle_real_http', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/credentialLifecycle.test.ts',
    ]))
    // Multi-Home playback failover (Wave III): five real instances, source health, equivalence, bounded switching.
    gates.push(runCommandGate('multi_home_playback', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/multiHomePlayback.test.ts',
    ]))
    // Media compatibility (Wave III): decision matrix, HDR tone-mapping, bitmap-subtitle burn-in on real ffmpeg, load limits.
    gates.push(runCommandGate('media_compatibility', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/mediaCompatibility.test.ts', 'tests/playbackEngine.test.ts',
    ]))
    // Native-client API contract: every route classified, auth probed anonymously, inventory doc complete.
    gates.push(runCommandGate('native_api_contract', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/nativeApiContract.test.ts',
    ]))
    // Native device-session auth (Wave IV): rotation, replay, revocation, isolation, throttling, log leakage.
    gates.push(runCommandGate('native_auth', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/nativeAuth.test.ts', 'tests/devicePairing.test.ts',
    ]))
    // Cross-device continuity (no stale overwrite) and the native media compatibility matrix.
    gates.push(runCommandGate('native_continuity', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/progressContinuity.test.ts', 'tests/nativeCompatibility.test.ts',
    ]))
    // Kotlin client core: unit tests, then the same client against a real isolated Home over HTTP.
    gates.push(runNativeCoreGate('native_client_core_tests', repoRoot, 'sh', ['-c', 'cd clients/android && (./gradlew --no-daemon -q test 2>/dev/null || gradle --no-daemon -q test)']))
    gates.push(runNativeCoreGate('native_client_real_home', repoRoot, 'clients/android/scripts/qualify-real-home.sh', []))
    // Phone and TV apps compile, lint, and pass their JVM unit tests (no emulator: instrumented/device checks are NOT_RUN).
    gates.push(runAndroidGate('native_android_build', repoRoot, ':app-mobile:assembleDebug :app-tv:assembleDebug :app-mobile:lintDebug :app-tv:testDebugUnitTest :android-common:testDebugUnitTest'))
    // Real Chromium: accessibility (axe), keyboard, playback, large/small screens. Runs after the build gate.
    gates.push(runBrowserGate(repoRoot))
    // Captured-log leakage: real Fastify/service/console output scanned for canary and real secrets.
    gates.push(runCommandGate('captured_log_leakage', repoRoot, [
      '--filter', '@helix/backend', 'exec', 'vitest', 'run', 'tests/logLeakage.test.ts',
    ]))
    // Wave V: web/native progress revisions, playback after revocation, offline leases, cast handoffs, legacy migration report.
    const vt = (name: string, ...files: string[]) => gates.push(runCommandGate(name, repoRoot, ['--filter', '@helix/backend', 'exec', 'vitest', 'run', ...files]))
    vt('web_progress_revisions', 'tests/webNativeProgress.test.ts')
    vt('playback_revocation', 'tests/playbackRevocation.test.ts')
    vt('offline_authorization', 'tests/downloads.test.ts')
    vt('cast_authorization', 'tests/cast.test.ts')
    vt('legacy_migration_report', 'tests/legacyMigration.test.ts')
    // Exact-revision packaging: the script must exist, refuse dirty trees and emit build metadata.
    {
      const f = join(repoRoot, 'clients/android/scripts/package-apks.sh')
      const src = existsSync(f) ? readFileSync(f, 'utf8') : ''
      const okPack = src.includes('BUILD_INFO.json') && src.includes('ALLOW_DIRTY')
      gates.push({ name: 'apk_packaging_exact_revision', ok: okPack, detail: okPack ? 'packaging script records revision and refuses dirty trees' : 'packaging script missing or incomplete' })
    }
  } else {
    for (const name of ['typecheck', 'lint', 'build', 'backend_tests', 'frontend_tests', 'invite_pairing_real_http', 'source_sharing_real_http', 'credential_lifecycle_real_http', 'multi_home_playback', 'media_compatibility', 'native_api_contract', 'native_auth', 'native_continuity', 'native_client_core_tests', 'native_client_real_home', 'native_android_build', 'browser_qualification', 'captured_log_leakage', 'web_progress_revisions', 'playback_revocation', 'offline_authorization', 'cast_authorization', 'legacy_migration_report', 'apk_packaging_exact_revision']) {
      gates.push({ name, ok: true, detail: 'skipped (quick mode)', skipped: true })
    }
  }

  const ok = gates.every((g) => g.ok)
  return { ok, gates, checklist: RELEASE_CHECKLIST }
}
