import type { ApiResponse } from '@helix/shared'

const BASE = import.meta.env.VITE_API_BASE ?? ''

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      credentials: 'include',
      ...init,
      // The server rejects a JSON content type on a request with no body (400), so send it only with a body.
      headers: {
        ...(init?.body !== undefined && init?.body !== null ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    })
    const json = await res.json()
    return json as ApiResponse<T>
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Network error',
    }
  }
}
