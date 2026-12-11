import { draft, fmtDuration, num, ordered, rows, rule, str } from './ruleKit'
import type { Rule, RuleInput } from './types'

const MIN = 60_000

/** Failed background jobs. The job reported its own failure; nothing is inferred. */
const jobsFailed = rule({
  id: 'jobs.failed', version: 1, title: 'A background job failed', area: 'jobs', probes: ['jobs'],
  evaluate(input) {
    const out = rows(input.probes.jobs.facts.jobs).filter((j) => j.lastStatus === 'failed').map((j) => draft(this, input, 'jobs', {
      subjectKind: 'job', subjectId: str(j.id), subjectLabel: str(j.label), severity: 'attention',
      title: `${str(j.label)} failed on its last run`,
      explanation: `${str(j.label)} reported a failure${j.lastRunAt ? ` at ${str(j.lastRunAt)}` : ''}. It tries again on its next cycle; this finding clears when a run succeeds.`,
      facts: { job: str(j.id), lastStatus: 'failed', lastRunAt: (j.lastRunAt as string | null) ?? null },
      remedies: [{ label: 'Check the Home log', guidance: 'Look for the job name in the Home log around the time shown. If the failure repeats, restart the Home and check disk space and file permissions.' }],
      uncertainty: ['The Home records that the job failed, not why.'],
    }))
    return ordered(out)
  },
})

/** A job that should have run by now but has not. Jobs that cannot be observed are never reported as healthy or overdue. */
const jobsOverdue = rule({
  id: 'jobs.overdue', version: 1, title: 'A background job is overdue', area: 'jobs', probes: ['jobs'],
  evaluate(input) {
    const uptimeMs = num(input.probes.jobs.facts.uptimeSec) * 1000
    const out = []
    for (const j of rows(input.probes.jobs.facts.jobs)) {
      if (!j.enabled || !j.observable || j.lastStatus === 'failed') continue
      let interval = num(j.intervalMs)
      if (j.id === 'admin_probes') interval = input.settings.probes.enabled ? input.settings.probes.intervalMinutes * MIN : 0
      if (interval <= 0) continue
      const limit = interval * input.settings.thresholds.jobOverdueFactor
      const last = j.lastRunAt ? Date.parse(str(j.lastRunAt)) : NaN
      let overdueByMs: number | null = null
      if (!Number.isNaN(last)) { const age = input.now.getTime() - last; if (age > limit) overdueByMs = age }
      else if (uptimeMs > limit) overdueByMs = uptimeMs // never ran since the Home started
      if (overdueByMs === null) continue
      out.push(draft(this, input, 'jobs', {
        subjectKind: 'job', subjectId: str(j.id), subjectLabel: str(j.label), severity: 'attention',
        title: `${str(j.label)} has not run when expected`,
        explanation: `${str(j.label)} normally runs about every ${fmtDuration(interval)} but ${j.lastRunAt ? `last ran ${fmtDuration(overdueByMs)} ago` : `has not run in the ${fmtDuration(overdueByMs)} since the Home started`}.`,
        facts: { job: str(j.id), expectedEveryMs: interval, lastRunAt: (j.lastRunAt as string | null) ?? null, overdueByMs: Math.round(overdueByMs / MIN) * MIN },
        remedies: [{ label: 'Restart the Home', guidance: 'Background jobs start with the Home. If the Home has been running a long time without this job, restarting it restarts the schedule.' }],
        uncertainty: ['A job can also be late because the machine was asleep or busy.'],
      }))
    }
    return ordered(out)
  },
})

const scanStuck = rule({
  id: 'libraries.scan_stalled', version: 1, title: 'A library scan is stuck', area: 'libraries', probes: ['scans'],
  evaluate(input) {
    const out = []
    for (const l of rows(input.probes.scans.facts.libraries)) {
      const since = Date.parse(str(l.statusSince))
      const sinceMs = Number.isNaN(since) ? 0 : input.now.getTime() - since
      if (l.scanStatus === 'scanning' && !l.running && sinceMs > 5 * MIN) {
        out.push(draft(this, input, 'scans', {
          subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'attention',
          title: `${str(l.name)} shows “scanning” but nothing is scanning`,
          explanation: 'The library is marked as scanning, yet no scan is running in this Home. The Home was most likely restarted during the scan. Files already read are kept; scan again to finish.',
          facts: { library: str(l.id), scanStatus: 'scanning', statusSince: str(l.statusSince), scanRunning: false },
          remedies: [{ label: 'Scan the library again', guidance: 'Starting a new scan clears the stuck state and picks up where the library left off.', actionId: 'library.scan', target: { libraryId: str(l.id) } }],
        }))
      } else if (l.running && l.stalledForMs !== null && num(l.stalledForMs) >= input.settings.thresholds.scanStalledMinutes * MIN) {
        out.push(draft(this, input, 'scans', {
          subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'attention',
          title: `The scan of ${str(l.name)} has stopped making progress`,
          explanation: `The scan has processed the same number of files (${num(l.processedFiles)}) for ${fmtDuration(num(l.stalledForMs))}. A very slow or unresponsive storage device is the usual cause.`,
          facts: { library: str(l.id), phase: (l.phase as string | null) ?? null, processedFiles: num(l.processedFiles), stalledForMs: num(l.stalledForMs) },
          remedies: [{ label: 'Cancel the scan', guidance: 'Cancel the scan in Libraries, check that the storage is responding, then scan again.' }],
          uncertainty: ['A single very large file can keep the count still for a while without anything being wrong.'],
        }))
      }
    }
    return ordered(out)
  },
})

