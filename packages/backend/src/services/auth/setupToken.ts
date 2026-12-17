/**
 * One-time production setup token (Wave X, finding D-5).
 *
 * Without it, the first person to reach a fresh Home could claim the administrator account. In production (or when
 * HELIX_REQUIRE_SETUP_TOKEN=1) first-run setup needs a token that only the operator can read:
 *   - HELIX_SETUP_TOKEN, if the operator sets it (at least 24 characters), or
 *   - otherwise a random token written to <data dir>/setup-token (owner-only file); the log names the file, never the value.
 * The token works once: a successful setup deletes the file and forgets the value. Wrong tokens are throttled and never
 * echoed. Fails closed: if a token is required but none was provisioned, setup is refused.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { writeFileSync, rmSync, chmodSync, existsSync } from 'fs'
import { join } from 'path'

export const MIN_TOKEN_LENGTH = 24
const MAX_FAILURES = 5
const WINDOW_MS = 10 * 60_000

let expected: Buffer | null = null
let filePath: string | null = null
let failures: number[] = []

const digest = (s: string) => createHash('sha256').update(s).digest()

export function setupTokenRequired(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.HELIX_REQUIRE_SETUP_TOKEN === '1'
}

/** Provision the token at startup when setup is still needed. Returns where the operator finds it (never the value). */
export function provisionSetupToken(dataDir: string): { source: 'env' | 'file'; file?: string } | null {
  if (!setupTokenRequired()) return null
  const fromEnv = process.env.HELIX_SETUP_TOKEN
  if (fromEnv) {
    if (fromEnv.length < MIN_TOKEN_LENGTH) throw new Error(`HELIX_SETUP_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`)
    expected = digest(fromEnv); filePath = null
    return { source: 'env' }
  }
  const token = randomBytes(32).toString('hex')
  const file = join(dataDir, 'setup-token')
  writeFileSync(file, token + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
  expected = digest(token); filePath = file
  return { source: 'file', file }
}

export type SetupTokenCheck = 'ok' | 'not_required' | 'missing' | 'wrong' | 'throttled' | 'unprovisioned'

export function checkSetupToken(provided: unknown, now = Date.now()): SetupTokenCheck {
  if (!setupTokenRequired()) return 'not_required'
  failures = failures.filter((t) => now - t < WINDOW_MS)
  if (failures.length >= MAX_FAILURES) return 'throttled'
  if (!expected) return 'unprovisioned'
  if (typeof provided !== 'string' || provided.length === 0) return 'missing'
  if (timingSafeEqual(digest(provided.trim()), expected)) return 'ok'
  failures.push(now)
  return 'wrong'
}

/** Called after a successful setup: the token cannot be used again and its file is removed. */
export function consumeSetupToken(): void {
  expected = null
  failures = []
  if (filePath && existsSync(filePath)) rmSync(filePath, { force: true })
  filePath = null
}

/** Test support only. */
export function resetSetupTokenForTests(): void { expected = null; filePath = null; failures = [] }
