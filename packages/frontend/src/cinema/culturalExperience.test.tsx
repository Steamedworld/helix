import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const cm = vi.hoisted(() => ({ getCulturalHome: vi.fn(), getPathways: vi.fn(), getPathway: vi.fn(), getTitleContext: vi.fn(), getCulturalEntity: vi.fn(), getCulturalPreferences: vi.fn(), setCulturalPreferences: vi.fn() }))
vi.mock('../api/culturalMember', async (orig) => ({ ...(await orig<typeof import('../api/culturalMember')>()), ...cm }))
const cur = vi.hoisted(() => ({ getCurator: vi.fn(), setCuratorConsent: vi.fn(), getCuratorProfile: vi.fn(), resetCuratorProfile: vi.fn(), buildProgramme: vi.fn(), saveProgramme: vi.fn(), getDiscoveryThemesLite: vi.fn() }))
vi.mock('../api/curator', () => cur)
const con = vi.hoisted(() => ({ getConstellation: vi.fn(), getDiscoveryThemes: vi.fn() }))
vi.mock('../api/constellation', () => con)

import { CinemaProvider } from './CinemaContext'
import { CulturalEntity, PathwayView, Pathways } from './screens/Pathways'
import { CulturalContextPanel } from './screens/CulturalContextTab'
import { Constellation } from './screens/Constellation'
import { Curator } from './screens/Curator'
import type { CinemaSource } from './data/types'
import type { ContextData } from '../api/culturalMember'

const src = { kind: 'helix', label: 'x', title: () => undefined, subscribe: () => () => {}, version: () => 0, ensureTitle: async () => {}, discovery: () => ({ mode: 'strong', semantic: false, constellations: true, curator: true }) } as unknown as CinemaSource
const attribution = { required: true as const, producerName: 'Synthetic Publisher', statement: 'Synthetic.' }
const source = { generation: 2, asOf: '2026-12-02T00:00:00Z', ageDays: 15, mayBeOutdated: false, note: 'Revocations published after this package are not known to this Home until a newer package is imported.' }
const outbound = { url: 'https://publisher.example.invalid/', label: 'Open on Synthetic Publisher' }
function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div> }
const at = (url: string, el: React.ReactNode, path: string) => render(<CinemaProvider source={src}><MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={el} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></CinemaProvider>)

const pathway = (o: Record<string, unknown> = {}) => ({ ok: true, data: {
  pathway: { id: 'p1', title: 'The Lamp Years', summary: 'An invented route.', difficulty: 'INTERMEDIATE' },
  steps: [
    { id: 's0', position: 0, type: 'section', title: 'Beginnings' },
    { id: 's1', position: 1, type: 'work', work: { id: 'w1', title: 'The Lantern Keeper', year: 1961, family: 'FILM_TV', format: 'feature_film' }, availability: { state: 'available', items: ['m1'] }, narration: 'Start with the original.' },
    { id: 's2', position: 2, type: 'note', narration: 'An invented note.' },
    { id: 's3', position: 3, type: 'entity', entity: { id: 'e1', kind: 'ERA', name: 'The Lamp Years' } },
    { id: 's4', position: 4, type: 'work', work: { id: 'w2', title: 'Glass Orchard', year: 1979, family: 'FILM_TV', format: 'feature_film' }, availability: { state: 'unknown', items: [], reason: 'A title in your libraries may be this work, but no one has confirmed the link yet.' } },
    { id: 's5', position: 5, type: 'work', work: { id: 'w3', title: 'Salt', year: 1950, family: 'FILM_TV', format: 'feature_film' }, availability: { state: 'not_in_libraries', items: [] } },
  ],
  summary: { stops: 3, inYourLibraries: 1, withdrawnStops: 0 }, next: { stepId: 's1', mediaItemId: 'm1' }, programmeItems: ['m1'],
  items: [{ id: 'm1', title: 'The Lantern Keeper', year: 1961, kind: 'movie', posterUrl: null }], attribution, source, outbound, ...o } })

beforeEach(() => {
  for (const f of [...Object.values(cm), ...Object.values(cur), ...Object.values(con)]) f.mockReset()
  cm.getCulturalHome.mockResolvedValue({ ok: true, data: { available: true, attribution, source, outbound, pathways: 2 } })
})

