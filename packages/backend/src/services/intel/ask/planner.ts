import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../../db/client'
import { fold, matchThemeTerms } from '../classifier'
import { inList, intelKindsSql, scopeSql, type Scope } from '../scope'
import { THEMES_V1 } from '../taxonomy'

/**
 * Ask Helix query planner. Deterministic: the same words give the same plan, with no model and no network.
 * It reads ONLY the member's question and vocabularies drawn from inside their own scope (genres, credited names,
 * titles), so it cannot recognise, echo or be steered towards anything in a library they cannot see.
 * The plan is a closed structure of known fields; free text becomes search terms, never a query or a command.
 */

export interface Plan {
  themes: string[]
  themeMode: 'all' | 'any'
  excludeThemes: string[]
  genres: string[]
  excludeGenres: string[]
  yearFrom?: number
  yearTo?: number
  maxMinutes?: number
  minMinutes?: number
  creators: string[]
  /** A title to find similar works to (a title name, re-resolved against the CURRENT scope on every turn). */
  similarTo?: string
  unwatched: boolean
  personal: boolean
  kinds?: Array<'movie' | 'show'>
  /** Leftover words, used for search. */
  text: string
  /** Things asked for that the library's metadata cannot answer. Said out loud, never guessed. */
  unsupported: Array<'mood' | 'country' | 'language' | 'cinematic_tradition' | 'narrative_structure' | 'awards' | 'exclusion' | 'genre_gaps'>
  /**
   * Phrases that were clearly a request to leave something out ("nothing set in a war") but that the planner could not map to a genre or
   * theme in this member's library. They are NOT applied; they are disclosed, and they stop inferred (semantic) additions.
   */
  unapplied?: string[]
}

export const emptyPlan = (): Plan => ({ themes: [], themeMode: 'all', excludeThemes: [], genres: [], excludeGenres: [], creators: [], unwatched: false, personal: false, text: '', unsupported: [], unapplied: [] })
export const MAX_QUERY = 300

/**
 * Words that start an exclusion, in English, Spanish, French, German, Italian and Portuguese (input is already folded: no accents).
 * Contractions are listed with and without the apostrophe.
 */
