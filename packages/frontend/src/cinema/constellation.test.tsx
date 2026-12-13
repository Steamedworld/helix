import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const api = vi.hoisted(() => ({ getConstellation: vi.fn(), getDiscoveryThemes: vi.fn() }))
vi.mock('../api/constellation', () => ({ getConstellation: api.getConstellation, getDiscoveryThemes: api.getDiscoveryThemes }))

import { CinemaProvider } from './CinemaContext'
import { Constellation, MAP_CAP } from './screens/Constellation'
import type { CinemaSource } from './data/types'

const source = (constellations: boolean, kind: 'helix' | 'demo' = 'helix') => ({
  kind, label: 'x', title: () => undefined, subscribe: () => () => {}, version: () => 0, ensureTitle: async () => {},
  discovery: () => ({ mode: 'strong', semantic: false, constellations }),
}) as unknown as CinemaSource

const data = (over: Record<string, unknown> = {}) => ({
  ok: true, data: {
    focus: { id: 't1', type: 'title', label: 'The Quiet House', year: 2011 },
    nodes: [
      { id: 't1', type: 'title', label: 'The Quiet House', year: 2011 },
      { id: 'theme:grief', type: 'theme', label: 'Grief and loss', count: 2, definition: 'Coming to terms with the death of someone loved.' },
      { id: 't2', type: 'title', label: 'Lluvia de Marzo', year: 2016 },
    ],
    edges: [
      { id: 'theme:t1:theme:grief', from: 't1', to: 'theme:grief', relation: 'theme', provenance: 'inferred', strength: 0.8, band: 'strong', explanation: 'Wording in this title’s description points to “Grief and loss” (inferred).', evidence: [{ field: 'overview', snippet: 'A widow learns to live with grief after the loss' }] },
      { id: 'collaboration:t1:t2', from: 't1', to: 't2', relation: 'collaboration', provenance: 'verified', strength: 0.6, band: 'moderate', explanation: 'Both list the same cast members: Rosa Quiroga, Elias Brandt.', evidence: [{ field: 'credits', snippet: 'Rosa Quiroga' }] },
    ],
    coverage: { titlesInScope: 4, classified: 4, withThemes: 3 }, notices: [], unavailable: ['cinematic_tradition'], truncated: false, taxonomyVersion: 1, ...over,
  },
})

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div> }
const renderIt = (src: CinemaSource, url = '/constellation?focus=title:t1') => render(
  <CinemaProvider source={src}><MemoryRouter initialEntries={['/prev', url]} initialIndex={1}>
    <Routes><Route path="/constellation" element={<Constellation />} /><Route path="*" element={<Where />} /></Routes>
    <Where /></MemoryRouter></CinemaProvider>)
const openList = async () => { await screen.findByText('The Quiet House'); fireEvent.click(screen.getByRole('button', { name: 'List view' })) }

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); window.innerWidth = 1280 })