describe('XI-C Pathways', () => {
  it('lists pathways with the publisher, date and outbound link', async () => {
    cm.getPathways.mockResolvedValue({ ok: true, data: { pathways: [{ id: 'p1', title: 'The Lamp Years', difficulty: 'INTERMEDIATE', stops: 5 }], attribution, source, outbound } })
    at('/pathways', <Pathways />, '/pathways')
    await screen.findByText('The Lamp Years')
    expect(screen.getByText(/Intermediate · 5 stops/)).toBeTruthy()
    expect(screen.getByText(/From Synthetic Publisher · updated/)).toBeTruthy()
  })
  it('is honestly unavailable when the Home answers 404 (Bridge off)', async () => {
    cm.getPathways.mockResolvedValue({ ok: false, error: 'Not found' })
    at('/pathways', <Pathways />, '/pathways')
    await screen.findByText('Pathways aren’t available')
  })
  it('shows each stop with one of three plain states, never a count of hidden copies', async () => {
    cm.getPathway.mockResolvedValue(pathway())
    at('/pathways/p1', <PathwayView />, '/pathways/:id')
    await screen.findByText('1 of 3 stops in your libraries')
    const stops = screen.getByRole('list', { name: 'Stops' })
    expect(within(stops).getByRole('listitem', { name: 'The Lantern Keeper, 1961: In your Home' })).toBeTruthy()
    expect(within(stops).getByRole('listitem', { name: 'Glass Orchard, 1979: Can’t tell right now' })).toBeTruthy()
    expect(within(stops).getByRole('listitem', { name: 'Salt, 1950: Not in your libraries' })).toBeTruthy()
    expect(screen.getByText('BEGINNINGS')).toBeTruthy()
    expect(screen.getByText('An invented note.')).toBeTruthy()
    expect(screen.queryByText(/someone else|ask an administrator|hidden/i)).toBeNull()
    // only a stop the member has opens as a title; the others are text
    expect(within(stops).getByRole('button', { name: 'The Lantern Keeper' })).toBeTruthy()
    expect(within(stops).queryByRole('button', { name: 'Salt' })).toBeNull()
  })
  it('"Watch next stop" plays the member\'s own copy; "Save as a programme" saves only their titles', async () => {
    cm.getPathway.mockResolvedValue(pathway())
    cur.saveProgramme.mockResolvedValue(true)
    at('/pathways/p1', <PathwayView />, '/pathways/:id')
    fireEvent.click(await screen.findByRole('button', { name: 'Save as a programme' }))
    await waitFor(() => expect(cur.saveProgramme).toHaveBeenCalledWith('The Lamp Years', ['m1']))
    fireEvent.click(screen.getByRole('button', { name: /Watch next stop/ }))
    expect(screen.getByTestId('where').textContent).toBe('/watch/m1')
  })
  it('with nothing in the libraries the pathway stays readable and offers no actions', async () => {
    cm.getPathway.mockResolvedValue(pathway({ summary: { stops: 3, inYourLibraries: 0, withdrawnStops: 1 }, next: null, programmeItems: [], steps: [{ id: 's5', position: 0, type: 'work', work: { id: 'w3', title: 'Salt', year: 1950, family: 'FILM_TV', format: 'feature_film' }, availability: { state: 'not_in_libraries', items: [] } }] }))
    at('/pathways/p1', <PathwayView />, '/pathways/:id')
    await screen.findByText('None of these are in your libraries. The pathway is still here to read.')
    expect(screen.queryByRole('button', { name: /Watch next stop|Save as a programme/ })).toBeNull()
    expect(screen.getByText('1 stop was withdrawn by the publisher.')).toBeTruthy()
  })
  it('an era page lists works with the member\'s availability', async () => {
    cm.getCulturalEntity.mockResolvedValue({ ok: true, data: { entity: { id: 'e1', kind: 'ERA', name: 'The Lamp Years', startYear: 1955, endYear: 1970 }, claims: [], works: [{ id: 'w1', title: 'The Lantern Keeper', year: 1961, family: 'FILM_TV', format: 'feature_film', predicate: 'BELONGS_TO_ERA', availability: { state: 'available', items: ['m1'] } }, { id: 'w9', title: 'Harbour of Lamps', year: 1966, family: 'FILM_TV', format: 'feature_film', predicate: 'BELONGS_TO_ERA', availability: { state: 'not_in_libraries', items: [] } }], items: [{ id: 'm1', title: 'The Lantern Keeper', kind: 'movie' }], attribution, source, outbound } })
    at('/culture/e1', <CulturalEntity />, '/culture/:id')
    await screen.findByText('1955–1970')
    expect(screen.getByRole('button', { name: 'The Lantern Keeper' })).toBeTruthy()
    expect(screen.getByText('Harbour of Lamps')).toBeTruthy()
    expect(screen.getAllByText('Not in your libraries').length).toBe(1)
  })
})