const NEGATION = [
  'without', 'no', 'not', 'except', 'excluding', 'exclude', 'avoid', 'minus', 'nothing', 'none of', 'never', 'free of', 'isnt', "isn't", 'arent', "aren't", 'dont', "don't", 'doesnt', "doesn't", 'wont', "won't", 'wasnt', "wasn't", 'shouldnt', "shouldn't", 'but not', 'other than',
  'sin', 'nada de', 'nada', 'ningun', 'ninguna', 'excepto', 'menos', 'evita',
  'sans', 'pas de', 'pas', 'aucun', 'aucune', 'rien de', 'sauf', 'evite',
  'ohne', 'kein', 'keine', 'keinen', 'nicht', 'nichts', 'ausser', 'ausgenommen',
  'senza', 'niente', 'nessun', 'nessuna', 'tranne', 'escluso', 'sem', 'nenhum', 'nenhuma', 'exceto',
]
/** Words that end an exclusion phrase: what follows them is a new request, never part of the exclusion. */
const NEG_STOP = new Set(['but', 'just', 'only', 'instead', 'however', 'though', 'that', 'which', 'who', 'where', 'because', 'pero', 'sino', 'solo', 'mais', 'aber', 'sondern', 'nur', 'ma', 'mas', 'porem', 'contudo', 'also', 'plus'])
/** Words that may sit between the cue and the thing excluded ("nothing set in a war", "sin nada de guerra"). They carry no meaning of their own. */
const NEG_LEAD = new Set(['set', 'in', 'a', 'an', 'the', 'any', 'anything', 'something', 'of', 'about', 'with', 'involving', 'featuring', 'to', 'do', 'want', 'wanna', 'need', 'see', 'watch', 'be', 'being', 'too', 'very', 'really', 'at', 'all', 'ni', 'un', 'una', 'el', 'la', 'los', 'las', 'con', 'de', 'du', 'des', 'le', 'les', 'une', 'un', 'der', 'die', 'das', 'ein', 'eine', 'mit', 'il', 'lo', 'gli', 'uma', 'o', 'os', 'as'])
/** Words that join two excluded things ("war or romance", "guerra ni romance"). */
const NEG_JOIN = new Set(['or', 'nor', 'and', 'y', 'o', 'ni', 'ou', 'et', 'oder', 'und', 'e', 'ed'])
const SIMILAR_CUES = ['similar to', 'something like', 'like', 'such as', 'in the style of', 'as good as', 'parecida a', 'parecido a', 'algo como', 'como', 'similaire a', 'comme', 'quelque chose comme', 'ahnlich wie', 'wie']
const UNWATCHED = ['unwatched', 'not seen', 'havent seen', "haven't seen", 'have not seen', 'not watched', 'new to me', 'never seen', 'sin ver', 'no he visto', 'pas vu', 'jamais vu', 'nicht gesehen', 'ungesehen', 'noch nicht gesehen']
const PERSONAL = ['for me', 'my taste', 'i like', 'i love', 'i enjoy', 'tailored', 'para mi', 'a mi gusto', 'pour moi', 'selon mes gouts', 'fur mich', 'nach meinem geschmack']
const MOOD = ['cozy', 'cosy', 'dark', 'gritty', 'uplifting', 'feel good', 'feel-good', 'heartwarming', 'depressing', 'melancholic', 'cheerful', 'atmospheric', 'tense', 'relaxing', 'acogedor', 'oscuro', 'reconfortante', 'melancolico', 'chaleureux', 'sombre', 'melancolique', 'gemutlich', 'duster', 'beruhigend']
const COUNTRY = ['from japan', 'from france', 'from italy', 'from korea', 'from germany', 'from spain', 'from india', 'from mexico', 'from britain', 'from china', 'from sweden', 'from brazil', 'de japon', 'de francia', 'du japon', 'de france', 'aus japan', 'aus deutschland', 'french', 'italian', 'japanese', 'korean', 'german', 'spanish', 'british', 'american', 'indian', 'mexican', 'swedish', 'danish', 'chinese', 'brazilian', 'argentinian', 'francesa', 'italiana', 'japonesa', 'alemana', 'britanica', 'francais', 'francaise', 'italien', 'japonais', 'allemand', 'franzosisch', 'italienisch', 'japanisch', 'deutsch']
const TRADITION = ['noir', 'nouvelle vague', 'new wave', 'neorealism', 'neorealismo', 'expressionist', 'expressionism', 'dogme', 'giallo', 'spaghetti western']
const STRUCTURE = ['nonlinear', 'non-linear', 'plot twist', 'twist ending', 'unreliable narrator', 'single take', 'one take', 'anthology', 'found footage']
const AWARDS = ['oscar', 'oscars', 'academy award', 'palme d or', 'golden globe', 'bafta']
const LANGUAGE = ['subtitled', 'in french', 'in spanish', 'in german', 'in japanese', 'en frances', 'en espanol', 'en francais', 'in deutsch']

/** Genre words in four languages, mapped to the catalogue's usual names; only genres present in the member's scope are kept. */
const GENRE_WORDS: Record<string, string[]> = {
  comedy: ['comedy', 'comedies', 'comedia', 'comedias', 'comedie', 'comedies', 'komodie', 'komodien'],
  drama: ['drama', 'dramas', 'drame', 'drames', 'dramen'],
  horror: ['horror', 'terror', 'horreur', 'grusel'],
  thriller: ['thriller', 'thrillers', 'suspense', 'suspenso'],
  crime: ['crime', 'crimen', 'policier', 'krimi'],
  'science fiction': ['sci-fi', 'sci fi', 'scifi', 'science fiction', 'science-fiction', 'ciencia ficcion', 'science fiktion'],
  adventure: ['adventure', 'adventures', 'aventura', 'aventuras', 'aventure', 'abenteuer'],
  romance: ['romance', 'romantic', 'romantica', 'romantique', 'liebesfilm'],
  war: ['war', 'guerra', 'guerre', 'krieg', 'kriegsfilm'],
  documentary: ['documentary', 'documentaries', 'documental', 'documentaire', 'dokumentarfilm'],
  animation: ['animation', 'animated', 'animacion', 'animado', 'animee', 'zeichentrick'],
  fantasy: ['fantasy', 'fantasia', 'fantastique'],
  mystery: ['mystery', 'misterio', 'mystere', 'krimi'],
  western: ['western', 'westerns'],
  music: ['musical', 'musicals', 'music', 'musica', 'musique'],
  family: ['family', 'familiar', 'famille', 'familienfilm'],
  history: ['history', 'historical', 'historia', 'historique', 'historisch'],
}

