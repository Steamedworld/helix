import { draft, fmtBytes, fmtDuration, num, ordered, rows, rule, str } from './ruleKit'
import type { FindingDraft, Rule, RuleInput } from './types'

/**
 * IX-D rules: backup and recovery protection. A destination that cannot be checked says so; it is never reported as fine.
 * Ages come from the backup records, so they hold even while a drive is unplugged. Rules propose only previewable actions.
 */
const DAY = 86_400_000
const dests = (input: RuleInput) => rows(input.probes.backups?.facts.destinations)
const facts = (input: RuleInput) => input.probes.backups.facts as Record<string, unknown>
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const newestOverall = (input: RuleInput) => {
  let best: ReturnType<typeof dests>[number] | null = null
  for (const d of dests(input)) if (d.newestAt && (!best || str(d.newestAt) > str(best.newestAt))) best = d
  return best
}
const HOME = { subjectKind: 'home', subjectLabel: 'Backups' }

const noDestination = rule({
  id: 'protection.no_destination', version: 1, title: 'No backup destination', area: 'protection', probes: ['backups'],
  evaluate(input) {
    if (num(facts(input).registered) > 0) return []
    return [draft(this, input, 'backups', {
      ...HOME, subjectId: 'destination', severity: 'attention', title: 'No folder or drive is approved for backups',
      explanation: 'Helix has nowhere it is allowed to write a backup, so this Home has no backup made by Helix. Helix only ever writes backups to a folder or attached drive you approve; it never looks for one and never uploads anywhere.',
      facts: { registered: 0 },
      remedies: [{ label: 'Approve a destination', guidance: 'Choose an empty folder on a different drive (or an attached external drive) and approve it from Protection. The preview shows exactly what will be written.', actionId: 'backup.register_destination' }],
    })]
  },
})

const destinationUnavailable = rule({
  id: 'protection.destination_unavailable', version: 1, title: 'A backup destination cannot be used', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const label: Record<string, string> = { missing: 'folder not found', not_directory: 'not a folder', symlink: 'now a link', permission_denied: 'not permitted', io_error: 'storage not responding', identity_mismatch: 'a different device is mounted', marker_missing: 'identity file missing', marker_foreign: 'identity file is not this Home\'s', not_writable: 'not writable', unsafe_location: 'location not allowed' }
    return ordered(dests(input).filter((d) => d.state !== 'ok').map((d) => draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: str(d.kind) === 'external_drive' && str(d.state) === 'missing' ? 'attention' : 'action',
      title: `${str(d.label)}: ${label[str(d.state)] ?? 'unavailable'}`,
      explanation: `${str(d.reason)} Helix will not write a backup here until the folder is the one that was approved. Nothing was changed.`,
      facts: { destination: str(d.id), state: str(d.state), kind: str(d.kind), backupsRecorded: num(d.backups) },
      remedies: [{ label: 'Reconnect or fix the destination', guidance: str(d.state) === 'identity_mismatch' ? 'If the drive was replaced on purpose, stop using this destination and approve the new one. If it is the same drive, attach it so it mounts at the same place.' : 'Attach or mount the drive, or fix the folder\'s permissions, then run the checks again.' }],
      uncertainty: ['Helix cannot see what is in a backup destination it cannot reach, so the state of the backups stored there is unknown until it is back.'],
    })))
  },
})

const noBackup = rule({
  id: 'protection.no_backup', version: 1, title: 'No backup has been made', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const f = facts(input)
    if (num(f.registered) === 0 || num(f.recordsTotal) > 0) return []
    return [draft(this, input, 'backups', {
      ...HOME, subjectId: 'first_backup', severity: 'attention', title: 'A destination is approved but no backup exists yet',
      explanation: 'Nothing has been backed up. A backup protects accounts, watch progress, trusted Home links and settings; media files are never part of it.',
      facts: { registered: num(f.registered) },
      remedies: [{ label: 'Create the first backup', guidance: 'Create an encrypted backup from Protection. You choose the passphrase; Helix does not keep it.', actionId: 'backup.create' }],
    })]
  },
})