describe('XI-D/F Cultural context and outbound links', () => {
  const ctx: ContextData = {
    work: { id: 'w1', title: 'The Lantern Keeper', year: 1961, family: 'FILM_TV', format: 'feature_film', originalTitle: 'Le Gardien de la Lanterne' },
    titles: [{ text: 'El Guardián de la Linterna', aliasType: 'TRANSLATED_TITLE', language: 'es' }],
    entities: [{ id: 'e1', kind: 'ERA', name: 'The Lamp Years', predicate: 'BELONGS_TO_ERA' }],
    claims: [{ id: 'c1', kind: 'FACTUAL', interpretive: false, text: 'A fact.', confidence: 'HIGH', sources: [] }, { id: 'c2', kind: 'INTERPRETIVE', interpretive: true, text: 'A reading.', confidence: 'MEDIUM', sources: [{ label: 'Almanac', type: 'PUBLIC_SOURCE', link: 'SUPPORTS', url: 'https://example.invalid/almanac' }, { label: 'Bad', type: 'PUBLIC_SOURCE', link: 'SUPPORTS', url: 'http://insecure.invalid/' }] }],
    appearsIn: [{ id: 'p1', title: 'The Lamp Years' }],
    relatedElsewhere: [{ id: 'w5', title: 'Lantern Suite', year: 1962, family: 'MUSIC', format: 'score', predicate: 'ASSOCIATED_WITH', direction: 'incoming', creators: ['Ione Varga-Sefton'] }],
    linkedBy: 'administrator', canReviewLink: false, attribution, source, outbound,
  }
  it('labels every section by where it comes from and marks interpretive statements', () => {
    at('/title/m1', <CulturalContextPanel d={ctx} />, '/title/:id')
    expect(screen.getByText('ABOUT THE WORK · PUBLISHED')).toBeTruthy()
    expect(screen.getByText('INTERPRETIVE')).toBeTruthy()
    expect(screen.getByText('LINKED BY HELIX')).toBeTruthy()
    expect(screen.getByText(/Also known as El Guardián de la Linterna \(es\)/)).toBeTruthy()
    expect(screen.getByText(/Helix does not read, play or store these works/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'This link is wrong' })).toBeNull()
  })
  it('outbound links open in the member\'s browser with no referrer, unchanged, and https only', () => {
    at('/title/m1', <CulturalContextPanel d={ctx} />, '/title/:id')
    const links = screen.getAllByRole('link')
    for (const a of links) {
      expect(a.getAttribute('rel')).toContain('noreferrer')
      expect(a.getAttribute('rel')).toContain('noopener')
      expect(a.getAttribute('referrerpolicy')).toBe('no-referrer')
      expect(a.getAttribute('href')!.startsWith('https://')).toBe(true)
      expect(a.getAttribute('href')).not.toMatch(/m1|w1|helix/i)
    }
    expect(links.some((a) => a.getAttribute('href') === 'https://publisher.example.invalid/')).toBe(true)
    expect(links.some((a) => a.getAttribute('href')?.startsWith('http://'))).toBe(false)
  })
  it('administrators get "This link is wrong", which opens the review in Control', () => {
    at('/title/m1', <CulturalContextPanel d={{ ...ctx, canReviewLink: true }} />, '/title/:id')
    fireEvent.click(screen.getByRole('button', { name: 'This link is wrong' }))
    expect(screen.getByTestId('where').textContent).toBe('/control/cultural')
  })
})

