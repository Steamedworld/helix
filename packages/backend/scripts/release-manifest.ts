/**
 * Release candidate manifest (Wave X-A). Reads the committed tree and writes a deterministic JSON manifest:
 * revision and dirty state, component versions, application identities, migration list with checksums, dependency
 * integrity pins, and (optionally) checksums of built artifacts. It generates no keys, signs nothing, publishes nothing.
 *
 *   tsx scripts/release-manifest.ts [--artifacts <dir>] [--out <file>] [--allow-dirty]
 *
 * Exit 2 when the working tree is dirty (unless --allow-dirty, in which case the manifest says dirty:true).
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { createHash } from 'crypto'
import { spawnSync } from 'child_process'

const root = resolve(__dirname, '../../..')
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined }
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const git = (...a: string[]) => spawnSync('git', a, { cwd: root, encoding: 'utf8' }).stdout.trim()
const read = (p: string) => readFileSync(join(root, p), 'utf8')

export function gradleIdentity(src: string) {
  const m = (re: RegExp) => re.exec(src)?.[1] ?? null
  return {
    applicationId: m(/applicationId\s*=\s*"([^"]+)"/),
    debugApplicationIdSuffix: m(/debug\s*\{[^}]*applicationIdSuffix\s*=\s*"([^"]*)"/),
    versionCode: Number(m(/versionCode\s*=\s*(\d+)/)),
    minSdk: Number(m(/minSdk\s*=\s*(\d+)/)),
    targetSdk: Number(m(/targetSdk\s*=\s*(\d+)/)),
    releaseMinified: /release\s*\{[^}]*isMinifyEnabled\s*=\s*true/.test(src),
  }
}

export function buildManifest(artifactsDir?: string) {
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== ''
  const migDir = join(root, 'packages/backend/drizzle')
  const migrations = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort().map((f) => ({ file: f, sha256: sha(readFileSync(join(migDir, f))) }))
  const pkg = (p: string) => { const j = JSON.parse(read(p)) as { name: string; version: string; engines?: unknown }; return { name: j.name, version: j.version, engines: j.engines ?? null } }
  const wrapper = read('clients/android/gradle/wrapper/gradle-wrapper.properties')
  const artifacts = artifactsDir && existsSync(artifactsDir)
    ? readdirSync(artifactsDir).filter((f) => /\.(apk|tgz|tar\.gz|zip)$/.test(f)).sort().map((f) => ({ file: f, bytes: statSync(join(artifactsDir, f)).size, sha256: sha(readFileSync(join(artifactsDir, f))) }))
    : []
  return {
    schema: 'helix-release-manifest/1',
    revision: git('rev-parse', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    dirty,
    components: {
      server: { ...pkg('packages/backend/package.json'), packageManager: JSON.parse(read('package.json')).packageManager },
      web: pkg('packages/frontend/package.json'),
      shared: pkg('packages/shared/package.json'),
      android: { version: read('clients/android/VERSION').trim(), mobile: gradleIdentity(read('clients/android/app-mobile/build.gradle.kts')), tv: gradleIdentity(read('clients/android/app-tv/build.gradle.kts')) },
    },
    integrity: {
      pnpmLockSha256: sha(read('pnpm-lock.yaml')),
      gradleWrapperDistributionSha256Pinned: /distributionSha256Sum=[0-9a-f]{64}/.test(wrapper),
      gradleDependencyVerification: existsSync(join(root, 'clients/android/gradle/verification-metadata.xml')),
    },
    database: { migrationCount: migrations.length, latest: migrations[migrations.length - 1]?.file ?? null, migrations },
    signing: { productionKeyPresentInRepository: false, releaseApkVariant: 'unsigned', note: 'Owner-controlled signing; see docs/wave-x/SIGNING_PROCEDURE.md' },
    artifacts,
  }
}

if (require.main === module) {
  const m = buildManifest(arg('--artifacts'))
  if (m.dirty && !process.argv.includes('--allow-dirty')) { process.stderr.write('refusing: working tree is dirty\n'); process.exit(2) }
  const text = JSON.stringify(m, null, 2) + '\n'
  const out = arg('--out')
  if (out) writeFileSync(out, text); else process.stdout.write(text)
}
