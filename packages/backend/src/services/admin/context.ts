import { statfsSync } from 'fs'
import type { DrizzleDB } from '../../db/client'
import type { AdminContext } from './types'

/** Production context: real clock, real file system. Tests pass their own `now` and seams. */
export function makeContext(db: DrizzleDB, dataDir: string, localNodeId: string, over: Partial<AdminContext> = {}): AdminContext {
  return {
    db, dataDir, localNodeId, now: () => new Date(),
    statfs: (p) => {
      try { const s = statfsSync(p); return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bfree) * Number(s.bsize), avail: Number(s.bavail) * Number(s.bsize) } } catch { return null }
    },
    ...over,
  }
}
