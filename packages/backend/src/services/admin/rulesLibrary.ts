import { draft, num, ordered, rows, rule, str } from './ruleKit'
import type { FindingDraft, Rule, RuleInput } from './types'

/**
 * IX-C rules: library integrity and metadata quality. Deterministic functions of probe facts and thresholds.
 * Nothing here concludes that media is gone for good: a file is only called missing when its library's storage answered
 * normally, and no rule ever proposes moving, modifying or deleting media or removing a catalogue entry.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const libs = (input: RuleInput, probe: string) => rows(input.probes[probe]?.facts.libraries)

/** The counts a library's finding is based on: a completed sweep when there is one, else the partial sweep so far (a lower bound). */
function sweepOf(l: Record<string, unknown>): { counts: { checked: number; missing: number; unreadable: number; changed: number; flaggedButPresent: number }; complete: boolean; completedAt: string | null } {
  const last = l.lastSweep as Record<string, unknown> | undefined
  const cur = (l.sweep ?? {}) as Record<string, unknown>
  const src = last ?? cur
  return {
    counts: { checked: num(src.checked), missing: num(src.missing), unreadable: num(src.unreadable), changed: num(src.changed), flaggedButPresent: num(src.flaggedButPresent) },
    complete: !!last, completedAt: last ? str(last.completedAt) : null,
  }
}
const examples = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 5) : [])
const notLooked = (input: RuleInput, probe: string): Array<{ subjectKind: string; subjectId: string }> =>
  libs(input, probe).filter((l) => l.observable === false || (probe === 'integrity' && !l.lastSweep)).map((l) => ({ subjectKind: 'library', subjectId: str(l.id) }))
const SCAN = (id: string) => ({ label: 'Check the library again', guidance: 'A scan reads the folder and updates the catalogue to match it. Helix checks that the storage is available first and refuses to scan one that looks unmounted.', actionId: 'library.scan', target: { libraryId: id } })

const filesMissing = rule({
  id: 'libraries.files_missing', version: 1, title: 'Catalogued files are no longer on disk', area: 'libraries', probes: ['integrity'],
  unobserved: (input) => notLooked(input, 'integrity'),
  evaluate(input) {
    const out: FindingDraft[] = []
    const warn = input.settings.thresholds.missingFilesWarn
    for (const l of libs(input, 'integrity')) {
      const { counts, complete, completedAt } = sweepOf(l)
      if (counts.missing < warn) continue
      const share = counts.checked > 0 ? counts.missing / counts.checked : 0
      out.push(draft(this, input, 'integrity', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: share >= 0.05 ? 'action' : 'attention',
        title: `${str(l.name)}: ${plural(counts.missing, 'file')} not found on disk`,
        explanation: `While the library's storage was available, ${plural(counts.missing, 'catalogued file')} could not be found at the recorded path${complete ? '' : ' (so far; the first full check is still in progress)'}. Titles that depend on them cannot play. Helix has not changed or removed anything, and does not treat them as deleted.`,
        facts: { library: str(l.id), missing: counts.missing, checked: counts.checked, examples: examples(l.missingExamples), sweepComplete: complete, sweepCompletedAt: completedAt },
        remedies: [SCAN(str(l.id)), { label: 'Restore or relocate the files', guidance: 'If they were moved, put them back or scan again after moving them. Helix never moves media for you.' }],
        uncertainty: complete ? [] : ['This is a lower bound: the check is rotating through the library and has not covered every file yet.'],
      }))
    }
    return ordered(out)
  },
})