const scanFailed = rule({
  id: 'libraries.scan_failed', version: 1, title: 'A library scan failed', area: 'libraries', probes: ['scans'],
  evaluate(input) {
    const out = []
    for (const l of rows(input.probes.scans.facts.libraries)) {
      if (l.running) continue
      if (l.scanStatus !== 'error' && l.lastOutcome !== 'failed') continue
      out.push(draft(this, input, 'scans', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'attention',
        title: `The last scan of ${str(l.name)} failed`,
        explanation: 'The scan ended with an error. Nothing was removed; files read before the error are kept.',
        facts: { library: str(l.id), scanStatus: str(l.scanStatus), lastOutcome: (l.lastOutcome as string | null) ?? null, lastFinishedAt: (l.lastFinishedAt as string | null) ?? null },
        remedies: [{ label: 'Check the library path, then scan again', guidance: 'Confirm that the folder exists and the Home may read it, then start a scan.', actionId: 'library.scan', target: { libraryId: str(l.id) } }],
        uncertainty: ['The Home records that the scan failed, not which file caused it.'],
      }))
    }
    return ordered(out)
  },
})

const enrichBacklog = rule({
  id: 'jobs.enrichment_backlog', version: 1, title: 'Metadata lookups are backed up', area: 'jobs', probes: ['enrichment'],
  evaluate(input) {
    const f = input.probes.enrichment.facts
    const pending = num(f.pending), t = input.settings.thresholds
    if (pending <= 0) return []
    const oldest = f.oldestPendingAgeHours === null ? null : num(f.oldestPendingAgeHours)
    if (f.enabled === false) {
      return [draft(this, input, 'enrichment', { subjectKind: 'queue', subjectId: 'enrichment', subjectLabel: 'Metadata lookups', severity: 'info', title: 'Metadata lookups are turned off', explanation: `${pending} item${pending === 1 ? ' is' : 's are'} waiting for a metadata lookup, but lookups are turned off for this Home.`, facts: { pending, enabled: false }, remedies: [{ label: 'Turn lookups on', guidance: 'Set METADATA_ENRICHMENT_ENABLED to true and restart the Home, if you want items matched to online metadata.' }] })]
    }
    if (pending < t.enrichmentBacklogWarn && !(oldest !== null && oldest >= t.enrichmentOldestPendingHours && num(f.running) === 0)) return []
    const notDraining = oldest !== null && oldest >= t.enrichmentOldestPendingHours && num(f.running) === 0
    return [draft(this, input, 'enrichment', {
      subjectKind: 'queue', subjectId: 'enrichment', subjectLabel: 'Metadata lookups', severity: notDraining || pending >= t.enrichmentBacklogAction ? 'action' : 'attention',
      title: notDraining ? 'Metadata lookups are not making progress' : 'Metadata lookups are backed up',
      explanation: `${pending} item${pending === 1 ? ' is' : 's are'} waiting for a metadata lookup${oldest !== null ? `; the oldest has waited ${oldest} hours` : ''}${notDraining ? ' and none is running' : ''}.`,
      facts: { pending, running: num(f.running), oldestPendingAgeHours: oldest },
      remedies: [{ label: 'Check the metadata provider', guidance: 'Lookups need the configured provider (for example TMDB) to be reachable and its key valid. Retry failed lookups once that is fixed.', actionId: 'enrichment.retry_failed', target: {} }],
      uncertainty: ['A large first import legitimately keeps the queue full for a while.'],
    })]
  },
})

const enrichFailed = rule({
  id: 'jobs.enrichment_failed', version: 1, title: 'Metadata lookups are failing', area: 'jobs', probes: ['enrichment'],
  evaluate(input) {
    const f = input.probes.enrichment.facts
    const failed = num(f.failed)
    if (failed <= 0) return []
    return [draft(this, input, 'enrichment', {
      subjectKind: 'queue', subjectId: 'enrichment_failed', subjectLabel: 'Failed metadata lookups', severity: failed >= 10 ? 'attention' : 'info',
      title: `${failed} metadata lookup${failed === 1 ? '' : 's'} failed`,
      explanation: `After repeated attempts, ${failed} lookup${failed === 1 ? '' : 's'} gave up. The items keep the information they already have.`,
      facts: { failed, recentErrors: (f.recentErrors as string[]) ?? [] },
      remedies: [{ label: 'Retry failed lookups', guidance: 'Retry once the provider is reachable. Items you edited by hand keep your edits.', actionId: 'enrichment.retry_failed', target: {} }],
    })]
  },
})

