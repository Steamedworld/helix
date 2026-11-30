import { apiFetch } from './client'

export interface DeviceSession {
  id: string
  userId: string
  deviceName: string
  platform: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
  current: boolean
  userDisplayName?: string | null
}

export function listDeviceSessions(all = false) {
  return apiFetch<{ sessions: DeviceSession[] }>(`/api/v1/auth/devices${all ? '?scope=all' : ''}`)
}

export function revokeDeviceSession(id: string) {
  return apiFetch<{ revoked: boolean }>(`/api/v1/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function lookupPairing(code: string) {
  return apiFetch<{ deviceName: string; platform: string; expiresAt: number }>('/api/v1/auth/pair/lookup', { method: 'POST', body: JSON.stringify({ code }) })
}

export function decidePairing(code: string, decision: 'approve' | 'deny') {
  return apiFetch<{ decision: string }>('/api/v1/auth/pair/approve', { method: 'POST', body: JSON.stringify({ code, decision }) })
}
