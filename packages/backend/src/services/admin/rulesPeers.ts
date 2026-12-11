import { draft, fmtDuration, num, ordered, rows, rule, str } from './ruleKit'
import type { FindingDraft, Rule, RuleInput } from './types'

/**
 * IX-E rules: Trusted Home and playback diagnostics. Every rule is a pure function of recorded facts. A finding states what
 * a record says and what it cannot say; none claims a root cause the evidence does not contain, none proposes a change that
 * Helix would make by itself, and none carries a credential, token, address or path.
 */
const HOUR = 3_600_000, DAY = 86_400_000
const peers = (input: RuleInput) => rows(input.probes.peers?.facts.peers)
const pf = (input: RuleInput) => input.probes.peers.facts as Record<string, unknown>
const pbf = (input: RuleInput) => input.probes.playback.facts as Record<string, unknown>
const sub = (input: RuleInput, key: string) => ((pbf(input)[key] ?? {}) as Record<string, unknown>)
const ms = (v: unknown): number | null => { if (typeof v !== 'string') return null; const t = Date.parse(v); return Number.isFinite(t) ? t : null }
const live = (p: Record<string, unknown>) => p.revokedAt == null
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const ago = (input: RuleInput, at: string | null) => { const t = ms(at); return t === null ? 'at an unknown time' : `${fmtDuration(Math.max(0, input.now.getTime() - t))} ago` }
const WHO = (p: Record<string, unknown>) => ({ subjectKind: 'peer', subjectId: str(p.id), subjectLabel: str(p.label) })

/** A failure counts only when it is newer than the last successful sync; an old error is history, not state. */
function failingSince(p: Record<string, unknown>): string | null {
  const e = ms(p.lastErrorAt)
  if (e === null || !p.errorCode) return null
  const ok = ms(p.lastSyncAt)
  return ok !== null && ok >= e ? null : str(p.lastErrorAt)
}

const UNREACHABLE = new Set(['remote_unreachable', 'network_error', 'timeout'])
const NOT_OBSERVABLE = (input: RuleInput) => (input.probes.peers?.status === 'ok' ? [] : peers(input).map((p) => ({ subjectKind: 'peer', subjectId: str(p.id) })))

const peerUnreachable = rule({
  id: 'homes.peer_unreachable', version: 1, title: 'A trusted Home could not be reached', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    return ordered(peers(input).filter((p) => live(p) && failingSince(p) && UNREACHABLE.has(str(p.errorCode))).map((p) => {
      const since = failingSince(p)!
      const lastOk = ms(p.lastSyncAt)
      const days = lastOk === null ? null : Math.floor((input.now.getTime() - lastOk) / DAY)
      return draft(this, input, 'peers', {
        ...WHO(p), severity: days !== null && days >= 3 || lastOk === null ? 'action' : 'attention',
        title: `${str(p.label)} could not be reached`,
        explanation: `The last sync attempt, ${ago(input, since)}, ended with "${str(p.errorCode).replace(/_/g, ' ')}". ${lastOk === null ? 'This Home has never synced successfully.' : `The last successful sync was ${ago(input, str(p.lastSyncAt) ? new Date(lastOk).toISOString() : null)}.`} Helix cannot tell from this whether the other Home is switched off, the network is down, or its address changed. Nothing was changed.`,
        facts: { peer: str(p.id), errorCode: str(p.errorCode), lastAttemptAt: (p.lastAttemptAt as string | null) ?? null, lastSyncAt: (p.lastSyncAt as string | null) ?? null, peerStatus: str(p.status) },
        remedies: [{ label: 'Check the other Home', guidance: 'Confirm the other Home is running and reachable from this one. Helix retries on its own schedule; a manual sync from Trusted Homes will report the current result.' }],
        uncertainty: ['The error is what the failed attempt reported. Helix has not measured the network path or the other Home\'s state.'],
      })
    }))
  },
})

