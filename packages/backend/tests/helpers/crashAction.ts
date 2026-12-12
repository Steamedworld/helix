/** Test-only action for the process-kill qualification: its effect is an external file write, and it never gets to record completion. */
import { appendFileSync } from 'fs'
import type { ActionDef } from '../../src/services/admin/actions'

export const crashAction: ActionDef<{ marker: string; crash: boolean }> = {
  id: 'test.crashy', version: 1, title: 'Crashy', class: 'maintenance', schedulable: false, jobClass: 'maintenance.cache', lockGroup: 'test-crashy',
  parseTarget: (raw) => {
    const r = raw as { marker?: unknown; crash?: unknown } | null
    return typeof r?.marker === 'string' ? { ok: true, targetId: `m:${r.marker.slice(-24)}`, target: { marker: r.marker, crash: r.crash === true } } : { ok: false, message: 'marker required' }
  },
  preview: (_c, t) => ({ effects: ['Append to a marker file'], sideEffects: [], resourceCost: 'none', recovery: [], irreversible: false, fingerprint: 'fixed', affected: [{ marker: 'file' }], affectedCount: 1, info: { crash: t.crash } }),
  async run(_c, t) {
    appendFileSync(t.marker, 'effect\n')                       // the external side effect has happened
    if (t.crash) process.kill(process.pid, 'SIGKILL')          // ... and the process dies before completion can be recorded
    return { done: true }
  },
  async verify() { return { ok: true, detail: {} } },
  async recover() { return 'unknown' },                         // an action that cannot tell whether it took effect
}
