import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { randomBytes } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { assertAnchor, assertState, canonical, parseTrustRoot, type ConsumerState, type LedgerAnchor, type TrustRoot } from './contract'

/**
 * Durable cultural state.
 *
 *   database (authoritative, inside every ordinary Home backup): pinned trust root and approved keys, consumer state
 *     (cumulative revocation ledger, reinstatement acknowledgements, accepted generation hashes), generation records,
 *     import events.
 *   data directory (re-importable): verified package files of retained generations, staged imports.
 *   anchor (OUTSIDE every backup): a tiny monotonic record with no cultural content (ids, counts and a digest only).
 *
 * Commit order: generation files (temp → fsync → rename) → one database transaction → anchor (temp → fsync → rename).
 * A crash leaves state ahead of the anchor (safe, completed at the next start) or orphan files (ignored), never a
 * state behind its anchor.
 */
export interface BridgePaths { root: string; inbox: string; staging: string; generations: string; anchor: string }

export function bridgePaths(dataDir: string, env: NodeJS.ProcessEnv = process.env): BridgePaths {
  const root = join(dataDir, 'cultural-bridge')
  return {
    root,
    inbox: env.HELIX_CULTURAL_INBOX ? env.HELIX_CULTURAL_INBOX : join(root, 'inbox'),
    staging: join(root, 'staging'),
    generations: join(root, 'generations'),
    anchor: env.HELIX_CULTURAL_ANCHOR_PATH ? env.HELIX_CULTURAL_ANCHOR_PATH : join(dataDir, 'cultural-anchor', 'anchor.json'),
  }
}

export interface BridgeRow { enabled: boolean; trustRoot: TrustRoot | null; trustPinnedAt: string | null; trustPinnedBy: string | null; state: ConsumerState | null; stateError: string | null; rotationProposal: RotationProposalRow | null; updatedAt: string | null }
export interface RotationProposalRow { fromKeyId: string; toKeyId: string; toPublicKey: string; toFingerprint: string; generation: number; proposedAt: string; manifestSha256: string }

interface RawBridge { enabled: number; trust_root_json: string | null; trust_pinned_at: string | null; trust_pinned_by: string | null; state_json: string | null; rotation_proposal_json: string | null; updated_at: string }

export function readBridge(db: DrizzleDB): BridgeRow {
  let r: RawBridge | undefined
  try { r = db.get<RawBridge>(sql`SELECT * FROM cultural_bridge WHERE id = 'default'`) } catch { r = undefined }
  if (!r) return { enabled: false, trustRoot: null, trustPinnedAt: null, trustPinnedBy: null, state: null, stateError: null, rotationProposal: null, updatedAt: null }
  let trustRoot: TrustRoot | null = null, state: ConsumerState | null = null, stateError: string | null = null, rotationProposal: RotationProposalRow | null = null
  try { trustRoot = r.trust_root_json ? parseTrustRoot(JSON.parse(r.trust_root_json)) : null } catch { stateError = 'trust_root_unreadable' }
  try { if (r.state_json) { const s = JSON.parse(r.state_json); assertState(s); state = s } } catch { stateError = stateError ?? 'state_unreadable' }
  try { rotationProposal = r.rotation_proposal_json ? JSON.parse(r.rotation_proposal_json) : null } catch { rotationProposal = null }
  return { enabled: r.enabled === 1, trustRoot, trustPinnedAt: r.trust_pinned_at, trustPinnedBy: r.trust_pinned_by, state, stateError, rotationProposal, updatedAt: r.updated_at }
}

export function ensureBridgeRow(db: DrizzleDB, at: string): void {
  db.run(sql`INSERT INTO cultural_bridge (id, enabled, updated_at) VALUES ('default', 0, ${at}) ON CONFLICT(id) DO NOTHING`)
}

export const stateJson = (s: ConsumerState): string => canonical(s)

// ---- durable files ------------------------------------------------------------------------------------------------

function fsyncPath(p: string): void {
  try { const fd = openSync(p, 'r'); try { fsyncSync(fd) } finally { closeSync(fd) } } catch { /* directories cannot be fsynced on some platforms */ }
}

export function writeDurable(path: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  const fd = openSync(tmp, 'w', 0o600)
  try { writeFileSync(fd, bytes); fsyncSync(fd) } finally { closeSync(fd) }
  renameSync(tmp, path)
  fsyncPath(dirname(path))
}

/** Writes a whole package directory atomically: a temporary sibling is filled and fsynced, then renamed into place. */
export function writePackageDir(dir: string, files: Map<string, Uint8Array>): void {
  if (existsSync(dir)) return
  const tmp = `${dir}.${randomBytes(6).toString('hex')}.tmp`
  for (const [rel, bytes] of files) {
    const p = join(tmp, rel)
    mkdirSync(dirname(p), { recursive: true })
    const fd = openSync(p, 'w', 0o600)
    try { writeFileSync(fd, bytes); fsyncSync(fd) } finally { closeSync(fd) }
  }
  fsyncPath(join(tmp, 'objects'))
  fsyncPath(tmp)
  mkdirSync(dirname(dir), { recursive: true })
  renameSync(tmp, dir)
  fsyncPath(dirname(dir))
}

export const removeTree = (p: string): void => { try { rmSync(p, { recursive: true, force: true }) } catch { /* best effort */ } }

export type AnchorRead = { ok: true; anchor: LedgerAnchor | undefined } | { ok: false; error: 'anchor_unreadable' }
export function readAnchor(path: string): AnchorRead {
  if (!existsSync(path)) return { ok: true, anchor: undefined }
  try { const a = JSON.parse(readFileSync(path, 'utf8')); assertAnchor(a); return { ok: true, anchor: a } } catch { return { ok: false, error: 'anchor_unreadable' } }
}
export const writeAnchor = (path: string, a: LedgerAnchor): void => writeDurable(path, canonical(a))