const peerAuth = rule({
  id: 'homes.peer_credentials', version: 1, title: 'A trusted Home refused this Home\'s credentials', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const p of peers(input).filter(live)) {
      const failing = failingSince(p)
      if (failing && str(p.errorCode) === 'auth_failed') {
        out.push(draft(this, input, 'peers', {
          ...WHO(p), severity: 'action', title: `${str(p.label)} did not accept this Home`,
          explanation: `The last sync attempt, ${ago(input, failing)}, was refused as unauthorized. A refusal can mean the credential expired, was rotated or revoked on the other side, or that sharing was switched off there; the record does not say which. Nothing was changed and no credential was shown.`,
          facts: { peer: str(p.id), errorCode: 'auth_failed', rotationState: (p.rotationState as string | null) ?? null, credentialRotatedAt: (p.credentialRotatedAt as string | null) ?? null, credentialConfirmedAt: (p.credentialConfirmedAt as string | null) ?? null },
          remedies: [{ label: 'Re-establish the relationship', guidance: 'Ask the other Home\'s owner whether the relationship is still active. If it was revoked or the credential lapsed, a new invitation from the other Home is needed.' }],
          uncertainty: ['Helix sees only that the peer said no.'],
        }))
        continue
      }
      const exp = typeof p.pendingCredentialExpiresAt === 'string' ? ms(p.pendingCredentialExpiresAt) : null
      const rotStarted = ms(p.rotationStartedAt)
      const stuck = p.rotationState === 'in_progress' && rotStarted !== null && input.now.getTime() - rotStarted > HOUR
      const expiredPending = exp !== null && exp < input.now.getTime() && p.rotationState != null
      if (p.rotationState === 'failed' || stuck || expiredPending || num(p.rotationFailures7d) > 0) {
        out.push(draft(this, input, 'peers', {
          ...WHO(p), severity: 'attention', title: `${str(p.label)}: credential rotation did not complete`,
          explanation: `${p.rotationState === 'failed' ? 'The last rotation is recorded as failed.' : stuck ? `A rotation started ${ago(input, str(p.rotationStartedAt))} and has not been confirmed.` : expiredPending ? 'A proposed credential expired before it was confirmed.' : `${plural(num(p.rotationFailures7d), 'rotation failure')} recorded in the last 7 days.`} The current credential keeps working until a rotation is confirmed, so this is not by itself an outage.`,
          facts: { peer: str(p.id), rotationState: (p.rotationState as string | null) ?? null, rotationStartedAt: (p.rotationStartedAt as string | null) ?? null, failures7d: num(p.rotationFailures7d) },
          remedies: [{ label: 'Retry the rotation', guidance: 'Rotate the credential again from Trusted Homes when the other Home is reachable.' }],
          uncertainty: ['Helix does not know why the rotation did not finish.'],
        }))
      }
    }
    return ordered(out)
  },
})

const peerSyncFailing = rule({
  id: 'homes.sync_failing', version: 1, title: 'Syncing with a trusted Home is failing', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    return ordered(peers(input).filter((p) => live(p) && failingSince(p) && !UNREACHABLE.has(str(p.errorCode)) && str(p.errorCode) !== 'auth_failed').map((p) => draft(this, input, 'peers', {
      ...WHO(p), severity: 'attention', title: `${str(p.label)}: the last sync failed`,
      explanation: `The last attempt, ${ago(input, failingSince(p))}, ended with "${str(p.errorCode).replace(/_/g, ' ')}"${p.errorMessage ? `: ${str(p.errorMessage)}` : ''}. The recorded error is all Helix knows about the cause.`,
      facts: { peer: str(p.id), errorCode: str(p.errorCode), lastErrorAt: (p.lastErrorAt as string | null) ?? null },
      remedies: [{ label: 'Check Trusted Homes', guidance: 'Open the Home in Trusted Homes and run a sync to see whether the error persists.' }],
      uncertainty: ['A single failure may be transient; the finding clears after the next successful sync.'],
    })))
  },
})

const syncStale = rule({
  id: 'homes.sync_stale', version: 1, title: 'A trusted Home has not synced recently', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    const hours = input.settings.thresholds.peerStaleHours
    return ordered(peers(input).filter((p) => {
      if (!live(p) || failingSince(p)) return false // a recorded failure is reported by the rules above
      const t = ms(p.lastSyncAt)
      return t === null ? (ms(p.createdAt) ?? 0) < input.now.getTime() - hours * HOUR : input.now.getTime() - t > hours * HOUR
    }).map((p) => draft(this, input, 'peers', {
      ...WHO(p), severity: 'info', title: `${str(p.label)} has not synced in over ${hours} hours`,
      explanation: ms(p.lastSyncAt) === null ? 'No successful sync is recorded for this Home, and no error was recorded either, so Helix has no evidence of what is wrong.' : `The last successful sync was ${ago(input, str(p.lastSyncAt))}, and no failure is recorded since. Helix does not know whether syncing is paused or simply has not been due.`,
      facts: { peer: str(p.id), lastSyncAt: (p.lastSyncAt as string | null) ?? null, thresholdHours: hours },
      remedies: [{ label: 'Run a sync', guidance: 'Run a sync from Trusted Homes; the result will say what happened.' }],
      uncertainty: ['No cause is recorded.'],
    })))
  },
})

