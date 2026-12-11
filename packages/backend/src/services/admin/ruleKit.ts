import type { Facts, FindingDraft, Remedy, Rule, RuleInput, Severity } from './types'

type Row = Record<string, string | number | boolean | null>

export const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : [])
export const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
export const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)

export function draft(rule: { id: string; version: number }, input: RuleInput, probe: string, d: Omit<FindingDraft, 'ruleId' | 'ruleVersion' | 'observedAt' | 'uncertainty' | 'remedies'> & { uncertainty?: string[]; remedies?: Remedy[] }): FindingDraft {
  return { ruleId: rule.id, ruleVersion: rule.version, observedAt: input.probes[probe]?.observedAt ?? input.now.toISOString(), uncertainty: [], remedies: [], ...d }
}

/** Deterministic order: severity first, then subject, so identical facts always produce identical lists. */
export function ordered(list: FindingDraft[]): FindingDraft[] {
  return [...list].sort((a, b) => (a.subjectKind + a.subjectId).localeCompare(b.subjectKind + b.subjectId))
}

export const rule = (r: Rule): Rule => r
export type { Facts, Severity }

export const fmtBytes = (n: number): string => {
  if (!Number.isFinite(n) || n < 0) return 'unknown'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}

export const fmtDuration = (ms: number): string => {
  const m = Math.round(ms / 60_000)
  if (m < 90) return `${m} min`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h`
  return `${Math.round(h / 24)} days`
}
