import { draft, fmtBytes, num, ordered, rows, rule, str } from './ruleKit'
import type { FactValue, Rule } from './types'

const volumeFree = (pct: number, warn: number, act: number) => (pct < act ? 'action' as const : pct < warn ? 'attention' as const : null)

const lowSpace = rule({
  id: 'storage.low_space', version: 1, title: 'The Home\'s storage is running low', area: 'storage', probes: ['storage'],
  evaluate(input) {
    const f = input.probes.storage.facts
    if (f.volumeAvailable !== true || typeof f.freePct !== 'number') return []
    const sev = volumeFree(f.freePct, input.settings.thresholds.storageFreeWarnPct, input.settings.thresholds.storageFreeActionPct)
    if (!sev) return []
    return [draft(this, input, 'storage', {
      subjectKind: 'volume', subjectId: 'data', subjectLabel: 'Home data folder volume', severity: sev,
      title: sev === 'action' ? 'The Home is almost out of storage' : 'The Home\'s storage is getting low',
      explanation: `Only ${f.freePct}% (${fmtBytes(num(f.availBytes))}) of the volume that holds the Home's database is free. When it fills, the database cannot be written and playback progress, sign-ins and scans fail.`,
      facts: { freePct: f.freePct, availBytes: num(f.availBytes), totalBytes: num(f.totalBytes), dbBytes: (f.dbBytes as number | null) ?? null, cacheBytes: num(f.cacheBytes) },
      remedies: [
        { label: 'Free space on the volume', guidance: 'Remove files that are not Helix\'s (old downloads, logs, other applications), or move the Home\'s data folder to a larger volume.' },
        ...(num(f.cacheBytes) > 0 ? [{ label: 'Review the conversion cache', guidance: 'The cache holds prepared offline copies and is refilled on demand. Clearing idle copies is previewed and needs your approval.', actionId: 'cache.clear_idle', target: {} }] : []),
      ],
      uncertainty: ['The figure is the free space the operating system reports to the Home; other users of the volume are included.'],
    })]
  },
})

const walLarge = rule({
  id: 'storage.wal_large', version: 1, title: 'The database journal has grown large', area: 'storage', probes: ['storage'],
  evaluate(input) {
    const f = input.probes.storage.facts
    const wal = f.walBytes
    if (typeof wal !== 'number' || wal < input.settings.thresholds.walWarnMb * 1024 * 1024) return []
    return [draft(this, input, 'storage', {
      subjectKind: 'database', subjectId: 'wal', subjectLabel: 'Database journal (WAL)', severity: 'attention',
      title: `The database journal is ${fmtBytes(wal)}`,
      explanation: 'The write-ahead journal normally folds back into the database by itself. A large one usually means a long-running reader is holding it open, or that the Home was busy. Folding it back is safe and loses nothing.',
      facts: { walBytes: wal, dbBytes: (f.dbBytes as number | null) ?? null },
      remedies: [{ label: 'Fold the journal into the database', guidance: 'A checkpoint copies the journal into the database file and truncates the journal. It can pause writes for a moment.', actionId: 'db.wal_checkpoint', target: {} }],
      uncertainty: ['If the size comes straight back, something keeps a read open; restarting the Home releases it.'],
    })]
  },
})

const cacheLarge = rule({
  id: 'storage.cache_large', version: 1, title: 'The conversion cache is nearly full', area: 'storage', probes: ['storage'],
  evaluate(input) {
    const f = input.probes.storage.facts
    const budget = num(f.cacheBudgetBytes), used = num(f.cacheBytes)
    if (budget <= 0 || (used / budget) * 100 < input.settings.thresholds.cacheWarnPct) return []
    return [draft(this, input, 'storage', {
      subjectKind: 'cache', subjectId: 'conversion', subjectLabel: 'Conversion cache', severity: 'info',
      title: `The conversion cache is ${Math.round((used / budget) * 100)}% full`,
      explanation: `Prepared offline copies take ${fmtBytes(used)} of a ${fmtBytes(budget)} budget. Helix removes the least recently used idle copy itself when a new one needs room, so a full cache is normal.`,
      facts: { cacheBytes: used, cacheBudgetBytes: budget, cacheArtifacts: num(f.cacheArtifacts) },
      remedies: [{ label: 'Clear idle copies', guidance: 'Optional. Copies in use by a download or playback are never touched. Clearing is previewed and needs your approval, and removed copies must be prepared again.', actionId: 'cache.clear_idle', target: {} }],
    })]
  },
})

