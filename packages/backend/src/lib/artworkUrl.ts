import { signArtworkToken } from './signedTokens'

/**
 * Client-facing artwork URL for an item. Never exposes the stored path: local
 * artwork is served through the signed artwork route, Trusted Home artwork through
 * the node proxy route.
 */
export function artworkUrl(
  mediaItemId: string,
  kind: 'poster' | 'backdrop',
  pathValue: string | null | undefined,
  baseUrl: string | null | undefined,
  userId?: string
): string | null {
  if (!pathValue) return null
  const base = baseUrl ?? ''
  if (pathValue.startsWith('remote-artwork://')) {
    const nodeId = pathValue.slice('remote-artwork://'.length)
    return `${base}/api/v1/nodes/${nodeId}/media/${mediaItemId}/artwork/${kind}`
  }
  const path = `${base}/api/v1/media/${mediaItemId}/artwork/${kind}`
  if (!userId) return path
  const token = signArtworkToken(mediaItemId, kind, userId)
  return `${path}?token=${token}`
}