const filesUnreadable = rule({
  id: 'libraries.files_unreadable', version: 1, title: 'Catalogued files cannot be read', area: 'libraries', probes: ['integrity'],
  unobserved: (input) => notLooked(input, 'integrity'),
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'integrity')) {
      const { counts, complete, completedAt } = sweepOf(l)
      if (counts.unreadable < 1) continue
      out.push(draft(this, input, 'integrity', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'attention',
        title: `${str(l.name)}: ${plural(counts.unreadable, 'file')} could not be opened for checking`,
        explanation: `${plural(counts.unreadable, 'file')} exist${counts.unreadable === 1 ? 's' : ''} or may exist, but the Home was not allowed to look at ${counts.unreadable === 1 ? 'it' : 'them'} or the storage returned an error. This is different from a file being missing: nothing here says the media is gone.`,
        facts: { library: str(l.id), unreadable: counts.unreadable, checked: counts.checked, examples: examples(l.unreadableExamples), sweepComplete: complete, sweepCompletedAt: completedAt },
        remedies: [{ label: 'Check permissions and the drive', guidance: 'Give the account that runs Helix permission to read these files, or look for read errors on the drive.' }],
        uncertainty: complete ? [] : ['This is a lower bound until the first full check completes.'],
      }))
    }
    return ordered(out)
  },
})

const filesChanged = rule({
  id: 'libraries.files_changed', version: 1, title: 'Files changed since the last scan', area: 'libraries', probes: ['integrity'],
  unobserved: (input) => notLooked(input, 'integrity'),
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'integrity')) {
      const { counts, complete } = sweepOf(l)
      if (counts.changed < 1) continue
      out.push(draft(this, input, 'integrity', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'info',
        title: `${str(l.name)}: ${plural(counts.changed, 'file')} changed size since the last scan`,
        explanation: 'The size on disk differs from what the catalogue recorded, so the file was replaced or edited after the last scan. Playback information (duration, streams) may be out of date until the next scan.',
        facts: { library: str(l.id), changed: counts.changed, checked: counts.checked, sweepComplete: complete },
        remedies: [SCAN(str(l.id))],
      }))
    }
    return ordered(out)
  },
})

const filesFlagged = rule({
  id: 'libraries.files_flagged', version: 1, title: 'Files flagged missing by the last scan', area: 'libraries', probes: ['catalogue'],
  unobserved: () => [],
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'catalogue')) {
      const flagged = num(l.flaggedMissing), nFiles = num(l.files)
      if (flagged < 1) continue
      const mass = l.massFlagged === true
      out.push(draft(this, input, 'catalogue', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: mass ? 'action' : 'info',
        title: mass ? `${str(l.name)}: almost every file is flagged missing` : `${str(l.name)}: ${plural(flagged, 'file')} flagged missing`,
        explanation: mass
          ? `${flagged} of ${nFiles} catalogued files are flagged missing. That pattern usually means the drive was not mounted when the library was scanned, not that the media was deleted. Do not remove anything from the catalogue; reconnect the storage and scan again.`
          : `The last scan did not find ${plural(flagged, 'catalogued file')}. They stay in the catalogue, flagged, and play again if the files reappear.`,
        facts: { library: str(l.id), flagged, files: nFiles, massFlagged: mass, storageState: str(l.volumeState) },
        remedies: mass ? [{ label: 'Reconnect the storage, then scan again', guidance: 'Check that the drive is plugged in and mounted, then scan the library. Flags clear themselves when files are found again.', actionId: 'library.scan', target: { libraryId: str(l.id) } }] : [SCAN(str(l.id))],
        uncertainty: str(l.volumeState) !== 'ok' ? ['The library\'s storage is not answering normally right now, so these flags may not reflect the files.'] : [],
      }))
    }
    return ordered(out)
  },
})

const staleFlags = rule({
  id: 'libraries.stale_missing_flags', version: 1, title: 'Files flagged missing are back', area: 'libraries', probes: ['integrity'],
  unobserved: (input) => notLooked(input, 'integrity'),
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'integrity')) {
      const { counts } = sweepOf(l)
      if (counts.flaggedButPresent < 1) continue
      out.push(draft(this, input, 'integrity', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'info',
        title: `${str(l.name)}: ${plural(counts.flaggedButPresent, 'file')} flagged missing ${counts.flaggedButPresent === 1 ? 'is' : 'are'} on disk again`,
        explanation: 'The catalogue still shows these files as missing, but they are present now. A scan clears the flags.',
        facts: { library: str(l.id), flaggedButPresent: counts.flaggedButPresent },
        remedies: [SCAN(str(l.id))],
      }))
    }
    return ordered(out)
  },
})

