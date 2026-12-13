/**
 * Wave X-A/X-G: release hygiene. The committed tree must carry no signing material or private keys, the manifest must be
 * deterministic and must describe an unsigned, isolated-identity release, and the application identities must not collide.
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { readFileSync, existsSync } from 'fs'
import { join, resolve } from 'path'
import { buildManifest, gradleIdentity } from '../scripts/release-manifest'

const root = resolve(__dirname, '../../..')
const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).stdout.split('\0').filter(Boolean)

describe('no signing or private key material in the committed tree', () => {
  it('has no keystore, key or credential files', () => {
    const bad = tracked.filter((f) => /\.(jks|keystore|p12|pfx|pem|key|asc)$/i.test(f) || /(^|\/)(keystore\.properties|\.env(\.|$)|id_rsa|id_ed25519)/.test(f)).filter((f) => !/\.env\.example$/.test(f))
    expect(bad).toEqual([])
  })
  it('has no private-key blocks, age secret keys or signing passwords in text files', () => {
    const hits: string[] = []
    for (const f of tracked) {
      if (/\.(png|jpg|jpeg|webp|apk|bundle|woff2?|gz|zip|jar|so|ico|mp4|mkv)$/i.test(f)) continue
      const p = join(root, f)
      if (!existsSync(p)) continue
      const t = readFileSync(p, 'utf8')
      if (/-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY/.test(t) || /AGE-SECRET-KEY-1[0-9A-Z]{20,}/.test(t) || /\b(storePassword|keyPassword)\s*=\s*"[^"]+"/.test(t)) hits.push(f)
    }
    expect(hits).toEqual([])
  })
  it('the release variant has no signing config', () => {
    for (const f of ['clients/android/app-mobile/build.gradle.kts', 'clients/android/app-tv/build.gradle.kts']) expect(readFileSync(join(root, f), 'utf8')).not.toMatch(/signingConfig/)
  })
})

describe('release manifest', () => {
  const m = buildManifest()
  it('is deterministic for the same tree', () => { expect(JSON.stringify(buildManifest())).toBe(JSON.stringify(m)) })
  it('records an unsigned release and no production key', () => {
    expect(m.signing).toMatchObject({ productionKeyPresentInRepository: false, releaseApkVariant: 'unsigned' })
    expect(m.integrity.gradleWrapperDistributionSha256Pinned).toBe(true)
    expect(m.integrity.gradleDependencyVerification).toBe(true)
  })
  it('lists every migration once, in order, and matches the journal', () => {
    const journal = JSON.parse(readFileSync(join(root, 'packages/backend/drizzle/meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> }
    expect(m.database.migrations.map((x) => x.file)).toEqual(journal.entries.map((e) => `${e.tag}.sql`))
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i))
  })
  it('phone and TV have distinct application identities and increasing version codes', () => {
    const { mobile, tv } = m.components.android
    expect(mobile.applicationId).toBe('app.helix.mobile'); expect(tv.applicationId).toBe('app.helix.tv')
    expect(mobile.applicationId).not.toBe(tv.applicationId)
    expect(mobile.versionCode).toBeGreaterThan(0); expect(tv.versionCode).not.toBe(mobile.versionCode)
    expect(mobile.releaseMinified && tv.releaseMinified).toBe(true)
    expect(mobile.minSdk).toBe(26)
  })
  it('server, web and shared packages share one version', () => {
    const { server, web, shared } = m.components
    expect(new Set([server.version, web.version, shared.version]).size).toBe(1)
  })
  it('gradleIdentity reads the fields it reports', () => {
    expect(gradleIdentity('applicationId = "a.b"\nversionCode = 7\nminSdk = 26; targetSdk = 35')).toMatchObject({ applicationId: 'a.b', versionCode: 7, minSdk: 26, targetSdk: 35 })
  })
})
