import { describe, expect, it } from 'vitest'
import { createDemoSource } from './demo/demoSource'

describe('demo source', () => {
  const s = createDemoSource()
  it('is labelled as demonstration data', () => {
    expect(s.kind).toBe('demo')
    expect(s.label).toMatch(/Demonstration/)
  })
  it('loads sixteen fictional titles, provisional artwork framed as such', () => {
    expect(s.titles()).toHaveLength(16)
    expect(s.title('perihelion')!.art.framing).toBe('clean')
    expect(s.title('glasshouse')!.art.framing).toBe('provisional')
    expect(s.title('tapes')!.art.poster).toBeNull()
  })
  it('toggles the watchlist and notifies subscribers', () => {
    let n = 0
    const off = s.subscribe(() => n++)
    const before = s.watchlist().includes('kite')
    s.toggleWatchlist('kite')
    expect(s.watchlist().includes('kite')).toBe(!before)
    off(); s.toggleWatchlist('kite')
    expect(n).toBe(1)
  })
  it('derives Thread state from progress and never auto-resolves two places', () => {
    expect(s.progress('perihelion')!.state).toBe('saved')
    expect(s.progress('harbour')!.state).toBe('waiting')
    expect(s.progress('meridian')!.state).toBe('two-places')
    expect(s.progress('meridian')!.secondFraction).toBeGreaterThan(s.progress('meridian')!.fraction)
    expect(s.progress('taurus')!.state).toBe('watched')
  })
  it('filters the library by kind, genre and source', () => {
    expect(s.library({ kind: 'series' }).every((t) => t.kind === 'series')).toBe(true)
    expect(s.library({ source: 'okafor' }).every((t) => t.sources.includes('okafor'))).toBe(true)
  })
})
