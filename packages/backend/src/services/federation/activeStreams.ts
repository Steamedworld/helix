/**
 * Registry of in-flight streams served to scoped Trusted Homes, so that withdrawing a grant or
 * revoking a relationship can end them instead of letting a long transfer run to completion.
 *
 * In-memory and per-process: it only ever *ends* streams, never authorises anything. A stream
 * not in the registry (e.g. after a restart, when all streams already ended) is unaffected.
 */
interface Entry { libraryId: string; destroy: () => void }

const streams = new Map<string, Set<Entry>>()

/** Track a stream; returns the function that untracks it (call on close). */
export function trackPeerStream(peerId: string, libraryId: string, destroy: () => void): () => void {
  const entry: Entry = { libraryId, destroy }
  let set = streams.get(peerId)
  if (!set) { set = new Set(); streams.set(peerId, set) }
  set.add(entry)
  return () => {
    const s = streams.get(peerId)
    s?.delete(entry)
    if (s && s.size === 0) streams.delete(peerId)
  }
}

/** End a peer's in-flight streams (all, or only those of one library). Returns how many were ended. */
export function terminatePeerStreams(peerId: string, libraryId?: string): number {
  const set = streams.get(peerId)
  if (!set) return 0
  let n = 0
  for (const e of [...set]) {
    if (libraryId && e.libraryId !== libraryId) continue
    try { e.destroy() } catch { /* already closed */ }
    set.delete(e)
    n++
  }
  if (set.size === 0) streams.delete(peerId)
  return n
}
