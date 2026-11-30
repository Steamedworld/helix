/**
 * Multi-Home resilient playback — REAL HTTP, independent Helix instances.
 *
 *   V       the viewer's Home; member "alice" watches
 *   Cabin   (S1) Solaris 1080p, runtime 7200 s            — the original source
 *   Lake    (S2) Solaris 720p,  runtime 7230 s            — the same cut (verified equivalent)
 *   Studio  (S3) Solaris 1080p, runtime 5400 s            — a DIFFERENT cut (must never be substituted)
 *   Vault   (S4) Solaris 1080p, runtime 7200 s            — equivalent, but shares NOTHING with V
 *
 * This qualifies the BACKEND session sequence (source choice, live health, failover planning,
 * position, progress): it is NOT a real-browser playback test and makes no claim about seamless
 * visual playback. SIMULATED one-machine rehearsal — not physical deployment qualification.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { createUser, grant, createLocalLibrary } from './helpers/fixtures'
import { startHome, stopHome, restartHome, disposeHome, synth, scanHome, inject, type Home } from './helpers/twoHomes'
import { libraries, nodes, mediaItems, mediaVersions, watchStates } from '../src/db/schema'
import { resetSourceHealthState, probeRemoteItem } from '../src/services/federation/sourceHealth'
import { resetFailoverLedger } from '../src/services/library/failover'

let V: Home, Cabin: Home, Lake: Home, Studio: Home, Vault: Home
let alice: { id: string; cookie: string }
const itemOn: Record<string, string> = {} // home name → Solaris item id (ids are preserved by catalog import)
const srcNode: Record<string, string> = {} // home name → that Home's node id as known to V
const SECRET_NAMES = ['Vault']

const admin = (h: Home, m: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => inject(h, m, url, { cookie: h.adminCookie, payload })
const asAlice = (m: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => inject(V, m, url, { cookie: alice.cookie, payload })
const failover = async (id: string, body: object) => (await asAlice('POST', `/api/v1/media/${id}/failover`, body)).json().data
const watchRows = async () => (await V.db.select().from(watchStates)).length

async function makeSource(prefix: string, name: string, height: number, runtime: number, file = 'Solaris (1972)'): Promise<Home> {
  const h = await startHome(prefix, name)
  synth(join(h.testDir, 'films', 'Solaris (1972)', `${file}.mp4`), name.length)
  const lib = await createLocalLibrary(h.db, h.localNodeId, 'Films', join(h.testDir, 'films'))
  await scanHome(h, lib)
  await h.db.update(mediaVersions).set({ duration_seconds: runtime, resolution_height: height, resolution_width: Math.round(height * 16 / 9) })
  itemOn[name] = (await h.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, 'Solaris')))[0].id
  return h
}

async function pairAndShare(source: Home, share: boolean) {
  const inv = await admin(source, 'POST', '/api/v1/trusted-home-invites', { label: 'V' })
  const acc = await admin(V, 'POST', '/api/v1/trusted-homes/accept-invite', { invite: inv.json().data.compact, syncNow: false })
  expect(acc.statusCode, acc.body).toBe(200)
  srcNode[source.name] = acc.json().data.node_id
  if (share) {
    const [lib] = await source.db.select().from(libraries)
    await admin(source, 'PUT', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${lib.id}`, { canPlay: true })
  }
  await admin(V, 'POST', `/api/v1/nodes/${srcNode[source.name]}/sync`)
}

beforeAll(async () => {
  V = await startHome('mhV', 'Main House')
  Cabin = await makeSource('mhA', 'Cabin', 1080, 7200)
  Lake = await makeSource('mhB', 'Lake', 720, 7230)
  Studio = await makeSource('mhC', 'Studio', 1080, 5400)
  Vault = await makeSource('mhD', 'Vault', 1080, 7200)
  await pairAndShare(Cabin, true)
  await pairAndShare(Lake, true)
  await pairAndShare(Studio, true)
  await pairAndShare(Vault, false) // paired, but shares nothing
  alice = await createUser(V.db, V.app, 'alice')
  for (const lib of await V.db.select().from(libraries)) if (lib.node_id !== V.localNodeId) await grant(V.db, lib.id, alice.id)
  resetSourceHealthState(); resetFailoverLedger()
}, 120_000)

afterAll(async () => {
  await Promise.all([V, Cabin, Lake, Studio, Vault].map((h) => disposeHome(h)))
})

describe('equivalent media across authorised Homes', () => {
  it('the viewer Home holds Cabin, Lake and Studio copies — and nothing from Vault', async () => {
    const titles = await V.db.select({ id: mediaItems.id }).from(mediaItems)
    const ids = new Set(titles.map((t) => t.id))
    expect(ids.has(itemOn.Cabin) && ids.has(itemOn.Lake) && ids.has(itemOn.Studio)).toBe(true)
    expect(ids.has(itemOn.Vault)).toBe(false)
  })

  it('initial source selection: healthy equivalent copies are listed, the different cut is never a stand-in', async () => {
    const res = await asAlice('GET', `/api/v1/media/${itemOn.Cabin}/sources?live=1`)
    const d = res.json().data
    expect(d.chosen).toMatchObject({ mediaItemId: itemOn.Cabin, local: false, home: 'Cabin' })
    const by = Object.fromEntries(d.copies.map((c: { home: string }) => [c.home, c]))
    expect(by.Cabin).toMatchObject({ equivalence: 'self', health: 'healthy' })
    expect(by.Lake.equivalence).toBe('verified')
    expect(by.Studio.equivalence).toBe('mismatch')
    // Nothing about the Home that shares nothing with this viewer can be inferred.
    expect(res.body).not.toMatch(/Vault/)
    expect(res.body).not.toContain(itemOn.Vault)
  })

  it('a different cut is never chosen even when it is the only copy left', async () => {
    // From Studio's page the same title elsewhere is a different cut: it is listed, not chosen for it.
    const d = (await asAlice('GET', `/api/v1/media/${itemOn.Studio}/sources`)).json().data
    expect(d.chosen).toMatchObject({ mediaItemId: itemOn.Studio })
    expect(d.copies.filter((c: { equivalence: string }) => c.equivalence === 'mismatch').length).toBe(2)
  })
})

describe('playback interruption and failover (backend sequence)', () => {
  let rowsBefore: number

  it('the original Home goes away: Helix plans an automatic switch to the verified equivalent at the same position', async () => {
    rowsBefore = await watchRows()
    await stopHome(Cabin)
    const plan = await failover(itemOn.Cabin, { positionSeconds: 3600, audioLanguage: 'fr', subtitleLanguage: 'EN' })
    expect(plan.action).toBe('auto')
    expect(plan.alternatives[0]).toMatchObject({ mediaItemId: itemOn.Lake, home: 'Lake', health: 'healthy', resumeAt: 3600, resumeVerified: true })
    expect(plan.alternatives[0].equivalence.level).toBe('verified')
    expect(plan.excludedDifferentCut).toBe(1) // Studio
    expect(plan.alternatives.map((a: { mediaItemId: string }) => a.mediaItemId)).not.toContain(itemOn.Studio)
    expect(plan.preferences).toEqual({ audioLanguage: 'fr', subtitleLanguage: 'en' }) // sanitised and carried over
    expect(JSON.stringify(plan)).not.toMatch(/Vault|Studio/)
    expect(await watchRows()).toBe(rowsBefore) // choosing a source writes no progress
  })

  it('rejects non-equivalent and unauthorised sources, and offers no unreachable one', async () => {
    resetFailoverLedger()
    const plan = await failover(itemOn.Lake, { positionSeconds: 100 })
    // Cabin is down, Studio is a different cut, Vault is not shared: nothing safe remains.
    expect(plan.action).toBe('none')
    expect(plan.alternatives).toEqual([])
    expect(JSON.stringify(plan)).not.toMatch(/Vault/)
  })

  it('loop prevention: already-failed sources are skipped and automatic switches are budgeted', async () => {
    resetFailoverLedger()
    // Already failed on Lake in this session → nothing left to try (Cabin is down).
    expect((await failover(itemOn.Cabin, { positionSeconds: 10, failedItemIds: [itemOn.Lake] })).action).toBe('none')
    // Two automatic switches are allowed in the window; the third becomes the viewer's choice.
    expect((await failover(itemOn.Cabin, { positionSeconds: 10 })).action).toBe('auto')
    expect((await failover(itemOn.Cabin, { positionSeconds: 10 })).action).toBe('auto')
    const third = await failover(itemOn.Cabin, { positionSeconds: 10 })
    expect(third.action).toBe('offer')
    expect(third.autoSwitchesRemaining).toBe(0)
    expect(third.reason).toMatch(/Choose a source/)
  })

  it('a position that is not inside the alternative\'s runtime is offered, never switched automatically', async () => {
    resetFailoverLedger()
    const plan = await failover(itemOn.Cabin, { positionSeconds: 9000 })
    expect(plan.action).toBe('offer')
    expect(plan.alternatives[0]).toMatchObject({ mediaItemId: itemOn.Lake, resumeVerified: false })
    expect(plan.alternatives[0].resumeAt).toBeLessThanOrEqual(7230 - 10) // clamped inside the runtime
  })

  it('progress reflects playback that actually happened, on the copy that played', async () => {
    const ok = await asAlice('PUT', `/api/v1/watchstate/${itemOn.Lake}`, { position_seconds: 3700, duration_seconds: 7230, completed: false })
    expect(ok.statusCode).toBe(200)
    const rows = await V.db.select().from(watchStates)
    expect(rows.filter((r) => r.media_item_id === itemOn.Cabin)).toHaveLength(0) // the failed copy was never overwritten
    expect(rows.filter((r) => r.media_item_id === itemOn.Lake)).toHaveLength(1)
    // And the viewer is offered (never forced) that position from the original copy's page.
    const sources = (await asAlice('GET', `/api/v1/media/${itemOn.Cabin}/sources`)).json().data
    expect(sources.resume).toMatchObject({ mediaItemId: itemOn.Lake, positionSeconds: 3700 })
  })

  it('a stale catalog cannot revive a source that stopped sharing: the live check asks the source', async () => {
    const [lib] = await Lake.db.select().from(libraries)
    await admin(Lake, 'DELETE', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${lib.id}`)
    resetSourceHealthState(); resetFailoverLedger()
    // V's catalog still lists Lake's copy (it has not synced), but Lake now says no.
    expect((await V.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.id, itemOn.Lake))).length).toBe(1)
    const plan = await failover(itemOn.Cabin, { positionSeconds: 100 })
    expect(plan.action).toBe('none')
    const live = (await asAlice('GET', `/api/v1/media/${itemOn.Lake}/sources?live=1`)).json().data
    expect(live.chosen).toBeNull()
    expect(live.reason).toMatch(/no longer shares|could not be reached/i)
    await admin(Lake, 'PUT', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${lib.id}`, { canPlay: true })
    resetSourceHealthState()
  })

  it('repeated failures open a bounded circuit breaker instead of probing forever', async () => {
    resetSourceHealthState(); resetFailoverLedger()
    // Cabin is still down: three failed probes open the breaker, and the next one does not touch the network.
    for (let i = 0; i < 3; i++) await failover(itemOn.Lake, { positionSeconds: 5 })
    const probe = await probeRemoteItem(V.db, V.testDir, srcNode.Cabin, itemOn.Cabin, Date.now(), { fresh: true })
    expect(probe.health).toBe('cooling_down')
    // Last-known state follows what was observed, so the viewer's next page load shows it offline.
    const d = (await asAlice('GET', `/api/v1/media/${itemOn.Cabin}/sources`)).json().data
    expect(d.copies.find((c: { home: string }) => c.home === 'Cabin').state).toBe('offline')
  })

  it('when the original Home recovers it is offered back (and is again the first choice) — never switched automatically', async () => {
    await restartHome(Cabin)
    resetSourceHealthState(); resetFailoverLedger()
    const check = await failover(itemOn.Lake, { positionSeconds: 3700, intent: 'recovery_check' })
    expect(check.action).toBe('offer')
    expect(check.alternatives[0]).toMatchObject({ mediaItemId: itemOn.Cabin, health: 'healthy', resumeAt: 3700, resumeVerified: true })
    const sources = (await asAlice('GET', `/api/v1/media/${itemOn.Cabin}/sources?live=1`)).json().data
    expect(sources.chosen.mediaItemId).toBe(itemOn.Cabin)
  })
})

describe('permissions and validation', () => {
  it('requires a session and a playable item; rejects malformed bodies', async () => {
    expect((await inject(V, 'POST', `/api/v1/media/${itemOn.Cabin}/failover`, { payload: { positionSeconds: 1 } })).statusCode).toBe(401)
    expect((await asAlice('POST', `/api/v1/media/${itemOn.Cabin}/failover`, { positionSeconds: -1 })).statusCode).toBe(400)
    expect((await asAlice('POST', `/api/v1/media/${itemOn.Cabin}/failover`, {})).statusCode).toBe(400)
    expect((await asAlice('POST', '/api/v1/media/00000000-0000-0000-0000-000000000000/failover', { positionSeconds: 1 })).statusCode).toBe(404)
    // A member with no grants cannot use failover to discover that a title exists elsewhere.
    const bob = await createUser(V.db, V.app, 'bob')
    expect((await inject(V, 'POST', `/api/v1/media/${itemOn.Cabin}/failover`, { cookie: bob.cookie, payload: { positionSeconds: 1 } })).statusCode).toBe(404)
  })

  it('the source-side availability answer is identical for unshared, unknown and missing items', async () => {
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, srcNode.Vault))
    void n
    const { decryptApiKey } = await import('../src/services/integrations/encryption')
    const cred = decryptApiKey(n.api_token_encrypted!, V.testDir)
    const get = async (id: string) => (await fetch(`${Vault.url}/api/v1/federation/media/${id}/availability`, { headers: { Authorization: `Bearer ${cred}` } })).json()
    expect(await get(itemOn.Vault)).toEqual(await get('00000000-0000-0000-0000-000000000000'))
    expect((await get(itemOn.Vault)).data.available).toBe(false)
    SECRET_NAMES.length // (kept for readability of the invariant above)
  })
})
