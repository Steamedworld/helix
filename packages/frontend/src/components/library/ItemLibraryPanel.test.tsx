import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const membership = [{ id: 'c1', name: 'Sand', visibility: 'private', contains: false }]
const addToCollection = vi.fn(async () => { membership[0].contains = true; return { ok: true, data: { added: true } } })
vi.mock('../../api/library', () => ({
  getCredits: vi.fn(async () => ({ ok: true, data: { genres: ['Drama'], people: [
    { name: 'Denis Villeneuve', role: 'director', character: null },
    { name: 'Zendaya', role: 'cast', character: 'Chani' },
  ] } })),
  collectionsForItem: vi.fn(async () => ({ ok: true, data: membership.map((m) => ({ ...m })) })),
  addToCollection: (...a: unknown[]) => addToCollection(...(a as [])),
  removeFromCollection: vi.fn(async () => ({ ok: true, data: { removed: true } })),
  createCollection: vi.fn(async () => ({ ok: true, data: { id: 'c2' } })),
}))

import { ItemLibraryPanel } from './ItemLibraryPanel'
import { itemHref } from './ItemTile'

describe('ItemLibraryPanel', () => {
  it('shows genres and credits as search links', async () => {
    render(<MemoryRouter><ItemLibraryPanel mediaItemId="m1" /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Denis Villeneuve')).toBeTruthy())
    expect(screen.getByText('Drama').getAttribute('href')).toBe('/search?genre=Drama')
    expect(screen.getByText('Zendaya').getAttribute('href')).toBe('/search?q=Zendaya')
    expect(screen.getByText('Chani')).toBeTruthy()
  })

  it('adds the item to a collection and reflects membership', async () => {
    render(<MemoryRouter><ItemLibraryPanel mediaItemId="m1" /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '+ Collection' }))
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: /Sand/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Sand/ }))
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: /Sand/ }).getAttribute('aria-checked')).toBe('true'))
    expect(addToCollection).toHaveBeenCalledWith('c1', 'm1')
  })

  it('routes series to the series page', () => {
    expect(itemHref({ id: 'x', kind: 'show' })).toBe('/shows/x')
    expect(itemHref({ id: 'y', kind: 'episode' })).toBe('/media/y')
  })
})