const outbox = rule({
  id: 'homes.progress_backlog', version: 1, title: 'Watch progress is waiting to be delivered', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    const warn = input.settings.thresholds.outboxBacklogWarn
    return ordered(peers(input).filter((p) => live(p) && (num(p.outboxPending) + num(p.outboxFailed) >= warn || num(p.outboxAbandoned) > 0)).map((p) => {
      const waiting = num(p.outboxPending) + num(p.outboxFailed)
      return draft(this, input, 'peers', {
        ...WHO(p), severity: 'attention', title: `${str(p.label)}: ${waiting >= warn ? `${plural(waiting, 'progress update')} waiting` : `${plural(num(p.outboxAbandoned), 'progress update')} given up`}`,
        explanation: `${plural(waiting, 'update')} still waiting to be sent${p.outboxOldestAt ? `, the oldest queued ${ago(input, str(p.outboxOldestAt))}` : ''}${num(p.outboxAbandoned) > 0 ? `; ${plural(num(p.outboxAbandoned), 'update')} stopped retrying after the allowed attempts` : ''}${p.outboxLastError ? `. The last recorded delivery error was "${str(p.outboxLastError).replace(/_/g, ' ')}"` : ''}. Watched state on this Home is unaffected.`,
        facts: { peer: str(p.id), pending: num(p.outboxPending), failed: num(p.outboxFailed), abandoned: num(p.outboxAbandoned), thresholdWarn: warn },
        remedies: [{ label: 'Check the connection', guidance: 'Updates are delivered when the other Home is reachable and accepts them.' }],
      })
    }))
  },
})

const revocations = rule({
  id: 'homes.revocation_undelivered', version: 1, title: 'A revocation has not reached the other Home', area: 'homes', probes: ['peers'],
  evaluate(input) {
    const r = (pf(input).revocations ?? {}) as Record<string, unknown>
    if (num(r.pending) === 0) return []
    return [draft(this, input, 'peers', {
      subjectKind: 'home', subjectId: 'revocations', subjectLabel: 'Trusted Homes', severity: 'action',
      title: `${plural(num(r.pending), 'revocation')} not yet confirmed by the other Home`,
      explanation: `This Home has ended ${num(r.pending) === 1 ? 'a relationship' : 'relationships'} but the other side has not confirmed being told${r.oldestAt ? ` (the oldest ${ago(input, str(r.oldestAt))})` : ''}${r.lastErrorCode ? `; the last delivery error was "${str(r.lastErrorCode).replace(/_/g, ' ')}"` : ''}. Access from this Home is already closed; the other Home may still list the relationship until it is told.`,
      facts: { pending: num(r.pending), oldestAt: (r.oldestAt as string | null) ?? null, maxAttempts: num(r.maxAttempts) },
      remedies: [{ label: 'Tell the other Home\'s owner', guidance: 'Helix keeps retrying. If the other Home is gone, the entry can be left to expire.' }],
    })]
  },
})

const grantsChanged = rule({
  id: 'homes.grants_changed', version: 1, title: 'Sharing changed since the last sync', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    return ordered(peers(input).filter((p) => { const g = ms(p.grantsChangedAt), s = ms(p.lastSyncAt); return live(p) && g !== null && s !== null && g > s }).map((p) => draft(this, input, 'peers', {
      ...WHO(p), severity: 'info', title: `${str(p.label)}: sharing changed after the last sync`,
      explanation: `Which libraries this Home shares with ${str(p.label)} changed ${ago(input, str(p.grantsChangedAt))}, after the last successful sync. The other Home will see the change at its next sync; until then it may show the previous list.`,
      facts: { peer: str(p.id), grantsChangedAt: (p.grantsChangedAt as string | null) ?? null, lastSyncAt: (p.lastSyncAt as string | null) ?? null, sharedLibraries: num(p.grantedLibraries) },
    })))
  },
})

const reconcile = rule({
  id: 'homes.tombstone_reconciliation', version: 1, title: 'A sync had to rebuild its view of a trusted Home', area: 'homes', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    return ordered(peers(input).filter((p) => live(p) && str(p.fallbackReason) === 'tombstone_retention_exceeded').map((p) => draft(this, input, 'peers', {
      ...WHO(p), severity: 'info', title: `${str(p.label)}: last sync was a full reconciliation`,
      explanation: 'The Home had been away longer than deletion records are kept, so the last sync compared complete catalogues instead of applying a list of changes. That is expected after a long absence and needs nothing from you.',
      facts: { peer: str(p.id), fallbackReason: 'tombstone_retention_exceeded', syncMode: (p.syncMode as string | null) ?? null, tombstones: num(p.tombstones) },
    })))
  },
})