const backupStale = rule({
  id: 'protection.backup_stale', version: 1, title: 'The newest backup is old', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const n = newestOverall(input)
    if (!n) return []
    const age = input.now.getTime() - Date.parse(str(n.newestAt))
    const t = input.settings.thresholds
    if (!Number.isFinite(age) || age < t.backupWarnDays * DAY) return []
    return [draft(this, input, 'backups', {
      ...HOME, subjectId: 'backup_age', severity: age >= t.backupActionDays * DAY ? 'action' : 'attention', title: `The newest backup is ${fmtDuration(age)} old`,
      explanation: `Anything changed since ${str(n.newestAt).slice(0, 10)} is not in a backup. Helix does not create backups on its own schedule.`,
      facts: { newestAt: str(n.newestAt), ageDays: Math.floor(age / DAY), warnDays: t.backupWarnDays, actionDays: t.backupActionDays },
      remedies: [{ label: 'Create a new backup', guidance: 'Create an encrypted backup from Protection.', actionId: 'backup.create', ...(str(n.id) ? { target: { destinationId: str(n.id) } } : {}) }],
    })]
  },
})

const backupCorrupt = rule({
  id: 'protection.backup_corrupt', version: 1, title: 'A backup failed its check', area: 'protection', probes: ['backups'],
  evaluate(input) {
    return ordered(dests(input).filter((d) => d.newestVerifyStatus === 'failed').map((d) => draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'action', title: `${str(d.label)}: the newest backup does not match its checksums`,
      explanation: 'At least one file of the newest backup differs from what was written (damaged, truncated or replaced). It cannot be relied on. Helix does not delete or repair backups.',
      facts: { destination: str(d.id), backup: str(d.newestName), verifiedAt: (d.newestVerifiedAt as string | null) ?? null },
      remedies: [{ label: 'Create a new backup, and check the drive', guidance: 'Make a fresh backup, preferably to a different destination, and look for errors on the drive that holds the damaged one.', actionId: 'backup.create', target: { destinationId: str(d.id) } }],
    })))
  },
})

const backupUnverified = rule({
  id: 'protection.backup_unverified', version: 1, title: 'The newest backup has not been checked recently', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const out: FindingDraft[] = []
    const warn = input.settings.thresholds.backupWarnDays * DAY
    for (const d of dests(input)) {
      if (!d.newestName || d.newestVerifyStatus === 'failed') continue
      const last = d.newestVerifiedAt ? Date.parse(str(d.newestVerifiedAt)) : null
      const never = d.newestVerifyStatus === null || last === null
      if (!never && input.now.getTime() - (last as number) < warn) continue
      out.push(draft(this, input, 'backups', {
        subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'info',
        title: `${str(d.label)}: the newest backup has ${never ? 'never been checked' : 'not been checked for a while'}`,
        explanation: 'A check reads every file back and compares it with its checksum. It needs no passphrase.',
        facts: { destination: str(d.id), backup: str(d.newestName), verifiedAt: (d.newestVerifiedAt as string | null) ?? null },
        remedies: [{ label: 'Check the backup', guidance: 'Run a check from Protection.', actionId: 'backup.verify', target: { backupId: str(d.newestId) } }],
      }))
    }
    return ordered(out)
  },
})

const newestId = (input: RuleInput): string => str(newestOverall(input)?.newestId)
const notRehearsed = rule({
  id: 'protection.restore_not_rehearsed', version: 1, title: 'Restoring has not been rehearsed', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const f = facts(input)
    if (num(f.recordsTotal) === 0) return []
    const last = f.lastRehearsalOkAt ? Date.parse(str(f.lastRehearsalOkAt)) : null
    const days = input.settings.thresholds.rehearsalWarnDays
    if (last !== null && input.now.getTime() - last < days * DAY) return []
    return [draft(this, input, 'backups', {
      ...HOME, subjectId: 'rehearsal', severity: 'attention', title: last === null ? 'No backup has ever been test-restored' : `No restore rehearsal in ${days}+ days`,
      explanation: 'A backup is only proven when it can be decrypted and opened. A rehearsal does that in a disposable folder and then deletes it, without touching this Home.',
      facts: { lastRehearsalOkAt: (f.lastRehearsalOkAt as string | null) ?? null, thresholdDays: days },
      remedies: [{ label: 'Rehearse a restore', guidance: 'Run a rehearsal from Protection with the backup\'s passphrase.', actionId: 'backup.rehearse_restore', ...(newestId(input) ? { target: { backupId: newestId(input) } } : {}) }],
    })]
  },
})

const rehearsalFailed = rule({
  id: 'protection.rehearsal_failed', version: 1, title: 'A restore rehearsal failed', area: 'protection', probes: ['backups'],
  evaluate(input) {
    return ordered(dests(input).filter((d) => d.newestRehearsalStatus === 'failed').map((d) => draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'action', title: `${str(d.label)}: the last restore rehearsal of the newest backup failed`,
      explanation: 'The backup was decrypted but what came out did not pass its checks. A wrong passphrase is reported differently and does not count here.',
      facts: { destination: str(d.id), backup: str(d.newestName), rehearsedAt: (d.newestRehearsedAt as string | null) ?? null },
      remedies: [{ label: 'Create a new backup', guidance: 'Make a fresh backup and rehearse it.', actionId: 'backup.create', target: { destinationId: str(d.id) } }],
    })))
  },
})

