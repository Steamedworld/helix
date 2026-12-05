/**
 * Phase 2 inference-relevance evaluation: theme classifier vs the synthetic corpus ground truth (the themes each
 * overview actually expresses). Reports precision/recall per language and metadata completeness, plus the
 * false-positive rate on items with no overview. Limitation (printed with the result): the synthetic generator and the
 * taxonomy lexicon were written in the same project, so recall here is an upper bound for real libraries.
 */
import { generateCorpus } from './corpus'
import { classifyDoc, verifyEvidence } from '../src/services/intel/classifier'
import { buildDoc } from '../src/services/intel/knowledgeDoc'

export interface ThemeEval {
  items: number
  overall: { precision: number; recall: number; f1: number }
  byLanguage: Record<string, { precision: number; recall: number; n: number }>
  byCompleteness: Record<string, { precision: number; recall: number; n: number }>
  evidenceValid: number
  noOverviewAssertions: number
  hiddenOnlyThemesInPublic: number
}

const stat = (tp: number, fp: number, fn: number) => ({ precision: tp + fp ? tp / (tp + fp) : 1, recall: tp + fn ? tp / (tp + fn) : 1 })
const r3 = (n: number) => Math.round(n * 1000) / 1000

export function evaluateThemes(threshold?: number): ThemeEval {
  const items = generateCorpus().filter((i) => i.visibility === 'public')
  const acc = (m: Record<string, { tp: number; fp: number; fn: number; n: number }>, k: string, tp: number, fp: number, fn: number) => {
    const e = (m[k] ??= { tp: 0, fp: 0, fn: 0, n: 0 }); e.tp += tp; e.fp += fp; e.fn += fn; e.n++
  }
  const lang: Record<string, { tp: number; fp: number; fn: number; n: number }> = {}
  const comp: Record<string, { tp: number; fp: number; fn: number; n: number }> = {}
  let TP = 0, FP = 0, FN = 0, evTotal = 0, evOk = 0, noOv = 0
  for (const it of items) {
    const d = buildDoc({ id: it.id, kind: it.kind, title: it.title, original_title: it.original ?? null, year: it.year, overview: it.overview ?? null, content_rating: null, episode_title: null, parent_title: null,
      genres: it.genres.join('\u001f') || null, directors: it.directors.join('\u001f') || null, cast: it.cast.join('\u001f') || null })
    const got = classifyDoc(d, undefined, threshold)
    const truth = new Set(it.expressed.map((e) => e.theme))
    const pred = new Set(got.map((a) => a.themeId))
    const tp = [...pred].filter((t) => truth.has(t)).length
    const fp = pred.size - tp
    const fn = [...truth].filter((t) => !pred.has(t)).length
    TP += tp; FP += fp; FN += fn
    acc(lang, it.lang, tp, fp, fn); acc(comp, it.completeness, tp, fp, fn)
    for (const a of got) for (const e of a.evidence) { evTotal++; if (verifyEvidence(d, e)) evOk++ }
    if (!it.overview) noOv += got.length
  }
  const fmt = (m: typeof lang) => Object.fromEntries(Object.entries(m).sort().map(([k, v]) => [k, { ...Object.fromEntries(Object.entries(stat(v.tp, v.fp, v.fn)).map(([a, b]) => [a, r3(b)])), n: v.n }])) as ThemeEval['byLanguage']
  const o = stat(TP, FP, FN)
  const hiddenOnly = items.filter((i) => classifyDoc(buildDoc({ id: i.id, kind: i.kind, title: i.title, original_title: null, year: i.year, overview: i.overview ?? null, content_rating: null, episode_title: null, parent_title: null, genres: null, directors: null, cast: null }))
    .some((a) => ['rivalry', 'redemption'].includes(a.themeId) && !i.expressed.some((e) => e.theme === a.themeId))).length
  return {
    items: items.length,
    overall: { precision: r3(o.precision), recall: r3(o.recall), f1: r3(o.precision + o.recall ? (2 * o.precision * o.recall) / (o.precision + o.recall) : 0) },
    byLanguage: fmt(lang), byCompleteness: fmt(comp),
    evidenceValid: evTotal ? r3(evOk / evTotal) : 1, noOverviewAssertions: noOv, hiddenOnlyThemesInPublic: hiddenOnly,
  }
}

if (require.main === module) {
  console.log('operating point 0.40 (shipped):'); console.log(JSON.stringify(evaluateThemes(), null, 2))
  console.log('operating point 0.45 (strict):'); console.log(JSON.stringify(evaluateThemes(0.45).overall))
  console.log('LIMITATION: synthetic template text; lexicon and corpus authored in the same project. Real-library relevance is NOT_RUN until an owner-run export review.')
}
