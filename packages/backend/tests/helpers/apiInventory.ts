import type { FastifyInstance } from 'fastify'

export type AuthClass = 'public' | 'session' | 'admin' | 'signed_token' | 'federation_credential'
export interface RouteInfo { method: string; path: string; auth: AuthClass }

/** Flatten Fastify's route tree into METHOD + full path (HEAD omitted). */
export function listRoutes(app: FastifyInstance): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = []
  const stack: Array<{ depth: number; path: string }> = []
  for (const raw of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^((?:[│ ]   )*)(?:├|└)── (\S*)(?: \(([^)]*)\))?\s*$/.exec(raw)
    if (!m) continue
    const depth = m[1].length / 4
    stack.length = depth
    const parent = depth === 0 ? '' : stack[depth - 1].path
    const path = parent + m[2]
    stack[depth] = { depth, path }
    if (path === '*') continue
    for (const method of (m[3] ?? '').split(',').map((x) => x.trim()).filter((x) => x && x !== 'HEAD')) out.push({ method, path })
  }
  return out
}

/** Authentication class of a route, from its path. Kept deliberately simple and conservative. */
export function classify(method: string, path: string): AuthClass {
  if (path.startsWith('/api/v1/federation/')) return /\/federation\/(pair|invites?)\b/.test(path) && method === 'POST' ? 'public' : 'federation_credential'
  if (path.includes('/admin/') || path.endsWith('/admin')) return 'admin'
  if (path.startsWith('/api/v1/webhooks/')) return 'public' // secret token in the path
  if (path === '/api/v1/health' || path === '/api/v1/config' || /^\/api\/v1\/auth\/(status|setup|login|native\/login|native\/refresh|native\/capabilities|pair\/start|pair\/poll)$/.test(path)) return 'public'
  if (/^\/api\/v1\/(stream|media-files)\//.test(path) || path.includes('/stream/') || /thumbnail|artwork/.test(path)) return 'signed_token'
  return 'session'
}

export function buildInventory(app: FastifyInstance): RouteInfo[] {
  return listRoutes(app).map((r) => ({ ...r, auth: classify(r.method, r.path) })).sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method))
}
