/**
 * Wave XI-G assurance checks that keep documents and fixtures honest:
 *  - the XI-C..F threat model (docs/wave-xi/THREAT_MODEL_XI_CF.md) names only tests that exist
 *  - a rights audit of every Helix-authored synthetic package: exportable rights only, reserved-domain URLs only,
 *    no real identifier namespace, the development notice on every manifest, and no Aravien fixture or trust-root
 *    material anywhere in the repository's tracked test tree
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { EXPORTABLE_RIGHTS } from '../src/services/cultural/contract/constants'
import { NOTICE, devKey, experienceStream, identityStream, standardStream } from './helpers/culturalFixtures'

const repoRoot = resolve(__dirname, '../../..')
const unescape = (s: string) => s.replace(/\\'/g, "'").trim()

describe('XI-G assurance', () => {
  it('every test the threat model cites exists in the file it names', () => {
    const doc = readFileSync(join(repoRoot, 'docs/wave-xi/THREAT_MODEL_XI_CF.md'), 'utf8')
    const rows = doc.split('\n').filter((l) => /^\| T\d+ \|/.test(l)).map((l) => l.split('|').map((c) => c.trim()))
    expect(rows.length).toBeGreaterThanOrEqual(15)
    for (const r of rows) {
      const [, id, , , file, title] = r
      const path = join(repoRoot, file)
      expect(existsSync(path), `${id}: ${file}`).toBe(true)
      const src = readFileSync(path, 'utf8')
      const t = unescape(title)
      const found = file.endsWith('.kt') ? src.includes(`fun ${t}(`) : src.includes(`'${t.replace(/'/g, "\\'")}'`) || src.includes(`"${t}"`) || src.includes(`\`${t}\``)
      expect(found, `${id}: "${t}" not found in ${file}`).toBe(true)
    }
  })

  it('every synthetic fixture uses exportable rights classes, invented reserved-domain URLs and no real identifier namespace', () => {
    const k1 = devKey(), k2 = devKey()
    const gens = [...Object.values(standardStream(k1, k2)), ...Object.values(identityStream(k1)), ...Object.values(experienceStream(k1))]
    const rights = new Set<string>(), urls = new Set<string>(), offending: string[] = []
    const walk = (v: unknown, key = ''): void => {
      if (Array.isArray(v)) { v.forEach((x) => walk(x, key)); return }
      if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) { if (/tmdb|imdb|tvdb|wikidata|musicbrainz|isbn/i.test(k)) offending.push(k); walk(x, k) } return }
      if (typeof v !== 'string') return
      if (key === 'rights') rights.add(v)
      for (const m of v.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi)) urls.add(m[0])
      if (/\b(tt\d{7,}|tmdb:|tvdb:|imdb:)/i.test(v)) offending.push(v)
    }
    let manifests = 0
    for (const g of gens) {
      for (const [name, bytes] of g.files) {
        const text = Buffer.from(bytes).toString('utf8')
        if (name.endsWith('.jsonl')) { text.split('\n').filter(Boolean).forEach((l) => walk(JSON.parse(l))); continue }
        if (!name.endsWith('.json')) continue
        const json = JSON.parse(text)
        walk(json)
        if (name === 'manifest.json') { manifests++; expect(json.notices).toContain(NOTICE); expect(json.profile).toBe('development-fixture') }
      }
    }
    expect(manifests).toBe(gens.length)
    expect(rights.size).toBeGreaterThan(0)
    for (const r of rights) expect((EXPORTABLE_RIGHTS as readonly string[]).includes(r), r).toBe(true)
    for (const u of urls) {
      const h = new URL(u)
      expect(h.protocol, u).toBe('https:')
      expect(/\.invalid$|^example\.(com|org|net)$|\.example$/.test(h.hostname), u).toBe(true)
    }
    expect(offending).toEqual([])
  })

  it('no Aravien fixture, trust root or package corpus is present in the Helix test tree', () => {
    const roots = ['packages/backend/tests', 'packages/frontend/src', 'clients/android'].map((p) => join(repoRoot, p))
    const hits: string[] = []
    const visit = (d: string, depth: number): void => {
      if (depth > 12) return
      for (const n of readdirSync(d)) {
        if (n === 'node_modules' || n === 'build' || n === '.gradle' || n === 'dist') continue
        const p = join(d, n)
        const s = statSync(p)
        if (s.isDirectory()) { if (/^cultural-package-v1/.test(n) || n === 'aravien-studio') hits.push(p); visit(p, depth + 1) }
        else if (/^(trust-root|aravien).*\.json$/i.test(n) || /^expected\.json$/.test(n)) hits.push(p)
      }
    }
    for (const r of roots) if (existsSync(r)) visit(r, 0)
    expect(hits).toEqual([])
  })
})