describe('Cinema Media Constellations', () => {
  it('says plainly when constellations are off and fetches nothing', () => {
    renderIt(source(false))
    expect(screen.getByText('Constellations are off')).toBeTruthy()
    expect(api.getConstellation).not.toHaveBeenCalled()
  })

  it('shows the demo adapter an honest empty state instead of invented data', () => {
    renderIt(source(false, 'demo'))
    expect(screen.getByText(/no library data to connect/i)).toBeTruthy()
  })

  it('lists connections with their provenance, and the Inspector explains why with verbatim evidence', async () => {
    api.getConstellation.mockResolvedValue(data())
    renderIt(source(true))
    await openList()
    const list = screen.getByRole('region', { name: 'Theme' })
    expect(within(list).getByText('INFERRED')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Same cast' })).getByText('FACT')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Grief and loss/ }))
    const insp = screen.getByRole('complementary', { name: 'Inspector' })
    expect(within(insp).getByText(/points to “Grief and loss”/)).toBeTruthy()
    expect(within(insp).getByText('A widow learns to live with grief after the loss')).toBeTruthy()
    expect(within(insp).getByText(/It can be wrong/)).toBeTruthy()
  })

  it('a newer Home\'s unknown relation and provenance values, and the additive culturalEdges field, do not break the screen (Wave XI-B)', async () => {
    const d = data({ culturalEdges: [{ id: 'cultural:remake_of:t2:t1', from: 't2', to: 't1', relation: 'remake_of', provenance: 'cultural', workIds: { from: 'w2', to: 'w1' }, source: { generation: 3, asOf: null } }] })
    ;(d.data.edges as Array<Record<string, unknown>>)[1] = { ...(d.data.edges as Array<Record<string, unknown>>)[1], relation: 'remake_of', provenance: 'cultural' }
    api.getConstellation.mockResolvedValue(d)
    renderIt(source(true))
    await openList()
    const r = screen.getByRole('region', { name: 'Remake of' })
    expect(within(r).getByText('UNRECOGNISED')).toBeTruthy()
    expect(within(r).queryByText('FACT')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Lluvia de Marzo/ }))
    expect(within(screen.getByRole('complementary', { name: 'Inspector' })).getByText(/does not recognise how this connection was made/)).toBeTruthy()
  })

  it('relation filters hide connections, and re-enabling restores them', async () => {
    api.getConstellation.mockResolvedValue(data())
    renderIt(source(true))
    await openList()
    fireEvent.click(screen.getByRole('button', { name: 'Same cast' }))
    expect(screen.queryByText('Lluvia de Marzo')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Same cast' }))
    expect(screen.getByText('Lluvia de Marzo')).toBeTruthy()
  })

  it('exploring from a node moves the focus; Back returns', async () => {
    api.getConstellation.mockResolvedValue(data())
    renderIt(source(true))
    await openList()
    fireEvent.click(screen.getByRole('button', { name: /Lluvia de Marzo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Explore from here' }))
    await waitFor(() => expect(api.getConstellation).toHaveBeenLastCalledWith('title:t2'))
    fireEvent.click(screen.getByRole('button', { name: /Back|The Quiet House/ }))
    await waitFor(() => expect(api.getConstellation).toHaveBeenLastCalledWith('title:t1'))
  })

  it('theme nodes open theme-centered exploration', async () => {
    api.getConstellation.mockResolvedValue(data())
    renderIt(source(true))
    await openList()
    fireEvent.click(screen.getByRole('button', { name: /Grief and loss/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Explore from here' }))
    await waitFor(() => expect(api.getConstellation).toHaveBeenLastCalledWith('theme:grief'))
  })

  it('shows honest sparse-data notices and names what it cannot derive', async () => {
    api.getConstellation.mockResolvedValue(data({ edges: [], nodes: [{ id: 't1', type: 'title', label: 'The Quiet House', year: 2011 }], notices: ['sparse_metadata', 'no_connections'] }))
    renderIt(source(true))
    await screen.findByText(/little description or genre data/)
    expect(screen.getByText(/Nothing to connect to yet/)).toBeTruthy()
    expect(screen.getByText(/cinematic tradition/)).toBeTruthy()
  })

  it('a missing or hidden title reads the same: not here', async () => {
    api.getConstellation.mockResolvedValue({ ok: false, error: 'Not found' })
    renderIt(source(true))
    await screen.findByText('That isn’t here')
  })

  it('the map draws at most MAP_CAP neighbours and has a text alternative', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, type: 'title', label: `Title ${i}`, year: 2000 }))
    api.getConstellation.mockResolvedValue(data({
      nodes: [{ id: 't1', type: 'title', label: 'The Quiet House' }, ...many],
      edges: many.map((n, i) => ({ id: `c${i}`, from: 't1', to: n.id, relation: 'shared_creator', provenance: 'verified', strength: 0.8, band: 'strong', explanation: 'x', evidence: [] })),
    }))
    renderIt(source(true))
    await screen.findByText('The Quiet House')
    const group = await screen.findByRole('group', { name: /Map of 24 connections/ })
    expect(within(group).getAllByRole('button').length).toBeLessThanOrEqual(MAP_CAP)
    expect(screen.getByText(/Showing 24 of 40/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'List view' }))
    expect(screen.getAllByRole('button', { name: /^Title \d+/ }).length).toBe(40)
  })

  it('the theme index lists only what the server returned and handles empty', async () => {
    api.getDiscoveryThemes.mockResolvedValue({ ok: true, data: { themes: [{ id: 'grief', label: 'Grief and loss', definition: 'd', count: 2 }] } })
    renderIt(source(true), '/constellation')
    await screen.findByText('Grief and loss')
    expect(screen.queryByText('Rivalry and competition')).toBeNull()
  })
})