const exhaustion = rule({
  id: 'storage.exhaustion_projected', version: 1, title: 'Storage is projected to run out', area: 'storage', probes: ['storage'],
  evaluate(input) {
    const f = input.probes.storage.facts
    const p = f.projection as Record<string, FactValue> | undefined
    if (!p || p.status !== 'projected' || typeof p.daysToFull !== 'number') return []
    const t = input.settings.thresholds
    if (p.daysToFull > t.projectionWarnDays) return []
    return [draft(this, input, 'storage', {
      subjectKind: 'volume', subjectId: 'data_projection', subjectLabel: 'Home data folder volume', severity: p.daysToFull <= t.projectionActionDays ? 'action' : 'attention',
      title: `Storage may be full in about ${Math.max(1, Math.round(p.daysToFull))} day${Math.round(p.daysToFull) === 1 ? '' : 's'}`,
      explanation: `Over the last ${p.spanDays} days the volume has been filling by about ${fmtBytes(num(p.bytesPerDay))} a day. At that rate the remaining ${fmtBytes(num(f.availBytes))} lasts roughly until ${str(p.projectedAt).slice(0, 10)}.`,
      facts: { daysToFull: p.daysToFull, bytesPerDay: p.bytesPerDay, availBytes: num(f.availBytes), samples: p.samples, spanDays: p.spanDays, r2: p.r2 },
      remedies: [{ label: 'Make room before then', guidance: 'Free space, or move the data folder to a larger volume. Check what is growing: the library volume and the Home\'s data folder are measured separately.' }],
      uncertainty: [`A straight-line estimate from ${p.samples} readings (steadiness ${p.r2}). A big import or deletion changes it, and it is not a promise.`],
    })]
  },
})

const libraryLowSpace = rule({
  id: 'storage.library_low_space', version: 1, title: 'A library\'s storage is running low', area: 'storage', probes: ['volumes'],
  evaluate(input) {
    const out = []
    const seen = new Set<string>()
    for (const l of rows(input.probes.volumes.facts.libraries)) {
      if (l.state !== 'ok' || typeof l.totalBytes !== 'number' || typeof l.availBytes !== 'number' || l.totalBytes <= 0) continue
      const key = str(l.mountPoint, str(l.id)); if (seen.has(key)) continue
      const pct = Math.round((l.availBytes / l.totalBytes) * 1000) / 10
      const sev = volumeFree(pct, input.settings.thresholds.storageFreeWarnPct, input.settings.thresholds.storageFreeActionPct)
      if (!sev) continue
      seen.add(key)
      out.push(draft(this, input, 'volumes', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: sev === 'action' ? 'attention' : 'info',
        title: `${str(l.name)}'s storage has ${pct}% free`,
        explanation: `${fmtBytes(l.availBytes)} of ${fmtBytes(l.totalBytes)} is free where this library lives. Helix only reads this storage; running low matters when you add more media or other programs write to it.`,
        facts: { freePct: pct, availBytes: l.availBytes, totalBytes: l.totalBytes },
        remedies: [{ label: 'Make room or add storage', guidance: 'Helix never moves or deletes your media. Free space outside Helix or add a larger drive.' }],
      }))
    }
    return ordered(out)
  },
})

/** A library's storage that cannot be used, with the cause told apart. The catalogue is NEVER treated as deleted because of it. */
const volumeUnavailable = rule({
  id: 'libraries.volume_unavailable', version: 1, title: 'A library\'s storage is unavailable', area: 'libraries', probes: ['volumes'],
  evaluate(input) {
    const label: Record<string, string> = { missing: 'folder not found', permission_denied: 'not permitted', not_directory: 'not a folder', io_error: 'storage not responding', suspect_unmounted: 'looks unmounted' }
    const out = []
    for (const l of rows(input.probes.volumes.facts.libraries)) {
      if (l.state === 'ok') continue
      const state = str(l.state)
      out.push(draft(this, input, 'volumes', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: state === 'suspect_unmounted' ? 'attention' : 'action',
        title: `${str(l.name)}: ${label[state] ?? 'storage unavailable'}`,
        explanation: `${str(l.reason)} Its ${num(l.catalogFiles)} catalogued file${num(l.catalogFiles) === 1 ? '' : 's'} stay in the catalogue and are NOT treated as deleted while the storage is unavailable; titles there cannot play until it is back.`,
        facts: { library: str(l.id), state, code: (l.code as string | null) ?? null, catalogFiles: num(l.catalogFiles), catalogMissingFlagged: num(l.catalogMissingFlagged), lastOkAt: (l.lastOkAt as string | null) ?? null },
        remedies: [
          { label: state === 'permission_denied' ? 'Fix the folder\'s permissions' : 'Reconnect or remount the storage', guidance: state === 'permission_denied' ? 'Give the account that runs Helix permission to read the folder.' : 'Plug the drive in or mount it, then run the checks again. Do not rescan until it is back: a scan of an empty mount point would mark every file missing.' },
        ],
        uncertainty: state === 'suspect_unmounted' ? ['Helix cannot tell an unmounted drive from a folder someone emptied; it assumes the safer reading.'] : [],
      }))
    }
    return ordered(out)
  },
})

export const STORAGE_RULES: Rule[] = [lowSpace, walLarge, cacheLarge, exhaustion, libraryLowSpace, volumeUnavailable]
