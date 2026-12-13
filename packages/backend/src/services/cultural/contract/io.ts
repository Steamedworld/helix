import { lstatSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { LIMITS, PACKAGE_FILES, type Limits } from './constants'
import { fail } from './errors'

/**
 * Package transport readers. A package is a directory or an uncompressed ustar archive with exactly the fixed file set.
 * Every bound is checked before any content byte is interpreted. Nothing is extracted to disk, nothing is followed:
 * symbolic links, hard links, devices, prefixes, duplicate entries and trailing data are refused.
 */
export type PackageFiles = Map<string, Uint8Array>
const ALLOWED = new Set(PACKAGE_FILES)

export function assertSafeName(name: string): void {
  const bad = name.length === 0 || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)
    || name.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
  if (bad) fail('ARCHIVE_UNSAFE_PATH', `unsafe path ${JSON.stringify(name)}`)
}

export function readDirectory(dir: string, limits: Limits = LIMITS): PackageFiles {
  const files: PackageFiles = new Map()
  let total = 0
  const walk = (rel: string): void => {
    for (const entry of readdirSync(rel ? join(dir, rel) : dir).sort()) {
      const relPath = rel ? `${rel}/${entry}` : entry
      const st = lstatSync(join(dir, relPath))
      if (st.isSymbolicLink()) fail('ARCHIVE_UNSUPPORTED_ENTRY', `symbolic link ${relPath}`)
      if (st.isDirectory()) {
        if (relPath !== 'objects') fail('FILE_SET_MISMATCH', `unexpected directory ${relPath}`)
        walk(relPath)
        continue
      }
      if (!st.isFile()) fail('ARCHIVE_UNSUPPORTED_ENTRY', `not a regular file: ${relPath}`)
      if (!ALLOWED.has(relPath)) fail('FILE_SET_MISMATCH', `unexpected file ${relPath}`)
      if (st.size > limits.maxFileBytes) fail('FILE_TOO_LARGE', `${relPath} too large`)
      total += st.size
      if (total > limits.maxPackageBytes) fail('PACKAGE_TOO_LARGE', 'package too large')
      if (files.size >= limits.maxFiles) fail('TOO_MANY_FILES', 'too many files')
      const bytes = readFileSync(join(dir, relPath))
      if (bytes.length !== st.size) fail('ARCHIVE_MALFORMED', `${relPath} changed while it was read`)
      files.set(relPath, new Uint8Array(bytes))
    }
  }
  walk('')
  return files
}

const BLOCK = 512
function octal(buf: Buffer, off: number, len: number, what: string): number {
  const raw = buf.subarray(off, off + len).toString('ascii').replace(/\0.*$/s, '').trim()
  if (!/^[0-7]+$/.test(raw)) fail('ARCHIVE_MALFORMED', `bad ${what}`)
  return parseInt(raw, 8)
}

export function readTar(bytes: Uint8Array, limits: Limits = LIMITS): PackageFiles {
  if (bytes.length > limits.maxPackageBytes) fail('PACKAGE_TOO_LARGE', 'archive too large')
  if (bytes.length % BLOCK !== 0) fail('ARCHIVE_MALFORMED', 'archive length is not a multiple of 512')
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const files: PackageFiles = new Map()
  const zero = (o: number) => buf.subarray(o, o + BLOCK).every((b) => b === 0)
  let off = 0, total = 0
  for (;;) {
    if (off + BLOCK > buf.length) fail('ARCHIVE_MALFORMED', 'no end-of-archive marker')
    if (zero(off)) {
      if (off + 2 * BLOCK !== buf.length || !zero(off + BLOCK)) fail('ARCHIVE_MALFORMED', 'data after the end-of-archive marker')
      break
    }
    const h = buf.subarray(off, off + BLOCK)
    const nul = h.subarray(0, 100).indexOf(0)
    const name = h.subarray(0, nul === -1 ? 100 : nul).toString('utf8')
    if (h.subarray(345, 500).some((b) => b !== 0)) fail('ARCHIVE_UNSUPPORTED_ENTRY', 'ustar prefix is not supported')
    assertSafeName(name)
    if (h[156] !== 0x30 && h[156] !== 0) fail('ARCHIVE_UNSUPPORTED_ENTRY', `entry ${JSON.stringify(name)} is not a regular file`)
    const stored = octal(h, 148, 8, 'checksum')
    const tmp = Buffer.from(h)
    tmp.fill(0x20, 148, 156)
    let sum = 0
    for (const b of tmp) sum += b
    if (sum !== stored) fail('ARCHIVE_MALFORMED', 'header checksum mismatch')
    const size = octal(h, 124, 12, 'size')
    if (size > limits.maxFileBytes) fail('FILE_TOO_LARGE', `${name} too large`)
    total += size
    if (total > limits.maxPackageBytes) fail('PACKAGE_TOO_LARGE', 'archive contents too large')
    const padded = Math.ceil(size / BLOCK) * BLOCK
    if (off + BLOCK + padded > buf.length) fail('ARCHIVE_MALFORMED', 'entry overruns the archive')
    if (files.has(name)) fail('DUPLICATE_ENTRY', `duplicate entry ${JSON.stringify(name)}`)
    if (!ALLOWED.has(name)) fail('FILE_SET_MISMATCH', `unexpected entry ${JSON.stringify(name)}`)
    if (files.size >= limits.maxFiles) fail('TOO_MANY_FILES', 'too many entries')
    files.set(name, new Uint8Array(buf.subarray(off + BLOCK, off + BLOCK + size)))
    off += BLOCK + padded
  }
  return files
}

/** Reads a package path chosen by an administrator: a directory or a regular .tar file. Never a link. */
export function readPackagePath(path: string, limits: Limits = LIMITS): PackageFiles {
  const st = lstatSync(path)
  if (st.isSymbolicLink()) fail('ARCHIVE_UNSUPPORTED_ENTRY', 'the package path is a symbolic link')
  if (st.isDirectory()) return readDirectory(path, limits)
  if (!st.isFile()) fail('ARCHIVE_UNSUPPORTED_ENTRY', 'the package path is not a file or directory')
  if (st.size > limits.maxPackageBytes) fail('PACKAGE_TOO_LARGE', 'archive too large')
  return readTar(new Uint8Array(readFileSync(path)), limits)
}
