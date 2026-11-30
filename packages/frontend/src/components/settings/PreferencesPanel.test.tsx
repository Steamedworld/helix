import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const prefs = { audioLanguage: null, subtitleLanguage: null, subtitleMode: 'auto', playbackQuality: 'original', autoplayNext: true, recommendationsEnabled: true, homeHiddenRows: [] as string[] }
const update = vi.fn()
vi.mock('../../api/playbackEngine', () => ({
  getViewerPreferences: vi.fn(async () => ({ ok: true, data: { ...prefs } })),
  updateViewerPreferences: (p: object) => update(p),
}))

import { PreferencesPanel } from './PreferencesPanel'
import { WatchlistButton } from '../library/WatchlistButton'

const setWatchlist = vi.fn()
vi.mock('../../api/personal', () => ({
  getWatchlistState: vi.fn(async () => ({ ok: true, data: { onWatchlist: false } })),
  setWatchlist: (...a: unknown[]) => setWatchlist(...a),
}))

describe('PreferencesPanel', () => {
  it('saves each change and reverts if the save fails', async () => {
    update.mockImplementationOnce(async (p: object) => ({ ok: true, data: { ...prefs, ...p } }))
    render(<PreferencesPanel />)
    const rows = await screen.findByLabelText(/Recently added/)
    fireEvent.click(rows)
    await waitFor(() => expect(update).toHaveBeenCalledWith({ homeHiddenRows: ['recently_added'] }))
    expect((rows as HTMLInputElement).checked).toBe(false)

    update.mockImplementationOnce(async () => ({ ok: false, error: 'nope' }))
    const autoplay = screen.getByLabelText(/Play the next episode automatically/) as HTMLInputElement
    fireEvent.click(autoplay)
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Couldn’t save'))
    expect(autoplay.checked).toBe(true)
  })
})

describe('WatchlistButton', () => {
  it('toggles optimistically and rolls back on failure', async () => {
    setWatchlist.mockResolvedValueOnce({ ok: true, data: { onWatchlist: true } }).mockResolvedValueOnce({ ok: false, error: 'x' })
    render(<WatchlistButton mediaItemId="m" />)
    const btn = await screen.findByRole('button', { name: '+ Watchlist' })
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(btn)
    await waitFor(() => expect(screen.getByRole('button', { name: /On your watchlist/ }).getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(screen.getByRole('button', { name: /On your watchlist/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /On your watchlist/ })).toBeTruthy())
    expect(setWatchlist).toHaveBeenLastCalledWith('m', false)
  })
})
