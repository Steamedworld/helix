import { createHash, createPublicKey, verify as edVerify } from 'crypto'

/** SHA-256 and Ed25519 verification only. Helix never holds, reads or generates a publisher's private key. */
export const sha256Hex = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex')

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const B64URL = /^[A-Za-z0-9_-]*$/

export function b64url(s: string): Buffer | null {
  if (!B64URL.test(s)) return null
  return Buffer.from(s, 'base64url')
}
export const fingerprintOf = (raw: Uint8Array): string => `sha256:${sha256Hex(raw)}`
export const keyIdOf = (raw: Uint8Array): string => `ed25519:${sha256Hex(raw).slice(0, 16)}`

/** Verifies `domain || message` under a raw 32-byte Ed25519 public key. Any malformed input is simply "not valid". */
export function verifyEd25519(rawPublic: Uint8Array, domain: string, message: Uint8Array, signatureB64: string): boolean {
  const sig = b64url(signatureB64)
  if (!sig || sig.length !== 64 || rawPublic.length !== 32) return false
  try {
    const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(rawPublic)]), format: 'der', type: 'spki' })
    return edVerify(null, Buffer.concat([Buffer.from(domain, 'utf8'), Buffer.from(message)]), key, sig)
  } catch { return false }
}