const clock = rule({
  id: 'homes.clock_inconsistent', version: 1, title: 'Some records are dated in the future', area: 'homes', probes: ['peers'],
  evaluate(input) {
    const c = (pf(input).clock ?? {}) as Record<string, unknown>
    if (num(c.futureRecords) === 0) return []
    return [draft(this, input, 'peers', {
      subjectKind: 'home', subjectId: 'clock', subjectLabel: 'This Home\'s clock', severity: 'attention', title: 'This Home recorded times in the future',
      explanation: `${plural(num(c.futureRecords), 'record')} carry a time more than ten minutes ahead of this Home's clock. That happens when the clock was wrong when they were written and has since been corrected. Wrong times can make sync and credential expiry behave unexpectedly.`,
      facts: { futureRecords: num(c.futureRecords), audit: num(c.futureAudit), sessions: num(c.futureSessions), syncs: num(c.futureSyncs) },
      remedies: [{ label: 'Check the system clock', guidance: 'Make sure this computer\'s time is set automatically.' }],
      uncertainty: ['Helix does not measure the other Home\'s clock, so a difference between the two cannot be ruled in or out.'],
    })]
  },
})

const peerPlayback = rule({
  id: 'playback.peer_issue', version: 1, title: 'Playback from a trusted Home reported a problem', area: 'playback', probes: ['peers'], unobserved: NOT_OBSERVABLE,
  evaluate(input) {
    return ordered(peers(input).filter((p) => { const t = ms(p.playbackIssueAt); return live(p) && t !== null && input.now.getTime() - t < 7 * DAY }).map((p) => draft(this, input, 'peers', {
      ...WHO(p), severity: 'info', title: `${str(p.label)}: playback problem recorded`,
      explanation: `The last playback issue was ${ago(input, str(p.playbackIssueAt))}${p.playbackIssueMode ? ` (${str(p.playbackIssueMode)})` : ''}${p.playbackIssueCode ? `, code "${str(p.playbackIssueCode).replace(/_/g, ' ')}"` : ''}${p.playbackIssueMessage ? `: ${str(p.playbackIssueMessage)}` : ''}. Helix records the reported code only.`,
      facts: { peer: str(p.id), at: (p.playbackIssueAt as string | null) ?? null, mode: (p.playbackIssueMode as string | null) ?? null, code: (p.playbackIssueCode as string | null) ?? null },
    })))
  },
})

// ---- playback ---------------------------------------------------------------------------------------------------------

const sessionErrors = rule({
  id: 'playback.session_errors', version: 1, title: 'Playback sessions ended in error', area: 'playback', probes: ['playback'],
  evaluate(input) {
    const s = sub(input, 'sessions24h')
    const errors = num(s.errors), total = num(s.total)
    if (errors === 0) return []
    const missing = num(s.errorsFileMissing), remote = num(s.errorsRemote)
    return [draft(this, input, 'playback', {
      subjectKind: 'home', subjectId: 'session_errors', subjectLabel: 'Playback', severity: errors >= 5 && errors * 4 >= total ? 'action' : 'attention',
      title: `${plural(errors, 'playback session')} ended in error in the last 24 hours`,
      explanation: `${errors} of ${total} sessions. ${missing > 0 ? `${plural(missing, 'of them')} played a file that is currently flagged missing, which is a documented cause. ` : ''}${remote > 0 ? `${remote} came from a trusted Home. ` : ''}${errors - missing > 0 ? `For ${missing > 0 ? 'the rest' : 'these'} Helix did not record why the session failed, so no cause is claimed.` : ''}`.trim(),
      facts: { errors, total, fileMissing: missing, remote, unexplained: Math.max(0, errors - missing) },
      remedies: [{ label: 'Look at the affected titles', guidance: 'The Playback section lists recent sessions by title and device.' }],
      uncertainty: ['Playback sessions record that they failed, not the reason.'],
    })]
  },
})

