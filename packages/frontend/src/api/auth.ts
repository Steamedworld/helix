import { apiFetch } from './client'

export interface AuthUser {
  id: string
  username: string
  display_name: string
  role: 'admin' | 'user'
}

export interface AuthStatus {
  setupRequired: boolean
  /** Production servers need the operator's one-time setup token for first-run setup. */
  setupTokenRequired?: boolean
  authenticated: boolean
  user?: AuthUser
}

/**
 * The server sends `displayName` on auth responses; the UI works with `display_name`.
 * Accept either so a sign-in can never crash the app shell on a missing name.
 */
export function normalizeUser<T extends { username: string; display_name?: string | null; displayName?: string | null }>(u: T): T & { display_name: string } {
  return { ...u, display_name: u.display_name ?? u.displayName ?? u.username }
}

async function withUser<T extends { user?: unknown }>(p: Promise<{ ok: true; data: T } | { ok: false; error: string }>) {
  const res = await p
  if (res.ok && res.data.user) return { ...res, data: { ...res.data, user: normalizeUser(res.data.user as AuthUser) } } as typeof res
  return res
}

export function getAuthStatus() {
  return withUser(apiFetch<AuthStatus>('/api/v1/auth/status'))
}

export function setupAdmin(username: string, password: string, setupToken?: string) {
  return withUser(apiFetch<{ user: AuthUser }>('/api/v1/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ username, password, ...(setupToken ? { setupToken: setupToken.trim() } : {}) }),
    credentials: 'include',
  }))
}

export function login(username: string, password: string) {
  return withUser(apiFetch<{ user: AuthUser }>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
    credentials: 'include',
  }))
}

export function logout() {
  return apiFetch<Record<string, never>>('/api/v1/auth/logout', {
    method: 'POST',
    credentials: 'include',
  })
}

export function getMe() {
  return apiFetch<AuthUser>('/api/v1/auth/me', {
    credentials: 'include',
  })
}

export function changePassword(currentPassword: string, newPassword: string) {
  return apiFetch<Record<string, never>>('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
    credentials: 'include',
  })
}