describe('XI-D published-relationship layer', () => {
  const graph = { ok: true, data: {
    focus: { id: 't1', type: 'title', label: 'The Lantern Keeper', year: 1961 },
    nodes: [{ id: 't1', type: 'title', label: 'The Lantern Keeper', year: 1961 }, { id: 't2', type: 'title', label: 'The Lantern Keeper', year: 2004 }],
    edges: [{ id: 'c:t1:t2', from: 't1', to: 't2', relation: 'collaboration', provenance: 'verified', strength: 0.6, band: 'moderate', explanation: 'Same cast.', evidence: [] }],
    coverage: { titlesInScope: 2, classified: 2, withThemes: 0 }, notices: [], unavailable: [], truncated: false, taxonomyVersion: 1,
    culturalEdges: [
      { id: 'cultural:remake_of:t2:t1', from: 't2', to: 't1', relation: 'remake_of', provenance: 'cultural', workIds: { from: 'w2', to: 'w1' }, source: { generation: 1, asOf: null } },
      { id: 'cultural:influenced_by:work:w9:t1', from: 'work:w9', to: 't1', relation: 'influenced_by', provenance: 'cultural', workIds: { from: 'w9', to: 'w1' }, note: 'An invented note.', source: { generation: 1, asOf: null } },
    ],
    culturalNodes: [{ id: 'work:w9', workId: 'w9', label: 'Harbour of Lamps', year: 1966, family: 'FILM_TV', availability: 'not_in_libraries' }],
  } }
  it('is off until the member turns it on, and outside works are plain text with no Helix action', async () => {
    con.getConstellation.mockResolvedValue(graph)
    at('/constellation?focus=title:t1', <Constellation />, '/constellation')
    const toggle = await screen.findByRole('button', { name: /Published relationships/ })
    expect(screen.queryByText(/PUBLISHED RELATIONSHIPS/)).toBeNull()
    fireEvent.click(toggle)
    const layer = await screen.findByRole('region', { name: 'Published relationships' })
    expect(within(layer).getByText(/Helix did not verify them/)).toBeTruthy()
    expect(within(layer).getByText('Harbour of Lamps')).toBeTruthy()
    expect(within(layer).getByText(/Not in your libraries/)).toBeTruthy()
    expect(within(layer).queryByRole('button', { name: 'Harbour of Lamps' })).toBeNull()
    expect(within(layer).getByText('An invented note.')).toBeTruthy()
    expect(within(layer).getAllByText('PUBLISHED').length).toBe(2)
  })
  it('an older Home without the layer shows no toggle', async () => {
    const { culturalEdges: _e, culturalNodes: _n, ...rest } = graph.data
    con.getConstellation.mockResolvedValue({ ok: true, data: rest })
    at('/constellation?focus=title:t1', <Constellation />, '/constellation')
    await screen.findByText('CONSTELLATION · TITLE')
    expect(screen.queryByRole('button', { name: /Published relationships/ })).toBeNull()
  })
})

describe('XI-E published Curator reasons', () => {
  const curated = (o: Record<string, unknown> = {}) => ({ ok: true, data: { consent: true, basis: 'history', notices: [], picks: [{ mediaItemId: 'a', score: 1, truth: 'fact', reason: { kind: 'genre', genre: 'Drama' }, evidence: [], published: [{ entityId: 'e2', kind: 'CURRENT', name: 'Coastal Realism', becauseYouWatched: true, text: 'Because you like works the publisher places in the Coastal Realism current.' }] }], overlooked: [], items: [{ id: 'a', title: 'Quiet Hands', year: 2012, kind: 'movie' }], publishedBy: { name: 'Synthetic Publisher', asOf: null }, ...o } })
  beforeEach(() => {
    cur.getCuratorProfile.mockResolvedValue({ ok: true, data: { consent: true, profile: null } })
    cur.getDiscoveryThemesLite.mockResolvedValue({ ok: true, data: { themes: [] } })
  })
  it('adds labelled published lines and offers the member\'s own switch', async () => {
    cur.getCurator.mockResolvedValue(curated())
    cm.getCulturalPreferences.mockResolvedValue({ ok: true, data: { useInSuggestions: true } })
    cm.setCulturalPreferences.mockResolvedValue({ ok: true, data: { useInSuggestions: false } })
    at('/curator', <Curator />, '/curator')
    await screen.findByText(/Because you like works the publisher places/)
    const picks = screen.getByRole('region', { name: 'Picks' })
    expect(within(picks).getByText('PUBLISHED')).toBeTruthy()
    expect(within(picks).getByText('FACT')).toBeTruthy()
    const sw = await screen.findByRole('button', { name: 'Turn off published context' })
    expect(screen.getByText(/never changes which titles are suggested/)).toBeTruthy()
    fireEvent.click(sw)
    await waitFor(() => expect(cm.setCulturalPreferences).toHaveBeenCalledWith(false))
  })
  it('shows no switch and no published lines when the Home offers none', async () => {
    cm.getCulturalHome.mockResolvedValue({ ok: false, error: 'Not found' })
    cur.getCurator.mockResolvedValue(curated({ picks: [{ mediaItemId: 'a', score: 1, truth: 'fact', reason: { kind: 'genre', genre: 'Drama' }, evidence: [] }], publishedBy: undefined }))
    at('/curator', <Curator />, '/curator')
    await screen.findByText('Quiet Hands')
    expect(screen.queryByText('PUBLISHED')).toBeNull()
    expect(screen.queryByRole('button', { name: /published context/ })).toBeNull()
    expect(cm.getCulturalPreferences).not.toHaveBeenCalled()
  })
})