export const normalizeQuery = (s: string) => fold(s).folded.replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/\s+/g, ' ').trim()
const norm = normalizeQuery
const words = (s: string) => s.split(' ').filter(Boolean)
const has = (q: string, phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(q)
const stripPhrase = (q: string, phrase: string) => q.replace(new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'gu'), ' ')

function scopeGenres(db: DrizzleDB, scope: Scope): Map<string, string> {
  const rows = db.all<{ genre: string }>(sql`SELECT DISTINCT g.genre AS genre FROM media_genres g JOIN media_items mi ON mi.id = g.media_item_id WHERE ${scopeSql(scope)} AND ${intelKindsSql} ORDER BY g.genre LIMIT 200`)
  return new Map(rows.map((r) => [norm(r.genre), r.genre]))
}

function ngrams(tokens: string[], min: number, max: number): string[] {
  const out: string[] = []
  for (let n = max; n >= min; n--) for (let i = 0; i + n <= tokens.length; i++) out.push(tokens.slice(i, i + n).join(' '))
  return out
}

const NUM = /(\d{1,3}(?:[.,]\d)?)/
/** Spelled-out quantities before a time unit, in the four supported languages (input is already folded: no accents). */
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twenty: 20, thirty: 30, forty: 40, ninety: 90,
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, diez: 10, veinte: 20, treinta: 30, cuarenta: 40, noventa: 90,
  une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, dix: 10, vingt: 20, trente: 30, quarante: 40,
  ein: 1, eine: 1, einer: 1, zwei: 2, drei: 3, vier: 4, funf: 5, sechs: 6, zehn: 10, zwanzig: 20, dreissig: 30, vierzig: 40, neunzig: 90,
}
const NUMBER_WORD_BEFORE_UNIT = new RegExp(`(?<![\\p{L}])(${Object.keys(NUMBER_WORDS).sort((x, y) => y.length - x.length).join('|')})(?=\\s+(?:h|hours?|hora|horas|heures?|stunden?|min|mins|minutes?|minutos?|minuten)(?![\\p{L}]))`, 'gu')

