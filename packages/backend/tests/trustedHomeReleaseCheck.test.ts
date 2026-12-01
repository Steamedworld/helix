/**
 * Trusted Home release candidate gate — self-test (quick mode).
 *
 * Exercises the in-process gates (smoke harness + docs no-leak scan) and the
 * checklist generation without spawning the heavy shell-out gates.
 */

import { describe, it, expect } from 'vitest'
import { runReleaseCheck, RELEASE_CHECKLIST } from '../src/services/federation/trustedHomeReleaseCheck'

describe('Trusted Home release check (quick mode)', () => {
  it('passes the in-process gates and emits the checklist', async () => {
    const report = await runReleaseCheck({ full: false })

    const byName = Object.fromEntries(report.gates.map((g) => [g.name, g]))
    expect(byName['smoke_harness'].ok).toBe(true)
    expect(byName['docs_no_leak_scan'].ok).toBe(true)

    // Heavy gates are marked skipped (not failed) in quick mode.
    for (const name of ['typecheck', 'lint', 'build', 'backend_tests', 'frontend_tests', 'invite_pairing_real_http', 'source_sharing_real_http', 'credential_lifecycle_real_http', 'multi_home_playback', 'media_compatibility', 'native_api_contract', 'native_auth', 'native_continuity', 'native_client_core_tests', 'native_client_real_home', 'native_android_build', 'browser_qualification', 'captured_log_leakage', 'web_progress_revisions', 'playback_revocation', 'offline_authorization', 'cast_authorization', 'legacy_migration_report', 'apk_packaging_exact_revision', 'offline_encryption_at_rest', 'offline_resume_continuity', 'device_playback_repairs']) {
      expect(byName[name].skipped).toBe(true)
      expect(byName[name].ok).toBe(true)
    }

    expect(report.ok).toBe(true)
    expect(report.checklist).toBe(RELEASE_CHECKLIST)
    expect(report.checklist.length).toBeGreaterThan(5)
  }, 30000)

  it('checklist text carries no secrets, hashes, URLs, or absolute paths', () => {
    const text = RELEASE_CHECKLIST.join('\n')
    expect(text).not.toMatch(/[a-f0-9]{32,}/i)
    expect(text).not.toMatch(/Bearer\s+\S+/)
    expect(text).not.toMatch(/:\/\/\S+:\S+@/)
    expect(text).not.toMatch(/\/(home|Users)\/[A-Za-z0-9_.-]+\//)
  })
})
