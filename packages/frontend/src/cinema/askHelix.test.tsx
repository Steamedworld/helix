import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ askHelix: vi.fn(), endAsk: vi.fn() }))
vi.mock('../api/ask', () => api)

import { CinemaProvider } from './CinemaContext'
import { AskHelix } from './screens/AskHelix'
import type { CinemaSource } from './data/types'

const src = (ask: boolean) => ({ kind: 'helix', label: 'x', title: () => undefined, subscribe: () => () => {}, version: () => 0, discovery: () => ({ mode: 'strong', semantic: false, ask }) }) as unknown as CinemaSource
const answer = (o: Record<string, unknown> = {}) => ({ ok: true, data: {
  conversationId: 'c1', turn: 1, mode: 'basic', summary: '2 titles match: Grief and loss, drama.', understood: [{ kind: 'theme', label: 'Grief and loss' }], unsupported: [],
  matches: [{ mediaItemId: 'a', score: 1, why: [{ kind: 'theme', text: 'Tagged “Grief and loss”, inferred from its description.', truth: 'inferred', evidence: [{ field: 'overview', snippet: 'a widow in grief' }] }, { kind: 'genre', text: 'Genre: drama.', truth: 'fact' }] }],
  total: 2, relaxations: [], notices: [], items: [{ id: 'a', title: 'Mourning Tale', year: 2012, kind: 'movie' }], ...o } })
const renderIt = (s: CinemaSource) => render(<CinemaProvider source={s}><MemoryRouter initialEntries={['/ask']}><Routes><Route path="/ask" element={<AskHelix />} /><Route path="*" element={<div data-testid="elsewhere" />} /></Routes></MemoryRouter></CinemaProvider>)
beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); api.endAsk.mockResolvedValue({ ok: true, data: { ended: true } }) })

describe('Cinema Ask Helix', () => {
  it('is plainly off when intelligence is off and calls nothing', () => {
    renderIt(src(false))
    expect(screen.getByText('Ask Helix is off')).toBeTruthy()
    expect(api.askHelix).not.toHaveBeenCalled()
  })
  it('says it is basic mode with no chat model', () => {
    renderIt(src(true))
    expect(screen.getByText(/basic mode: no chat model/i)).toBeTruthy()
  })
  it('shows real cards, understood chips, FACT vs INFERRED and the verbatim wording', async () => {
    api.askHelix.mockResolvedValue(answer())
    renderIt(src(true))
    fireEvent.change(screen.getByLabelText('Ask Helix'), { target: { value: 'dramas about grief' } })
    fireEvent.click(screen.getByText('Ask'))
    await screen.findByText('Mourning Tale')
    expect(api.askHelix).toHaveBeenCalledWith('dramas about grief', undefined)
    expect(screen.getByLabelText('What Helix understood').textContent).toContain('Grief and loss')
    expect(screen.getByText('INFERRED')).toBeTruthy(); expect(screen.getByText('FACT')).toBeTruthy()
    expect(screen.getByText('a widow in grief')).toBeTruthy()
  })
  it('follow-ups reuse the conversation; New question ends it', async () => {
    api.askHelix.mockResolvedValue(answer())
    renderIt(src(true))
    fireEvent.change(screen.getByLabelText('Ask Helix'), { target: { value: 'grief' } }); fireEvent.click(screen.getByText('Ask'))
    await screen.findByText('Mourning Tale')
    fireEvent.change(screen.getByLabelText('Ask Helix'), { target: { value: 'after 2000' } }); fireEvent.click(screen.getByText('Ask'))
    await waitFor(() => expect(api.askHelix).toHaveBeenCalledWith('after 2000', 'c1'))
    fireEvent.click(screen.getByText('New question'))
    expect(api.endAsk).toHaveBeenCalledWith('c1')
  })
  it('states what it cannot answer and offers relaxations with counts', async () => {
    api.askHelix.mockResolvedValue(answer({ unsupported: ['mood', 'country'], matches: [], total: 0, summary: 'Nothing in the libraries you can see matches all of that.', relaxations: [{ drop: 'the years', total: 3 }], items: [] }))
    renderIt(src(true))
    fireEvent.change(screen.getByLabelText('Ask Helix'), { target: { value: 'cozy japan' } }); fireEvent.click(screen.getByText('Ask'))
    await screen.findByText(/Nothing in the libraries/)
    expect(screen.getByText(/mood or feeling, country of origin/)).toBeTruthy()
    expect(screen.getByText(/drop the years \(3\)/)).toBeTruthy()
  })
  it('a failure says nothing was guessed and offers a retry; an ended conversation says so', async () => {
    api.askHelix.mockResolvedValueOnce({ ok: false, error: 'boom' })
    renderIt(src(true))
    fireEvent.change(screen.getByLabelText('Ask Helix'), { target: { value: 'x' } }); fireEvent.click(screen.getByText('Ask'))
    await screen.findByText(/Nothing was guessed/)
    api.askHelix.mockResolvedValueOnce({ ok: false, error: 'That conversation has ended' })
    fireEvent.click(screen.getByText('Try again'))
    await screen.findByText(/conversation ended/)
  })
})