const transcodeLimit = rule({
  id: 'playback.conversion_limit', version: 1, title: 'Playback conversion hit its limit', area: 'playback', probes: ['playback'],
  evaluate(input) {
    const c = sub(input, 'conversion')
    const busy = num(c.rejectedBusy), per = num(c.rejectedPerUser)
    if (busy + per === 0) return []
    return [draft(this, input, 'playback', {
      subjectKind: 'home', subjectId: 'conversion_limit', subjectLabel: 'Playback conversion', severity: 'attention',
      title: `${plural(busy + per, 'playback start')} refused because conversion was full`,
      explanation: `Since Helix started ${fmtDuration(num(c.uptimeSec) * 1000)} ago, ${busy} start${busy === 1 ? ' was' : 's were'} refused because all ${num(c.max)} conversion slots were in use and ${per} because one person already had ${num(c.perUserMax)}. These limits protect the machine; the counts reset when Helix restarts.`,
      facts: { rejectedBusy: busy, rejectedPerUser: per, max: num(c.max), perUserMax: num(c.perUserMax), activeNow: num(c.active) },
      uncertainty: ['Helix does not record which titles were refused.'],
    })]
  },
})

const unprobed = rule({
  id: 'playback.files_unchecked', version: 1, title: 'Files have not been checked for playback', area: 'playback', probes: ['playback'],
  evaluate(input) {
    const c = sub(input, 'census')
    const n = num(c.notProbed), bad = num(c.probeFailed)
    if (n + bad === 0) return []
    return [draft(this, input, 'playback', {
      subjectKind: 'home', subjectId: 'unchecked_files', subjectLabel: 'Playback readiness', severity: 'info',
      title: `${plural(n + bad, 'file')} cannot be matched to a device yet`,
      explanation: `${n > 0 ? `${plural(n, 'file')} ${n === 1 ? 'has' : 'have'} never been analysed, so Helix cannot say how they will play. ` : ''}${bad > 0 ? `${plural(bad, 'file')} could not be analysed fully.` : ''} Playback still works; Helix decides when a title is opened.`.trim(),
      facts: { neverProbed: n, probeIncomplete: bad, files: num(c.files), censusAt: str(c.at) },
    })]
  },
})

const conversionNeeded = rule({
  id: 'playback.conversion_expected', version: 1, title: 'Some titles will need conversion on a browser', area: 'playback', probes: ['playback'],
  evaluate(input) {
    const c = sub(input, 'census')
    const total = num(c.direct) + num(c.convert)
    if (total === 0 || num(c.convert) === 0) return []
    const pct = Math.round((num(c.convert) / total) * 100)
    if (pct < 25) return []
    return [draft(this, input, 'playback', {
      subjectKind: 'home', subjectId: 'conversion_expected', subjectLabel: 'Device compatibility', severity: 'info',
      title: `${pct}% of versions would need conversion in a default browser`,
      explanation: `${num(c.convert)} of ${total} analysed versions use a codec or container outside the default browser profile (${str(c.profile)}), so a browser would have them converted while playing. This is an estimate for one profile; phones, TVs and apps differ and are not measured here. Conversion capacity is ${num(sub(input, 'conversion').max)} at a time.`,
      facts: { convert: num(c.convert), direct: num(c.direct), unknown: num(c.unknown), percent: pct, topVideo: str(c.topVideo) },
      uncertainty: ['Only the default browser profile is compared; real devices were not queried.'],
    })]
  },
})

const replay = rule({
  id: 'playback.session_replay', version: 1, title: 'A signed-in device was signed out for reuse of an old sign-in', area: 'playback', probes: ['playback'],
  evaluate(input) {
    const d = sub(input, 'deviceSessions')
    if (num(d.replayRevoked7d) === 0) return []
    return [draft(this, input, 'playback', {
      subjectKind: 'home', subjectId: 'session_replay', subjectLabel: 'Device sign-ins', severity: 'attention',
      title: `${plural(num(d.replayRevoked7d), 'device sign-in')} ended because an old refresh was reused`,
      explanation: 'When a device presents a sign-in token that was already replaced, Helix ends that sign-in as a precaution. It can be a device restored from a backup or two copies of an app; it can also mean the token was copied. Helix cannot tell which. The affected people sign in again.',
      facts: { revokedForReplay7d: num(d.replayRevoked7d), revokedAny7d: num(d.revoked7d) },
      uncertainty: ['The record does not say whether the reuse was innocent.'],
    })]
  },
})

export const PEER_RULES: Rule[] = [peerUnreachable, peerAuth, peerSyncFailing, syncStale, outbox, revocations, grantsChanged, reconcile, clock, peerPlayback, sessionErrors, transcodeLimit, unprobed, conversionNeeded, replay]