const enrichStuck = rule({
  id: 'jobs.enrichment_stuck', version: 1, title: 'A metadata lookup is stuck', area: 'jobs', probes: ['enrichment'],
  evaluate(input) {
    const n = num(input.probes.enrichment.facts.staleRunning)
    if (n <= 0) return []
    return [draft(this, input, 'enrichment', {
      subjectKind: 'queue', subjectId: 'enrichment_stuck', subjectLabel: 'Running metadata lookups', severity: 'attention',
      title: `${n} metadata lookup${n === 1 ? ' has' : 's have'} been running too long`,
      explanation: 'These lookups were started and then stopped reporting. Interrupted lookups are put back in the queue automatically when the Home starts.',
      facts: { staleRunning: n },
      remedies: [{ label: 'Restart the Home', guidance: 'A restart returns interrupted lookups to the queue.' }],
    })]
  },
})

type IntelPick = null | { severity: 'info' | 'attention' | 'action'; title: string; explanation: string; facts: Record<string, string | number | boolean | null>; guidance: string }
const intelHealth = (id: string, title: string, pick: (f: RuleInput['probes'][string]['facts'], input: RuleInput) => IntelPick): Rule => rule({
  id, version: 1, title, area: 'intelligence', probes: ['intelligence'],
  evaluate(input) {
    const f = input.probes.intelligence.facts
    if (f.enabled !== true) return []
    const p = pick(f, input)
    if (!p) return []
    return [draft(this, input, 'intelligence', { subjectKind: 'intelligence', subjectId: id, subjectLabel: 'Intelligence index', severity: p.severity, title: p.title, explanation: p.explanation, facts: p.facts, remedies: [{ label: 'Open Intelligence', guidance: p.guidance }] })]
  },
})

const intelProvider = intelHealth('intelligence.provider_unavailable', 'The intelligence provider is not working', (f): IntelPick => {
  if (f.configError) return { severity: 'attention', title: 'The intelligence provider is misconfigured', explanation: `Intelligence is turned on but its provider cannot start: ${str(f.configError)}`, facts: { configError: str(f.configError) }, guidance: 'Correct the provider settings in Intelligence. Search and the rest of Helix keep working without it.' }
  if (f.breakerOpen) return { severity: 'attention', title: 'The intelligence provider keeps failing', explanation: `After ${num(f.breakerFailures)} failures in a row, Helix stopped calling the provider for a while. Search falls back to plain text matching.`, facts: { breakerOpen: true, failures: num(f.breakerFailures) }, guidance: 'Check that the provider is running, then use the provider test in Intelligence.' }
  if (f.configured === false) return { severity: 'info', title: 'Intelligence is on but has no model configured', explanation: 'Intelligence is enabled and no embedding model is set up, so nothing is indexed.', facts: { configured: false }, guidance: 'Choose a model in Intelligence or turn intelligence off.' }
  return null
})
const intelStale = intelHealth('intelligence.index_stale', 'The intelligence index is behind', (f, input): IntelPick => {
  const items = num(f.items); const stale = num(f.stale)
  if (f.configured !== true || items <= 0 || stale / items < input.settings.thresholds.intelStaleFractionWarn || f.breakerOpen) return null
  return { severity: 'info', title: 'The intelligence index is still catching up', explanation: `${stale} of ${items} items have no current index entry${f.held && f.held !== 'ok' ? `; indexing is currently held back (${str(f.held)}) to protect playback and the machine` : ''}.`, facts: { items, stale, held: str(f.held, 'ok') }, guidance: 'Indexing continues by itself when the Home is quiet. Nothing needs doing unless this stays the same for days.' }
})

/** Meta rule: a probe that could not answer is reported as unknown. It never marks anything healthy or resolved. */
const probeUnavailable = rule({
  id: 'maintenance.probe_unavailable', version: 1, title: 'A health check could not run', area: 'maintenance', probes: [],
  evaluate(input) {
    const out = []
    for (const p of Object.values(input.probes)) {
      if (p.status !== 'failed') continue
      out.push(draft(this, input, p.probe, {
        subjectKind: 'probe', subjectId: p.probe, subjectLabel: p.probe, severity: 'attention',
        title: `The “${p.probe}” check could not run`,
        explanation: 'Helix could not complete this check, so what it covers is unknown, not healthy. Existing findings from it are kept until a check completes.',
        facts: { probe: p.probe, errorCode: p.errorCode ?? 'probe_error' },
        remedies: [{ label: 'Run the checks again', guidance: 'If it keeps failing, check the Home log and that the database and data folder are readable.', actionId: 'probe.rerun', target: { probe: p.probe } }],
      }))
    }
    return ordered(out)
  },
})

export const CORE_RULES: Rule[] = [jobsFailed, jobsOverdue, scanStuck, scanFailed, enrichBacklog, enrichFailed, enrichStuck, intelProvider, intelStale, probeUnavailable]
