import type { DrizzleDB } from '../../db/client'
import { makeContext } from './context'
import { runHealthCycle } from './engine'
import { recoverInterrupted } from './actions'
import './registry'
import { readAdminSettings } from './settings'

export interface AdminScheduler { start(): void; stop(): Promise<void>; tick(): Promise<void> }

/**
 * Background driver for the read-only health cycle. One timer, one cycle at a time, never faster than the configured
 * interval, and `unref`'d so it can never keep the process alive. It runs ONLY read-only probes; maintenance
 * schedules are a separate, owner-enabled mechanism (see maintenance scheduler) and are not started here.
 */
export function createAdminScheduler(db: DrizzleDB, dataDir: string, localNodeId: string, over: { enabled?: boolean; startDelayMs?: number } = {}): AdminScheduler {
  const enabled = over.enabled ?? (process.env.NODE_ENV !== 'test' && process.env.HELIX_ADMIN_SCHEDULER !== 'off')
  let timer: NodeJS.Timeout | null = null
  let active = false
  let current: Promise<void> | null = null

  const tick = async () => {
    const ctx = makeContext(db, dataDir, localNodeId)
    const settings = readAdminSettings(db)
    if (!settings.probes.enabled) return
    await runHealthCycle(ctx, { trigger: 'schedule' }).catch(() => undefined)
  }
  const loop = (delay: number) => {
    if (!active) return
    timer = setTimeout(() => {
      current = tick().finally(() => { current = null; loop(Math.max(5, readAdminSettings(db).probes.intervalMinutes) * 60_000) })
    }, delay)
    timer.unref?.()
  }
  return {
    tick,
    start() {
      // A crash can leave `executing` actions behind. They are resolved honestly at every start (never re-run), scheduler or not.
      void recoverInterrupted(makeContext(db, dataDir, localNodeId)).catch(() => undefined)
      if (active || !enabled) return
      active = true
      loop(over.startDelayMs ?? 45_000)
    },
    async stop() {
      active = false
      if (timer) clearTimeout(timer)
      timer = null
      if (current) await current
    },
  }
}
