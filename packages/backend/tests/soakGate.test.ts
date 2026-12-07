/**
 * Wave VIII-R: the soak harness must NOT start without an explicitly authorised window (the owner holds the start decision),
 * and a shakeout is capped and labelled. Only the refusal paths run here; nothing is launched.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const TSX = join(__dirname, '../node_modules/.bin/tsx')
const SOAK = join(__dirname, '../bench/soak/soak.ts')
const run = (args: string[]) => spawnSync(TSX, [SOAK, '--allow-root', ...args], { encoding: 'utf8', timeout: 60_000 })

describe('soak start gate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'soak-gate-'))
  const base = ['--dir', join(dir, 'home'), '--evidence', join(dir, 'ev')]

  it('refuses without an authorisation file', () => {
    const r = run(base)
    expect(r.status).toBe(98)
    expect(r.stderr).toMatch(/no owner authorisation/)
  })
  it('refuses an authorisation that is expired, for another host, or too short for the run', () => {
    const f = join(dir, 'auth.json')
    const now = Date.now(), h = 3600_000
    for (const a of [
      { ownerAuthorized: true, host: 'workstation', windowStartUtc: new Date(now - 48 * h).toISOString(), windowEndUtc: new Date(now - 24 * h).toISOString() },
      { ownerAuthorized: true, host: 'phoenix', windowStartUtc: new Date(now - h).toISOString(), windowEndUtc: new Date(now + 48 * h).toISOString() },
      { ownerAuthorized: true, host: 'workstation', windowStartUtc: new Date(now - h).toISOString(), windowEndUtc: new Date(now + 2 * h).toISOString() },
      { ownerAuthorized: false, host: 'workstation', windowStartUtc: new Date(now - h).toISOString(), windowEndUtc: new Date(now + 48 * h).toISOString() },
    ]) {
      writeFileSync(f, JSON.stringify(a))
      const r = run([...base, '--authorization', f])
      expect(r.status, JSON.stringify(a)).toBe(98)
      expect(r.stderr).toMatch(/not current/)
    }
  })
  it('refuses time compression outside a shakeout, and caps a shakeout at six real minutes', () => {
    const f = join(dir, 'auth.json'), now = Date.now(), h = 3600_000
    writeFileSync(f, JSON.stringify({ ownerAuthorized: true, host: 'workstation', windowStartUtc: new Date(now - h).toISOString(), windowEndUtc: new Date(now + 48 * h).toISOString() }))
    expect(run([...base, '--authorization', f, '--scale', '60']).stderr).toMatch(/only allowed in a shakeout/)
    expect(run([...base, '--shakeout', '--hours', '24', '--scale', '10']).stderr).toMatch(/capped at 6 real minutes/)
  })
  it('refuses to run as root unless told it is a sandbox shakeout', () => {
    if (typeof process.getuid !== 'function' || process.getuid() !== 0) return
    const r = spawnSync(TSX, [SOAK, '--shakeout', ...base], { encoding: 'utf8', timeout: 60_000 })
    expect(r.status).toBe(98); expect(r.stderr).toMatch(/never run the soak as root/)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
})