const catalogueInconsistent = rule({
  id: 'libraries.catalogue_inconsistent', version: 1, title: 'Catalogue entries that do not add up', area: 'libraries', probes: ['catalogue'],
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'catalogue')) {
      const orphans = num(l.itemsWithoutFiles), dangling = num(l.danglingParents)
      if (orphans + dangling < 1) continue
      out.push(draft(this, input, 'catalogue', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'attention',
        title: `${str(l.name)}: ${orphans > 0 ? `${plural(orphans, 'title')} without a file` : ''}${orphans > 0 && dangling > 0 ? ', ' : ''}${dangling > 0 ? `${plural(dangling, 'entry', 'entries')} without a parent` : ''}`,
        explanation: 'These catalogue entries cannot be played or placed. Helix reports them and changes nothing: it does not delete catalogue entries.',
        facts: { library: str(l.id), itemsWithoutFiles: orphans, danglingParents: dangling, examples: examples(l.orphanExamples) },
        remedies: [SCAN(str(l.id))],
      }))
    }
    return ordered(out)
  },
})

const duplicates = rule({
  id: 'libraries.duplicates_suggested', version: 1, title: 'Possible duplicate titles', area: 'libraries', probes: ['catalogue'],
  evaluate(input) {
    const groups = rows(input.probes.catalogue.facts.duplicateGroups)
    if (groups.length === 0) return []
    const verified = groups.filter((g) => g.level === 'verified').length
    return [draft(this, input, 'catalogue', {
      subjectKind: 'home', subjectId: 'duplicates', subjectLabel: 'Duplicate titles', severity: 'info',
      title: `${plural(groups.length, 'title')} may exist more than once`,
      explanation: `${verified} of these look like the same cut (matching runtimes); the rest are probable matches that Helix could not confirm. These are suggestions only. Helix never merges, hides or deletes titles on its own, and copies with different editions are not listed.`,
      facts: { groups: groups.length, verified, probable: groups.length - verified, truncated: input.probes.catalogue.facts.duplicatesTruncated === true, top: groups.slice(0, 5).map((g) => ({ title: str(g.title), year: (g.year as number | null) ?? null, copies: num(g.copies), level: str(g.level), basis: str(g.basis), itemIds: str(g.itemIds) })) as never },
      remedies: [{ label: 'Review the suggestions', guidance: 'Decide yourself which copy to keep. Playback already treats equivalent copies as one title where it is safe to.' }],
      uncertainty: ['Titles are matched by external id or by name and year, then checked by runtime and edition; a match is still a suggestion.'],
    })]
  },
})

const metadataGaps = rule({
  id: 'libraries.metadata_gaps', version: 1, title: 'Titles missing basic details', area: 'libraries', probes: ['catalogue'],
  evaluate(input) {
    const out: FindingDraft[] = []
    const thr = input.settings.thresholds.metadataGapWarnPct
    for (const l of libs(input, 'catalogue')) {
      const titles = num(l.titles)
      if (titles < 1) continue
      const g = (l.gaps ?? {}) as Record<string, unknown>
      const parts: Array<[string, number]> = [['a poster', num(g.noPoster)], ['a year', num(g.noYear)], ['a description', num(g.noOverview)], ['a genre', num(g.noGenre)]]
      const pct = (n: number) => Math.round((n / titles) * 100)
      const worst = Math.max(...parts.map(([, n]) => pct(n)))
      if (worst < thr) continue
      out.push(draft(this, input, 'catalogue', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: worst >= 50 ? 'attention' : 'info',
        title: `${str(l.name)}: ${worst}% of titles lack ${parts.filter(([, n]) => pct(n) === worst)[0][0]}`,
        explanation: `Of ${plural(titles, 'title')}: ${parts.filter(([, n]) => n > 0).map(([w, n]) => `${n} without ${w}`).join(', ')}. Fields you edited by hand are never counted here and are never overwritten by a refresh.`,
        facts: { library: str(l.id), titles, noPoster: num(g.noPoster), noYear: num(g.noYear), noOverview: num(g.noOverview), noGenre: num(g.noGenre), lockedExcluded: num(l.lockedExcluded), worstPct: worst },
        remedies: [{ label: 'Refresh details', guidance: 'Run the metadata refresh for this library from the library page, or match titles by hand. Helix keeps your hand-edited fields.' }],
      }))
    }
    return ordered(out)
  },
})

