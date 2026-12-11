import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { BACKUP_DIR, checkDestination, listDestinations } from './backupDest'
import { compat, currentSchemaRevision, listBackups } from './backupStore'
import { PROBE_BOUNDS, failed, result, type ProbeDef } from './probeKit'
import { safeText } from './text'
import type { FactValue } from './types'

type Row = Record<string, FactValue>

/**
 * Protection probe: for each destination an administrator approved, is it still the same folder on the same device, is
 * there room, and what do the backup records say about age, verification, rehearsal and compatibility. It reads
 * identity files and folder listings only. It never writes to a destination and never looks anywhere that was not approved.
 */
export const backupsProbe: ProbeDef = {
  id: 'backups', heavy: true,
  run(ctx) {
    try {
      const now = ctx.now()
      const schema = currentSchemaRevision(ctx.db)
      let homeDev = ''
      try { homeDev = String(statSync(ctx.dataDir).dev) } catch { /* unknown */ }
      const dests: Row[] = []
      let total = 0
      for (const d of listDestinations(ctx.db)) {
        const chk = checkDestination(d, ctx)
        const recs = listBackups(ctx.db, d.id, 200)
        total += recs.length
        const newest = recs[0] ?? null
        const row: Row = {
          id: d.id, label: safeText(d.label, 60), kind: d.kind, state: chk.ok ? 'ok' : chk.state, reason: chk.ok ? 'The destination is the same folder on the same device that was approved.' : chk.reason,
          backups: recs.length, newestId: newest?.id ?? null, newestName: newest?.name ?? null, newestAt: newest?.createdAt ?? null, newestBytes: newest?.sizeBytes ?? null,
          newestVerifyStatus: newest?.verifyStatus ?? null, newestVerifiedAt: newest?.verifiedAt ?? null, newestRehearsedAt: newest?.rehearsedAt ?? null, newestRehearsalStatus: newest?.rehearsalStatus ?? null,
          newestCompat: newest ? compat(newest.schemaRevision, schema) : null, newestSchema: newest?.schemaRevision ?? null,
          freeBytes: null, totalBytes: null, sameDeviceAsHome: false, stagingLeft: 0,
        }
        if (chk.ok) {
          const fs = ctx.statfs?.(chk.real) ?? null
          row.freeBytes = fs?.avail ?? null; row.totalBytes = fs?.total ?? null
          row.sameDeviceAsHome = chk.dev === homeDev
          try {
            const dir = join(chk.real, BACKUP_DIR)
            if (existsSync(dir)) row.stagingLeft = readdirSync(dir).slice(0, 500).filter((n) => n.startsWith('.staging-')).length
          } catch { /* unreadable: leave 0, the identity check above already passed */ }
        }
        ctx.db.run(sql`UPDATE admin_backup_destinations SET last_checked_at = ${now.toISOString()}, last_status = ${row.state as string} WHERE id = ${d.id}`)
        dests.push(row)
      }
      let scratchLeft = 0
      for (const n of ['.admin-tmp', '.admin-restore']) { try { scratchLeft += readdirSync(join(ctx.dataDir, n)).length } catch { /* absent: none */ } }
      const lastRehearsal = ctx.db.get<{ t: string | null }>(sql`SELECT max(rehearsed_at) AS t FROM admin_backups WHERE rehearsal_status = 'ok'`)?.t ?? null
      const failedNewest = dests.filter((x) => x.newestVerifyStatus === 'failed').length
      return result(ctx, 'backups', 'ok', { destinations: dests as never, registered: dests.length, recordsTotal: total, scratchLeft, lastRehearsalOkAt: lastRehearsal, currentSchema: schema, failedNewest }, dests.length > PROBE_BOUNDS.maxRows ? { truncated: true } : {})
    } catch (e) { return failed(ctx, 'backups', e) }
  },
}
