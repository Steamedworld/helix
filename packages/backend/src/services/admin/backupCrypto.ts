import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { closeSync, fsyncSync, openSync, readSync, writeSync, constants as fsc } from 'fs'
import { canonical } from './text'

/**
 * Backup container format `helix-backup/1`.
 *
 *   key      scrypt(passphrase, random salt) → master; per-file encryption keys and a manifest MAC key come from HKDF-SHA256
 *            with distinct labels, so no key is ever used for two purposes
 *   payload  each file is cut into 1 MiB chunks; every chunk is AES-256-GCM with a counter nonce, and the chunk index and a
 *            "final chunk" flag are authenticated, so reordering, dropping, truncating or splicing chunks is detected
 *   record   [4-byte length][ciphertext][16-byte tag]
 *   manifest plain JSON with sizes and SHA-256 of every ciphertext file (so a damaged copy is detected WITHOUT the passphrase)
 *            and an HMAC over the whole manifest (so tampering is detected WITH it). The manifest holds no secrets.
 *
 * Output files are created exclusively (O_EXCL), mode 0600: an existing file or a pre-planted symlink makes the write fail.
 */
export const FORMAT = 'helix-backup/1'
export const CHUNK = 1024 * 1024
export const KDF = { alg: 'scrypt', N: 1 << 15, r: 8, p: 1 } as const
export const MIN_PASSPHRASE = 12
const TAG = 16

export class CryptoError extends Error { constructor(readonly code: 'bad_passphrase_or_tampered' | 'truncated' | 'bad_format' | 'cancelled' | 'size_mismatch') { super(code) } }

export function deriveMaster(passphrase: string, salt: Buffer, kdf: { N: number; r: number; p: number } = KDF): Buffer {
  return scryptSync(Buffer.from(passphrase.normalize('NFKC'), 'utf8'), salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * 1024 * 1024 })
}
const sub = (master: Buffer, salt: Buffer, label: string): Buffer => Buffer.from(hkdfSync('sha256', master, salt, `helix-backup/1 ${label}`, 32))
export const fileKey = (master: Buffer, salt: Buffer, label: string): Buffer => sub(master, salt, `enc ${label}`)
export const macKey = (master: Buffer, salt: Buffer): Buffer => sub(master, salt, 'mac')

const nonce = (i: number): Buffer => { const n = Buffer.alloc(12); n.writeBigUInt64BE(BigInt(i), 4); return n }
const aad = (label: string, i: number, last: boolean): Buffer => Buffer.from(`${FORMAT}|${label}|${i}|${last ? 1 : 0}`)

export interface FileDigest { cipherSize: number; cipherSha256: string; plainSize: number; plainSha256: string }
export interface Hooks { signal?: AbortSignal; /** Called between chunks so the caller can yield to other work. */ yieldNow?: () => Promise<void> }

const checkAbort = (h: Hooks) => { if (h.signal?.aborted) throw new CryptoError('cancelled') }

function readFull(fd: number, buf: Buffer, pos: number): number {
  let got = 0
  while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, pos + got); if (n === 0) break; got += n }
  return got
}
function writeAll(fd: number, buf: Buffer): void { let off = 0; while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off) }

/** Encrypt `src` into a NEW file `dest`. Never overwrites. */
export async function encryptFile(src: string, dest: string, key: Buffer, label: string, h: Hooks = {}): Promise<FileDigest> {
  const inFd = openSync(src, fsc.O_RDONLY)
  let outFd: number | null = null
  const plainHash = createHash('sha256'), cipherHash = createHash('sha256')
  let plainSize = 0, cipherSize = 0
  try {
    outFd = openSync(dest, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | (fsc.O_NOFOLLOW ?? 0), 0o600)
    const cur = Buffer.alloc(CHUNK)
    let next = Buffer.alloc(CHUNK)
    let pos = 0
    let n = readFull(inFd, cur, pos); pos += n
    for (let i = 0; ; i++) {
      checkAbort(h)
      let nn = 0
      if (n === CHUNK) { nn = readFull(inFd, next, pos); pos += nn }
      const last = !(n === CHUNK && nn > 0)
      const c = createCipheriv('aes-256-gcm', key, nonce(i))
      c.setAAD(aad(label, i, last))
      const body = Buffer.concat([c.update(cur.subarray(0, n)), c.final()])
      const rec = Buffer.alloc(4); rec.writeUInt32BE(body.length)
      const tag = c.getAuthTag()
      writeAll(outFd, rec); writeAll(outFd, body); writeAll(outFd, tag)
      cipherHash.update(rec); cipherHash.update(body); cipherHash.update(tag)
      plainHash.update(cur.subarray(0, n))
      plainSize += n; cipherSize += 4 + body.length + TAG
      if (last) break
      cur.set(next.subarray(0, nn)); n = nn
      if (h.yieldNow) await h.yieldNow()
    }
    fsyncSync(outFd)
    return { cipherSize, cipherSha256: cipherHash.digest('hex'), plainSize, plainSha256: plainHash.digest('hex') }
  } finally { closeSync(inFd); if (outFd !== null) closeSync(outFd) }
}