const longUnmatched = rule({
  id: 'libraries.long_unmatched', version: 1, title: 'Titles that never matched', area: 'libraries', probes: ['catalogue'],
  evaluate(input) {
    const out: FindingDraft[] = []
    for (const l of libs(input, 'catalogue')) {
      const n = num(l.longUnmatched)
      if (n < 1) continue
      out.push(draft(this, input, 'catalogue', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'info',
        title: `${str(l.name)}: ${plural(n, 'title')} still unmatched after ${input.settings.thresholds.longUnmatchedDays} days`,
        explanation: 'These titles have not been matched to a metadata record (or are waiting for review). Odd file names or titles with no record usually cause this.',
        facts: { library: str(l.id), unmatched: n, byStatus: (l.longUnmatchedByStatus ?? {}) as never, thresholdDays: input.settings.thresholds.longUnmatchedDays },
        remedies: [{ label: 'Match them by hand', guidance: 'Open the title, choose the right record, or rename the file to "Title (Year)".' }],
      }))
    }
    return ordered(out)
  },
})

const holdForRemoval = rule({
  id: 'libraries.hold_for_removal', version: 1, title: 'Titles whose files have been gone for a long time', area: 'libraries', probes: ['catalogue'],
  unobserved: (input) => libs(input, 'catalogue').filter((l) => l.holdWithheld === true).map((l) => ({ subjectKind: 'library', subjectId: str(l.id) })),
  evaluate(input) {
    const out: FindingDraft[] = []
    const days = input.settings.thresholds.holdForRemovalDays
    for (const l of libs(input, 'catalogue')) {
      const n = num(l.holdCount)
      if (n < 1) continue
      out.push(draft(this, input, 'catalogue', {
        subjectKind: 'library', subjectId: str(l.id), subjectLabel: str(l.name), severity: 'info',
        title: `${str(l.name)}: ${plural(n, 'title')} ${n === 1 ? 'has' : 'have'} had no files for ${days}+ days`,
        explanation: `Every file of ${n === 1 ? 'this title' : 'these titles'} has been flagged missing for more than ${days} days while the library's storage was available. This is a report only: Helix does not remove catalogue entries, does not quarantine anything and does not move or delete media. If the files are gone for good, you can remove the titles yourself.`,
        facts: { library: str(l.id), titles: n, thresholdDays: days, examples: (Array.isArray(l.holdExamples) ? l.holdExamples : []).slice(0, 10) as never },
        remedies: [{ label: 'Decide for yourself', guidance: 'If a drive is only unplugged, reconnect it and scan. If the media is gone for good, remove the titles from the library yourself.' }],
        uncertainty: ['Helix cannot tell a deleted file from one moved outside the library folder.'],
      }))
    }
    return ordered(out)
  },
})

export const LIBRARY_RULES: Rule[] = [filesMissing, filesUnreadable, filesChanged, filesFlagged, staleFlags, catalogueInconsistent, duplicates, metadataGaps, longUnmatched, holdForRemoval]