/** Parse a question into a Plan. `scope` bounds every vocabulary lookup. */
export function planQuery(db: DrizzleDB, scope: Scope, raw: string, now = new Date()): Plan {
  const plan = emptyPlan()
  let q = norm(String(raw).slice(0, MAX_QUERY))
  if (!q) return plan

  // flags
  for (const p of UNWATCHED) if (has(q, norm(p))) { plan.unwatched = true; q = stripPhrase(q, norm(p)) }
  for (const p of PERSONAL) if (has(q, norm(p))) { plan.personal = true; q = stripPhrase(q, norm(p)) }
  for (const [list, key] of [[MOOD, 'mood'], [COUNTRY, 'country'], [TRADITION, 'cinematic_tradition'], [STRUCTURE, 'narrative_structure'], [AWARDS, 'awards'], [LANGUAGE, 'language']] as const) {
    for (const p of list) if (has(q, norm(p))) { if (!plan.unsupported.includes(key)) plan.unsupported.push(key); q = stripPhrase(q, norm(p)) }
  }
  if (/(?<![\p{L}])(tv|series|serie|show|shows|serien|serien)(?![\p{L}])/u.test(q)) plan.kinds = ['show']
  if (/(?<![\p{L}])(film|films|movie|movies|pelicula|peliculas|filme)(?![\p{L}])/u.test(q) && !plan.kinds) plan.kinds = ['movie']

  // runtime ("under two hours", "menos de dos horas", "moins de deux heures", "unter zwei Stunden", "over an hour")
  q = q.replace(NUMBER_WORD_BEFORE_UNIT, (w) => String(NUMBER_WORDS[w]))
  const hours = new RegExp(`${NUM.source}\\s*(?:h|hours?|hora|horas|heures?|stunden?)(?![\\p{L}])`, 'u').exec(q)
  const mins = new RegExp(`${NUM.source}\\s*(?:min|mins|minutes?|minutos?|minuten)(?![\\p{L}])`, 'u').exec(q)
  const rt = hours ? Math.round(parseFloat(hours[1].replace(',', '.')) * 60) : mins ? parseInt(mins[1], 10) : null
  if (rt !== null && rt >= 10 && rt <= 600) {
    const around = q.slice(Math.max(0, (hours ?? mins)!.index - 24), (hours ?? mins)!.index)
    if (/(over|more than|longer than|at least|mas de|plus de|mehr als|mindestens)\s*$/.test(around)) plan.minMinutes = rt
    else plan.maxMinutes = rt
    q = q.replace((hours ?? mins)![0], ' ').replace(/\b(under|less than|shorter than|at most|up to|over|more than|longer than|at least|menos de|mas de|moins de|plus de|weniger als|mehr als|unter|mindestens)\s*$/, ' ')
  } else {
    if (/(?<![\p{L}])(short|corto|corta|court|courte|kurz)(?![\p{L}])/u.test(q)) { plan.maxMinutes = 100; q = q.replace(/(?<![\p{L}])(short|corto|corta|court|courte|kurz)(?![\p{L}])/u, ' ') }
    else if (/(?<![\p{L}])(long|largo|larga|longue|lang)(?![\p{L}])/u.test(q) && !/long ago/.test(q)) { plan.minMinutes = 140; q = q.replace(/(?<![\p{L}])(long|largo|larga|longue|lang)(?![\p{L}])/u, ' ') }
  }

  // years and decades
  const cue = '(before|until|older than|prior to|antes de|avant|vor|after|since|from|newer than|despues de|desde|depuis|apres|nach|seit|ab)'
  // The cue is NON-capturing here: its own group used to shift every index in decadeStart, so no decade ever parsed ("the 1990s" was ignored).
  const cueNC = cue.replace(/^\(/, '(?:')
  const dec = new RegExp(`(?:${cueNC}\\s+)?(?:the\\s+|los\\s+|les\\s+|die\\s+|years?\\s+|annees\\s+)?(?:(1[89]|20)(\\d)0s|'?(\\d)0s|(?:anos|annees)\\s+(\\d)0|(\\d)0er)(?![\\p{L}\\p{N}])`, 'u').exec(q)
  const yr = [...q.matchAll(/(?<![\p{N}])((?:18|19|20)\d{2})(?![\p{N}])/gu)]
  const thisYear = now.getUTCFullYear()
  const decadeStart = (d: RegExpExecArray): number | null => {
    if (d[1] && d[2]) return parseInt(d[1] + d[2] + '0', 10)
    const digit = d[3] ?? d[4] ?? d[5]
    if (digit === undefined) return null
    const dd = parseInt(digit, 10)
    return dd >= 3 ? 1900 + dd * 10 : 2000 + dd * 10
  }
  if (dec && decadeStart(dec) !== null) {
    const s = decadeStart(dec)!
    const c = dec[0].match(new RegExp(`^${cue}`, 'u'))?.[1]
    if (c && /^(before|until|older than|prior to|antes de|avant|vor)$/.test(c)) plan.yearTo = s - 1
    else if (c && /^(after|since|newer than|despues de|desde|depuis|apres|nach|seit|ab)$/.test(c)) plan.yearFrom = s
    else { plan.yearFrom = s; plan.yearTo = s + 9 }   // "from the 1990s" means IN that decade ("from 1990" for a year still means since)
    q = q.replace(dec[0], ' ')
  } else if (yr.length) {
    const nums = yr.map((m) => parseInt(m[1], 10)).filter((n) => n >= 1870 && n <= thisYear + 1)
    const before = new RegExp(`(before|until|older than|prior to|antes de|avant|vor)\\s+(?:\\d{4})`, 'u').test(q)
    const after = new RegExp(`(after|since|from|newer than|despues de|desde|depuis|apres|nach|seit|ab)\\s+(?:\\d{4})`, 'u').test(q)
    if (nums.length >= 2 && /(between|entre|zwischen)/.test(q)) { plan.yearFrom = Math.min(...nums); plan.yearTo = Math.max(...nums) }
    else if (nums.length === 1) {
      if (before) plan.yearTo = nums[0] - 1
      else if (after) plan.yearFrom = nums[0]
      else { plan.yearFrom = nums[0]; plan.yearTo = nums[0] }
    }
    for (const m of yr) q = q.replace(m[1], ' ')
    q = q.replace(new RegExp(`\\b${cue}\\s*$`, 'u'), ' ').replace(/\b(between|entre|zwischen)\b/, ' ')
  }

  // similarity: "like <title>" (resolved only against titles this member can see)
  const titleSet = (() => {
    const rows = db.all<{ title: string }>(sql`SELECT DISTINCT mi.title AS title FROM media_items mi WHERE ${scopeSql(scope)} AND mi.kind IN ('movie','show') LIMIT 5000`)
    return new Map(rows.map((r) => [norm(r.title), r.title]))
  })()
  for (const c of SIMILAR_CUES.map(norm)) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${c.replace(/ /g, '\\s+')}\\s+(.+)$`, 'u').exec(q)
    if (!m) continue
    const rest = words(m[1])
    for (const g of ngrams(rest, 1, 6)) {
      if (titleSet.has(g) && g.length >= 3) { plan.similarTo = titleSet.get(g)!; q = q.replace(new RegExp(`${c.replace(/ /g, '\\s+')}\\s+${g.replace(/ /g, '\\s+')}`, 'u'), ' '); break }
    }
    if (plan.similarTo) break
  }

  // negations: every cue starts an exclusion; the words after it (past filler, up to a stop word) are what is excluded
  const consumed: string[] = []
  const scopeG = scopeGenres(db, scope)
  const cueAlt = NEGATION.map(norm).sort((x, y) => y.length - x.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')
  const cueRe = new RegExp(`(?<![\\p{L}\\p{N}'-])(?:${cueAlt})(?![\\p{L}\\p{N}'-])`, 'gu')
  for (let guard = 0; guard < 6; guard++) {
    cueRe.lastIndex = 0
    let handled = false
    for (let m = cueRe.exec(q); m; m = cueRe.exec(q)) {
      const after = q.slice(m.index + m[0].length)
      const toks = after.split(' ').filter(Boolean)
      let i = 0
      while (i < toks.length && i < 6 && NEG_LEAD.has(toks[i])) i++
      const win: string[] = []
      let j = i
      while (j < toks.length && win.length < 5) {
        if (NEG_STOP.has(toks[j])) break
        if (NEG_JOIN.has(toks[j]) && win.length) { if (j + 1 >= toks.length || NEG_STOP.has(toks[j + 1])) break; win.push(toks[j]); j++; continue }
        if (win.filter((w) => !NEG_JOIN.has(w)).length >= 3) break
        win.push(toks[j]); j++
      }
      const content = win.filter((w) => !NEG_JOIN.has(w) && !NEG_LEAD.has(w))
      if (!content.length) continue
      const wtxt = win.join(' ')
      let used = false
      for (const t of matchThemeTerms(wtxt)) if (!plan.excludeThemes.includes(t.themeId)) { plan.excludeThemes.push(t.themeId); used = true }
      for (const [canon, words2] of Object.entries(GENRE_WORDS)) for (const w of words2.map(norm)) if (has(wtxt, w)) { const real = scopeG.get(canon); if (real && !plan.excludeGenres.includes(real)) plan.excludeGenres.push(real); if (real) used = true }
      for (const [k, real] of scopeG) if (has(wtxt, k)) { if (!plan.excludeGenres.includes(real)) plan.excludeGenres.push(real); used = true }
      const span = m[0] + ' ' + toks.slice(0, j).join(' ')
      if (used) { consumed.push(span); q = q.replace(span, ' ').replace(/\s+/g, ' '); handled = true; break }
      // A genuine request to leave something out that the library's metadata cannot express: say so, never drop it silently.
      if (!plan.unapplied!.includes(span.trim()) && plan.unapplied!.length < 4 ) plan.unapplied!.push(span.trim().slice(0, 80))
    }
    if (!handled) break
  }
  if (plan.unapplied!.length && !plan.unsupported.includes('exclusion')) plan.unsupported.push('exclusion')

  // positive themes
  const spans = matchThemeTerms(q)
  for (const s of spans) if (!plan.themes.includes(s.themeId) && !plan.excludeThemes.includes(s.themeId)) plan.themes.push(s.themeId)
  if (plan.themes.length > 5) plan.themes = plan.themes.slice(0, 5)
  if (/(?<![\p{L}])(or|o|ou|oder)(?![\p{L}])/u.test(q) && plan.themes.length > 1) plan.themeMode = 'any'
  { // remove matched theme words from the remaining text
    let out = ''; let last = 0
    for (const s of spans) { if (s.start < last) continue; out += q.slice(last, s.start) + ' '; last = s.end }
    q = out + q.slice(last)
  }

  // genres (only those that exist in this member's scope)
  const genres = scopeGenres(db, scope)
  for (const [canon, ws] of Object.entries(GENRE_WORDS)) for (const w of ws.map(norm)) {
    if (has(q, w)) { const real = genres.get(canon); if (real && !plan.genres.includes(real) && !plan.excludeGenres.includes(real)) plan.genres.push(real); q = stripPhrase(q, w) }
  }
  for (const [k, real] of genres) if (has(q, k)) { if (!plan.genres.includes(real) && !plan.excludeGenres.includes(real)) plan.genres.push(real); q = stripPhrase(q, k) }
  plan.genres = plan.genres.slice(0, 5)

  // creators: only names credited on titles this member can see
  const tokens = words(q)
  const grams = [...new Set(ngrams(tokens, 2, 3))].slice(0, 40)
  if (grams.length) {
    const rows = db.all<{ name: string }>(sql`
      SELECT DISTINCT p.name AS name FROM media_people p JOIN media_items mi ON mi.id = p.media_item_id
      WHERE ${scopeSql(scope)} AND ${intelKindsSql} AND lower(p.name) IN (${inList(grams)}) ORDER BY p.name LIMIT 8`)
    // lower() in SQLite does not fold diacritics, so compare on the plain-ASCII side as well
    const names = rows.map((r) => r.name)
    const folded = db.all<{ name: string }>(sql`SELECT DISTINCT p.name AS name FROM media_people p JOIN media_items mi ON mi.id = p.media_item_id WHERE ${scopeSql(scope)} AND ${intelKindsSql} AND p.role IN ('director','creator','writer','cast') ORDER BY p.name LIMIT 4000`)
      .map((r) => r.name).filter((n) => grams.includes(norm(n)))
    for (const n of [...new Set([...names, ...folded])].slice(0, 4)) { plan.creators.push(n); q = stripPhrase(q, norm(n)) }
  }

  // leftover words are search terms; cue words and fillers are dropped
  const FILLER = new Set(['show', 'give', 'find', 'me', 'something', 'anything', 'some', 'please', 'want', 'watch', 'looking', 'recommend', 'suggest', 'good', 'great', 'best', 'about', 'with', 'where', 'that', 'has', 'have', 'muestrame', 'dame', 'busco', 'quiero', 'algo', 'sobre', 'montre', 'moi', 'cherche', 'je', 'veux', 'quelque', 'chose', 'zeig', 'mir', 'suche', 'etwas', 'uber', 'ich', 'will', 'film', 'films', 'movie', 'movies', 'pelicula', 'peliculas', 'filme', 'serie', 'series', 'tv', 'show', 'shows'])
  plan.text = words(q.replace(/(?<![\p{L}\p{N}])(or|and|y|o|et|ou|und|oder|the|a|an|of|in|on|de|la|le|les|el|los|las|un|une|der|die|das|ein|eine|from|by|to|for|para|pour|fur|que|qui|dass)(?![\p{L}\p{N}])/gu, ' ')).filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w)).slice(0, 8).join(' ')
  void consumed
  return plan
}

export const themeLabel = (id: string) => THEMES_V1.find((t) => t.id === id)?.label ?? id
export const planIsEmpty = (p: Plan) => !p.themes.length && !p.excludeThemes.length && !p.genres.length && !p.excludeGenres.length && !p.creators.length && !p.similarTo && !p.text && p.yearFrom === undefined && p.yearTo === undefined && p.maxMinutes === undefined && p.minMinutes === undefined && !p.unwatched