const incompatible = rule({
  id: 'protection.backup_incompatible', version: 1, title: 'A backup is newer than this Helix', area: 'protection', probes: ['backups'],
  evaluate(input) {
    return ordered(dests(input).filter((d) => d.newestCompat === 'newer').map((d) => draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'attention', title: `${str(d.label)}: the newest backup was made by a newer Helix`,
      explanation: `It was made at database revision ${str(d.newestSchema)}; this Helix is at revision ${str(facts(input).currentSchema)}. This version cannot open it, so update Helix before relying on it.`,
      facts: { destination: str(d.id), backupSchema: str(d.newestSchema), currentSchema: str(facts(input).currentSchema) },
      remedies: [{ label: 'Update Helix', guidance: 'Run the same or a newer version of Helix when you restore.' }],
    })))
  },
})

const sameDevice = rule({
  id: 'protection.destination_same_device', version: 1, title: 'A destination shares the Home\'s drive', area: 'protection', probes: ['backups'],
  evaluate(input) {
    return ordered(dests(input).filter((d) => d.state === 'ok' && d.sameDeviceAsHome === true).map((d) => draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'info', title: `${str(d.label)} is on the same storage device as the Home`,
      explanation: 'If that device fails, the Home and these backups are lost together. A backup on a different drive protects against that.',
      facts: { destination: str(d.id) }, remedies: [{ label: 'Add a destination on another drive', guidance: 'Approve a folder on a different or external drive as well.', actionId: 'backup.register_destination' }],
    })))
  },
})

const incomplete = rule({
  id: 'protection.incomplete_attempt', version: 1, title: 'An interrupted backup left partial files', area: 'protection', probes: ['backups'],
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const d of dests(input)) if (num(d.stagingLeft) > 0) out.push(draft(this, input, 'backups', {
      subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'info', title: `${str(d.label)}: ${plural(num(d.stagingLeft), 'unfinished backup folder')}`,
      explanation: 'A backup that was interrupted left a staging folder. It is never counted as a backup and holds only encrypted data. Helix does not delete it for you.',
      facts: { destination: str(d.id), staging: num(d.stagingLeft) }, remedies: [{ label: 'Delete it yourself', guidance: 'Folders starting with ".staging-" inside helix-backups are safe to remove.' }],
    }))
    const scratch = num(facts(input).scratchLeft)
    if (scratch > 0) out.push(draft(this, input, 'backups', {
      ...HOME, subjectId: 'scratch', severity: 'info', title: `${plural(scratch, 'temporary backup folder')} left in the Home's data folder`,
      explanation: 'A backup or rehearsal was interrupted before it could clean up. These hold a temporary copy of the database and are removed the next time that operation is recovered.',
      facts: { scratch }, remedies: [],
    }))
    return ordered(out)
  },
})

const lowSpace = rule({
  id: 'protection.destination_low_space', version: 1, title: 'A destination is nearly full', area: 'protection', probes: ['backups'],
  unobserved: (input) => dests(input).filter((d) => d.state !== 'ok').map((d) => ({ subjectKind: 'destination', subjectId: str(d.id) })),
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const d of dests(input)) {
      if (d.state !== 'ok' || d.freeBytes === null || d.newestBytes === null) continue
      const need = num(d.newestBytes) * 2
      if (num(d.freeBytes) >= need) continue
      out.push(draft(this, input, 'backups', {
        subjectKind: 'destination', subjectId: str(d.id), subjectLabel: str(d.label), severity: 'attention', title: `${str(d.label)}: room for fewer than two more backups`,
        explanation: `${fmtBytes(num(d.freeBytes))} is free and the newest backup is ${fmtBytes(num(d.newestBytes))}. Helix never deletes old backups to make room.`,
        facts: { destination: str(d.id), freeBytes: num(d.freeBytes), newestBytes: num(d.newestBytes) },
        remedies: [{ label: 'Make room yourself', guidance: 'Remove backups you no longer need, or approve a larger destination.' }],
      }))
    }
    return ordered(out)
  },
})

export const BACKUP_RULES: Rule[] = [noDestination, destinationUnavailable, noBackup, backupStale, backupCorrupt, backupUnverified, notRehearsed, rehearsalFailed, incompatible, sameDevice, incomplete, lowSpace]
