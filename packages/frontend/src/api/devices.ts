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
