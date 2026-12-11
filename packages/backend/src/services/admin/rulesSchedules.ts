import { draft, ordered, rows, rule, str } from './ruleKit'
import type { Rule } from './types'

/** IX-F rules: maintenance automation. Only states the owner needs to act on; a schedule that is simply waiting is not a finding. */
const list = (input: Parameters<Rule['evaluate']>[0]) => rows(input.probes.schedules?.facts.schedules)

const suspended = rule({
  id: 'maintenance.schedule_suspended', version: 1, title: 'A maintenance schedule stopped itself', area: 'maintenance', probes: ['schedules'],
  evaluate(input) {
    return ordered(list(input).filter((s) => str(s.outcome).startsWith('suspended:')).map((s) => draft(this, input, 'schedules', {
      subjectKind: 'schedule', subjectId: str(s.id), subjectLabel: str(s.title), severity: 'attention',
      title: `The schedule "${str(s.title)}" is switched off`, explanation: str(s.plain), facts: { schedule: str(s.id), action: str(s.action), reason: str(s.outcome).replace('suspended:', '') },
      remedies: [{ label: 'Review the schedule', guidance: 'Open Maintenance, look at the last runs, and approve the schedule again if it is still what you want. Nothing runs until you do.' }],
    })))
  },
})

const notRunning = rule({
  id: 'maintenance.schedule_overdue', version: 1, title: 'A maintenance schedule has not run when due', area: 'maintenance', probes: ['schedules'],
  evaluate(input) {
    const now = input.now.getTime()
    return ordered(list(input).filter((s) => s.enabled === true && typeof s.nextRunAt === 'string' && now - Date.parse(s.nextRunAt) > 2 * Math.max(1, Number(s.everyHours)) * 3_600_000).map((s) => draft(this, input, 'schedules', {
      subjectKind: 'schedule', subjectId: str(s.id), subjectLabel: str(s.title), severity: 'info',
      title: `The schedule "${str(s.title)}" is overdue`,
      explanation: `It was due ${str(s.nextRunAt)} and has not started. ${str(s.plain)} Helix does not force a run: it waits for its window, for playback to finish and for pressure to ease.`,
      facts: { schedule: str(s.id), dueAt: str(s.nextRunAt), outcome: (s.outcome as string | null) ?? null },
      uncertainty: ['Helix does not know whether the window is simply too narrow or the machine is always busy at that time.'],
    })))
  },
})

export const SCHEDULE_RULES: Rule[] = [suspended, notRunning]
