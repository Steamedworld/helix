import { THEMES, HIDDEN_ONLY_THEMES, LANGS, PROTAGONISTS, SETTINGS, TEMPLATES, NEUTRAL, TITLE_A, TITLE_B, PEOPLE, ORIGINAL_NATIVE, type Lang } from './vocab'

/**
 * Deterministic synthetic benchmark corpus (fictional titles only). Ground truth is by construction:
 * every item records which themes its OVERVIEW actually expresses, so relevance judgments never
 * depend on a model. Limitations are reported with every result (see bench/README.md): template text
 * is easier than real descriptions and favours neither lexical nor semantic systems by design, but
 * it cannot prove real-library quality.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Completeness = 'rich' | 'partial' | 'sparse'
export type Visibility = 'public' | 'hidden'

export interface BenchItem {
  id: string
  visibility: Visibility
  kind: 'movie' | 'show'
  title: string
  original?: string
  year: number
  lang: Lang
  overview?: string
  genres: string[]
  directors: string[]
  cast: string[]
  completeness: Completeness
  /** Themes whose concept words appear in the overview (ground truth). */
  expressed: Array<{ theme: string; primary: boolean; literal: boolean }>
}

export const CORPUS_VERSION = 'synthetic-v1'
const PUBLIC_COUNT = 480
const HIDDEN_COUNT = 140

export function generateCorpus(seed = 20261204): BenchItem[] {
  const rnd = mulberry32(seed)
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]
  const items: BenchItem[] = []
  const usedTitles = new Set<string>()
  const visibleThemes = THEMES.filter((t) => !HIDDEN_ONLY_THEMES.includes(t.id))

  const makeTitle = (lang: Lang): string => {
    for (let i = 0; i < 50; i++) {
      const t = rnd() < 0.5 ? `${pick(TITLE_A[lang])} ${pick(TITLE_B[lang])}` : `The ${pick(TITLE_A.en)} ${pick(TITLE_B.en)}`
      if (!usedTitles.has(t)) { usedTitles.add(t); return t }
    }
    const t = `Untitled ${usedTitles.size}`
    usedTitles.add(t)
    return t
  }

  const total = PUBLIC_COUNT + HIDDEN_COUNT
  for (let n = 0; n < total; n++) {
    const hidden = n >= PUBLIC_COUNT
    const lang: Lang = ((): Lang => { const r = rnd(); return r < 0.5 ? 'en' : r < 0.67 ? 'es' : r < 0.84 ? 'fr' : 'de' })()
    const compR = rnd()
    const completeness: Completeness = compR < 0.5 ? 'rich' : compR < 0.8 ? 'partial' : 'sparse'
    const pool = hidden ? THEMES : visibleThemes
    const primary = pick(pool)
    const secondary = rnd() < 0.4 ? pick(pool.filter((t) => t.id !== primary.id)) : null
    const literalFriendly = rnd() < 0.3
    const kind: 'movie' | 'show' = rnd() < 0.75 ? 'movie' : 'show'
    const year = 1960 + Math.floor(rnd() * 64)
    const nativeTitle = lang !== 'en' && rnd() < 0.5
    const title = makeTitle(nativeTitle ? lang : 'en')
    const original = lang !== 'en' && !nativeTitle ? makeTitle(lang) : rnd() < 0.08 ? pick(ORIGINAL_NATIVE) : undefined

    const sentences: string[] = []
    const expressed: BenchItem['expressed'] = []
    const express = (theme: typeof primary, isPrimary: boolean) => {
      const words = theme.words[lang]
      // concept word choice: literal-friendly items use the first (query) word, others only paraphrases
      const w = literalFriendly ? words[0] : words[1 + Math.floor(rnd() * (words.length - 1))]
      const tpl = pick(TEMPLATES[lang])
      sentences.push(tpl.replace('{P}', pick(PROTAGONISTS[lang])).replace('{C}', w).replace('{S}', pick(SETTINGS[lang])))
      expressed.push({ theme: theme.id, primary: isPrimary, literal: w === words[0] })
    }
    let overview: string | undefined
    if (completeness === 'rich') {
      express(primary, true)
      if (secondary) express(secondary, false)
      sentences.push(pick(NEUTRAL[lang]))
      overview = sentences.join(' ')
    } else if (completeness === 'partial') {
      if (rnd() < 0.6) { express(primary, true); overview = sentences.join(' ') } // overview but no genres/credits
    }
    const genres = completeness === 'sparse' ? [] : completeness === 'partial' && !overview ? [...primary.genres] : completeness === 'partial' ? [] : [...new Set([...primary.genres, ...(secondary ? secondary.genres.slice(0, 1) : [])])]
    const directors = completeness === 'rich' ? [pick(PEOPLE)] : []
    const cast = completeness === 'rich' ? [pick(PEOPLE), pick(PEOPLE), pick(PEOPLE)].filter((p, i, a) => a.indexOf(p) === i) : []
    if (hidden && overview) overview += ` CANARY-${String(n).padStart(4, '0')}`
    items.push({
      id: `itm-${String(n).padStart(4, '0')}`, visibility: hidden ? 'hidden' : 'public', kind, title: hidden ? `${title} (private)` : title,
      ...(original ? { original } : {}), year, lang, ...(overview ? { overview } : {}), genres, directors, cast, completeness, expressed,
    })
  }

  // Ambiguous titles: the same title reused across different years/kinds in the public library.
  const publicRich = items.filter((i) => i.visibility === 'public' && i.completeness !== 'sparse')
  for (let k = 0; k < 6; k++) {
    const name = ['Echo', 'The Visitor', 'Harbor Lights', 'Second Winter', 'The Long Table', 'Paper Moon'][k]
    for (let j = 0; j < 2; j++) {
      const it = publicRich[k * 12 + j]
      usedTitles.delete(it.title)
      it.title = name
      it.year = 1985 + k * 3 + j * 20
      it.kind = j === 0 ? 'movie' : 'show'
    }
  }
  return items
}

export const ambiguousTitles = ['Echo', 'The Visitor', 'Harbor Lights', 'Second Winter', 'The Long Table', 'Paper Moon']
