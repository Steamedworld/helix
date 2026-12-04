/** Metrics are frozen before any candidate comparison (see bench/README.md). Gains are 2^grade - 1. */
export function dcg(grades: number[]): number {
  return grades.reduce((s, g, i) => s + (Math.pow(2, g) - 1) / Math.log2(i + 2), 0)
}

export function ndcgAt(ranked: string[], judgments: Record<string, number>, k = 10): number | null {
  const ideal = Object.values(judgments).sort((a, b) => b - a).slice(0, k)
  if (ideal.length === 0) return null
  const got = ranked.slice(0, k).map((id) => judgments[id] ?? 0)
  return dcg(got) / dcg(ideal)
}

export function recallAt(ranked: string[], judgments: Record<string, number>, k = 50): number | null {
  const rel = Object.keys(judgments)
  if (rel.length === 0) return null
  const top = new Set(ranked.slice(0, k))
  return rel.filter((id) => top.has(id)).length / rel.length
}

export function reciprocalRank(ranked: string[], judgments: Record<string, number>): number | null {
  const rel = Object.keys(judgments)
  if (rel.length === 0) return null
  const i = ranked.findIndex((id) => (judgments[id] ?? 0) >= 3)
  return i < 0 ? 0 : 1 / (i + 1)
}

export function successAt1(ranked: string[], judgments: Record<string, number>): number | null {
  if (Object.keys(judgments).length === 0) return null
  return (judgments[ranked[0]] ?? 0) >= 3 ? 1 : 0
}

export function mean(xs: number[]): number { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN }

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

/** Paired bootstrap of mean(a - b) over queries; seeded, so a re-run gives the same interval. */
export function pairedBootstrap(a: number[], b: number[], iters = 2000, seed = 4242): { diff: number; lo: number; hi: number } {
  const n = Math.min(a.length, b.length)
  const d = Array.from({ length: n }, (_, i) => a[i] - b[i])
  let s = seed >>> 0
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 }
  const means: number[] = []
  for (let it = 0; it < iters; it++) {
    let sum = 0
    for (let i = 0; i < n; i++) sum += d[Math.floor(rnd() * n)]
    means.push(sum / n)
  }
  means.sort((x, y) => x - y)
  return { diff: mean(d), lo: means[Math.floor(0.025 * iters)], hi: means[Math.floor(0.975 * iters)] }
}

/** Kendall rank correlation of two orderings over their common items (1 = identical order). */
export function kendallTau(a: string[], b: string[]): number {
  const common = a.filter((x) => b.includes(x))
  if (common.length < 2) return 1
  const pos = new Map(b.map((x, i) => [x, i]))
  let concordant = 0
  let discordant = 0
  for (let i = 0; i < common.length; i++) for (let j = i + 1; j < common.length; j++) {
    if ((pos.get(common[i]) as number) < (pos.get(common[j]) as number)) concordant++
    else discordant++
  }
  return (concordant - discordant) / (concordant + discordant)
}
