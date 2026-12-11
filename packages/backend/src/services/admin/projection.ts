/**
 * Storage exhaustion projection. A date is only produced when the evidence supports one; otherwise the answer says why
 * not. It never invents a date from too few samples, too short a span, stale samples, or a trend that is not steady.
 */
export interface Sample { t: number; v: number }
export type ProjectionStatus = 'projected' | 'insufficient_samples' | 'insufficient_span' | 'stale_samples' | 'unstable' | 'not_growing' | 'too_far'
export interface Projection {
  status: ProjectionStatus
  samples: number
  spanDays: number
  bytesPerDay: number | null
  r2: number | null
  daysToFull: number | null
  projectedAt: string | null
}
export interface ProjectionOptions { minSamples: number; minSpanDays: number; minR2: number; maxAgeDays?: number; horizonDays?: number }

const DAY = 86_400_000

/** Least squares of used bytes over time. `availBytes` is what is left to fill. */
export function projectExhaustion(samples: Sample[], availBytes: number, now: Date, o: ProjectionOptions): Projection {
  const pts = samples.filter((s) => Number.isFinite(s.t) && Number.isFinite(s.v)).sort((a, b) => a.t - b.t)
  const spanDays = pts.length > 1 ? (pts[pts.length - 1].t - pts[0].t) / DAY : 0
  const base: Projection = { status: 'insufficient_samples', samples: pts.length, spanDays: Math.round(spanDays * 100) / 100, bytesPerDay: null, r2: null, daysToFull: null, projectedAt: null }
  if (pts.length < o.minSamples) return base
  if (spanDays < o.minSpanDays) return { ...base, status: 'insufficient_span' }
  if (now.getTime() - pts[pts.length - 1].t > (o.maxAgeDays ?? 7) * DAY) return { ...base, status: 'stale_samples' }
  const n = pts.length, t0 = pts[0].t
  const xs = pts.map((p) => (p.t - t0) / DAY), ys = pts.map((p) => p.v)
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n
  let sxx = 0, sxy = 0, syy = 0
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); syy += (ys[i] - my) ** 2 }
  if (sxx === 0) return { ...base, status: 'insufficient_span' }
  const slope = sxy / sxx
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy)
  const withFit: Projection = { ...base, bytesPerDay: Math.round(slope), r2: Math.round(r2 * 1000) / 1000 }
  // A flat or shrinking series is not a growth trend; say so rather than extrapolate noise.
  if (slope <= 0 || (syy === 0)) return { ...withFit, status: 'not_growing' }
  if (r2 < o.minR2) return { ...withFit, status: 'unstable' }
  const days = Math.max(0, availBytes) / slope
  if (days > (o.horizonDays ?? 730)) return { ...withFit, status: 'too_far', daysToFull: Math.round(days) }
  return { ...withFit, status: 'projected', daysToFull: Math.round(days * 10) / 10, projectedAt: new Date(now.getTime() + days * DAY).toISOString() }
}