/** Decrypt `src` into a NEW file `dest` (or just check it, when `dest` is null). Fails on any tamper, reorder or truncation. */
export async function decryptFile(src: string, dest: string | null, key: Buffer, label: string, h: Hooks = {}): Promise<{ plainSize: number; plainSha256: string }> {
  const inFd = openSync(src, fsc.O_RDONLY)
  let outFd: number | null = null
  const plainHash = createHash('sha256')
  let plainSize = 0
  try {
    if (dest) outFd = openSync(dest, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | (fsc.O_NOFOLLOW ?? 0), 0o600)
    let pos = 0
    const head = Buffer.alloc(4)
    for (let i = 0; ; i++) {
      checkAbort(h)
      if (readFull(inFd, head, pos) < 4) throw new CryptoError('truncated')
      pos += 4
      const len = head.readUInt32BE()
      if (len > CHUNK) throw new CryptoError('bad_format')
      const body = Buffer.alloc(len), tag = Buffer.alloc(TAG)
      if (readFull(inFd, body, pos) < len) throw new CryptoError('truncated')
      pos += len
      if (readFull(inFd, tag, pos) < TAG) throw new CryptoError('truncated')
      pos += TAG
      // Is this the last record? Only if nothing follows.
      const probe = Buffer.alloc(1)
      const last = readFull(inFd, probe, pos) === 0
      let plain: Buffer
      try {
        const d = createDecipheriv('aes-256-gcm', key, nonce(i))
        d.setAAD(aad(label, i, last)); d.setAuthTag(tag)
        plain = Buffer.concat([d.update(body), d.final()])
      } catch { throw new CryptoError(last ? 'bad_passphrase_or_tampered' : 'bad_passphrase_or_tampered') }
      if (outFd !== null) writeAll(outFd, plain)
      plainHash.update(plain); plainSize += plain.length
      if (last) break
      if (h.yieldNow) await h.yieldNow()
    }
    if (outFd !== null) fsyncSync(outFd)
    return { plainSize, plainSha256: plainHash.digest('hex') }
  } finally { closeSync(inFd); if (outFd !== null) closeSync(outFd) }
}

/** SHA-256 and size of a file, read in bounded chunks. */
export async function digestFile(path: string, h: Hooks = {}): Promise<{ size: number; sha256: string }> {
  const fd = openSync(path, fsc.O_RDONLY)
  const hash = createHash('sha256'); const buf = Buffer.alloc(CHUNK); let size = 0; let pos = 0
  try {
    for (;;) { checkAbort(h); const n = readFull(fd, buf, pos); if (n === 0) break; hash.update(buf.subarray(0, n)); size += n; pos += n; if (n < CHUNK) break; if (h.yieldNow) await h.yieldNow() }
    return { size, sha256: hash.digest('hex') }
  } finally { closeSync(fd) }
}

export interface Manifest {
  format: typeof FORMAT
  backupId: string
  name: string
  createdAt: string
  appRevision: string
  schemaRevision: string
  nodeId: string
  kdf: { alg: 'scrypt'; N: number; r: number; p: number; salt: string }
  chunkSize: number
  files: Array<{ label: string; file: string; cipherSize: number; cipherSha256: string; plainSize: number; plainSha256: string }>
  classes: { authoritative: string[]; derivedInSnapshot: string[]; excluded: string[] }
  snapshotCheck: 'ok'
  mac?: string
}

export const manifestMac = (m: Manifest, mk: Buffer): string => { const { mac: _m, ...rest } = m; void _m; return createHmac('sha256', mk).update(canonical(rest)).digest('hex') }
export function verifyManifestMac(m: Manifest, mk: Buffer): boolean {
  if (typeof m.mac !== 'string' || !/^[0-9a-f]{64}$/.test(m.mac)) return false
  const a = Buffer.from(manifestMac(m, mk), 'hex'), b = Buffer.from(m.mac, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}
export const newSalt = (): Buffer => randomBytes(16)

const NAME = /^helix-\d{8}T\d{6}Z-[0-9a-f]{8}$/
export const isBackupName = (s: unknown): s is string => typeof s === 'string' && NAME.test(s)
export function parseManifest(text: string): Manifest | null {
  try {
    const m = JSON.parse(text) as Manifest
    if (m.format !== FORMAT || !isBackupName(m.name) || !Array.isArray(m.files) || !m.kdf || typeof m.kdf.salt !== 'string') return null
    for (const f of m.files) if (!/^[a-z_]{1,20}$/.test(f.label) || !/^[a-z_]{1,20}\.enc$/.test(f.file) || !Number.isInteger(f.cipherSize) || !/^[0-9a-f]{64}$/.test(f.cipherSha256)) return null
    if (m.kdf.alg !== 'scrypt' || !Number.isInteger(m.kdf.N) || m.kdf.N < 1 << 14 || m.kdf.N > 1 << 20 || m.kdf.r < 1 || m.kdf.r > 16 || m.kdf.p < 1 || m.kdf.p > 4) return null
    return m
  } catch { return null }
}
