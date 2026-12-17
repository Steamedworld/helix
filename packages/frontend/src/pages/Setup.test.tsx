import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Setup } from './Setup'

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ login: vi.fn().mockResolvedValue({ ok: true }) }) }))
const status = vi.fn(); const setup = vi.fn()
vi.mock('../api/auth', () => ({ getAuthStatus: () => status(), setupAdmin: (...a: unknown[]) => setup(...a) }))

beforeEach(() => { status.mockReset(); setup.mockReset(); setup.mockResolvedValue({ ok: true, data: { user: {} } }) })

describe('Setup page', () => {
  it('asks for the setup token only when the server requires one, and sends it', async () => {
    status.mockResolvedValue({ ok: true, data: { setupRequired: true, setupTokenRequired: true, authenticated: false } })
    render(<Setup />)
    const token = await screen.findByLabelText('Setup token')
    await userEvent.type(token, ' tok-123 ')
    await userEvent.type(screen.getByLabelText('Username'), 'owner')
    await userEvent.type(screen.getByLabelText('Password'), 'a-good-passphrase')
    await userEvent.type(screen.getByLabelText('Confirm password'), 'a-good-passphrase')
    await userEvent.click(screen.getByRole('button', { name: /create admin account/i }))
    await waitFor(() => expect(setup).toHaveBeenCalledWith('owner', 'a-good-passphrase', ' tok-123 '))
  })
  it('shows no token field when the server does not require one', async () => {
    status.mockResolvedValue({ ok: true, data: { setupRequired: true, setupTokenRequired: false, authenticated: false } })
    render(<Setup />)
    await waitFor(() => expect(status).toHaveBeenCalled())
    expect(screen.queryByLabelText('Setup token')).toBeNull()
  })
})
