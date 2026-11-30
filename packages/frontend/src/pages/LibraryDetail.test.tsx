/**
 * LibraryDetail — effect dependency regression.
 *
 * The load effect previously depended on [id] while closing over loadData /
 * loadPermissions (which also read isAdmin). They are now memoised on their real
 * inputs. Pins: navigating between libraries reloads for the new id, and
 * non-admins never request the admin-only permission list.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, waitFor, act } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

const authState: { user: { id: string; role: 'admin' | 'user'; display_name: string } | null } = { user: null }
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: authState.user, loading: false, setupRequired: false, login: vi.fn(), logout: vi.fn() }),
}))

vi.mock('../api/libraries', () => ({
  getLibrary: vi.fn(async (id: string) => ({ ok: true, data: { id, name: `Library ${id}`, kind: 'movies', root_path: '/x', scan_status: 'idle', node_id: 'n', created_at: '', updated_at: '' } })),
  triggerScan: vi.fn(),
  getScanStatus: vi.fn(),
}))
vi.mock('../api/permissions', () => ({
  listLibraryPermissions: vi.fn(async () => ({ ok: true, data: [] })),
  setLibraryPermission: vi.fn(),
  revokeLibraryPermission: vi.fn(),
  listUsers: vi.fn(async () => ({ ok: true, data: [] })),
}))
vi.mock('../api/media', () => ({
  listMedia: vi.fn(async () => ({ ok: true, data: [] })),
}))

import { LibraryDetail } from './LibraryDetail'
import { getLibrary } from '../api/libraries'
import { listLibraryPermissions } from '../api/permissions'

function renderAt(path: string) {
  const router = createMemoryRouter([{ path: '/libraries/:id', element: <LibraryDetail /> }], { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

describe('LibraryDetail data loading', () => {
  beforeEach(() => {
    vi.mocked(getLibrary).mockClear()
    vi.mocked(listLibraryPermissions).mockClear()
  })

  it('reloads when navigating to a different library', async () => {
    authState.user = { id: 'a1', role: 'admin', display_name: 'Admin' }
    const router = renderAt('/libraries/lib-a')
    await waitFor(() => expect(getLibrary).toHaveBeenCalledWith('lib-a'))
    await act(async () => { await router.navigate('/libraries/lib-b') })
    await waitFor(() => expect(getLibrary).toHaveBeenCalledWith('lib-b'))
    await waitFor(() => expect(listLibraryPermissions).toHaveBeenCalledWith('lib-b'))
  })

  it('does not request permissions for non-admin viewers', async () => {
    authState.user = { id: 'u1', role: 'user', display_name: 'Viewer' }
    renderAt('/libraries/lib-a')
    await waitFor(() => expect(getLibrary).toHaveBeenCalledWith('lib-a'))
    expect(listLibraryPermissions).not.toHaveBeenCalled()
  })
})
