import { NotApplied, registerAction, type PreviewBody, type PreviewResult } from './actions'
import { hashOf } from './text'
import type { AdminContext, FactValue } from './types'
import {
  acknowledgeReinstatement, approveRotation, executeImport, loadGeneration, pinTrustRoot, previewImport, previewPinTrustRoot, readEntry,
  rollbackTo, setEnabled, stageImport, type BridgeCtx,
} from '../cultural/bridge'
import { readBridge, stateJson } from '../cultural/store'
import { pendingAcknowledgements } from '../cultural/contract'
import { activeCulturalView } from '../cultural/bridge'
import { decide, effectiveMappings, indexView, itemFamily, itemRef, listMappings, propose, removeDecision, resolveWork, workFamily } from '../cultural/mapping'

/**
 * Wave XI-A Cultural Bridge actions. Every change to cultural state goes through the Wave IX preview → approve →
 * execute contract: the administrator approves the exact hash of what was shown, execution re-verifies against the
 * live state, and a changed package, state or trust root makes the approval stale. None of these actions is
 * schedulable, none reaches the network, and none touches media, accounts or playback.
 */
export const bridgeCtx = (ctx: AdminContext): BridgeCtx => ({ db: ctx.db, dataDir: ctx.dataDir, now: ctx.now })
const TOUCHES = ['cultural.state', 'cultural.anchor', 'cultural.packages']

function body(p: Omit<PreviewBody, 'sideEffects' | 'resourceCost' | 'recovery' | 'irreversible'> & Partial<PreviewBody>): PreviewBody {
  return { sideEffects: [], resourceCost: 'Small: local files and one database transaction', recovery: [], irreversible: false, ...p }
}
const entryTarget = (raw: unknown) => {
  const e = (raw as { entry?: unknown } | null)?.entry
  return typeof e === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(e)
    ? { ok: true as const, targetId: `cultural-inbox:${e}`, target: { entry: e } }
    : { ok: false as const, message: 'Name a package or trust root in the cultural inbox folder' }
}

export function registerCulturalActions(): void {
  registerAction<{ enabled: boolean }>({
    id: 'cultural.set_enabled', version: 1, title: 'Turn the Cultural Bridge on or off', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.state'],
    parseTarget: (raw) => {
      const e = (raw as { enabled?: unknown } | null)?.enabled
      return typeof e === 'boolean' ? { ok: true, targetId: `cultural-bridge:${e ? 'on' : 'off'}`, target: { enabled: e } } : { ok: false, message: 'enabled must be true or false' }
    },
    preview: (ctx, t): PreviewResult => {
      const row = readBridge(ctx.db)
      if (row.enabled === t.enabled) return { refuse: { code: 'no_change', message: t.enabled ? 'The Cultural Bridge is already on' : 'The Cultural Bridge is already off' } }
      return body({
        effects: t.enabled
          ? ['The Cultural Bridge is turned on. Nothing is imported until you pin a trust root and import a package from the local inbox folder.']
          : ['The Cultural Bridge is turned off. Cultural content is withheld everywhere; trust, revocation obligations and imported generations are kept.'],
        sideEffects: ['Ordinary Helix functionality is unaffected either way'],
        recovery: ['Turn it back with the same action'],
        fingerprint: hashOf({ enabled: row.enabled }), affected: [{ bridge: t.enabled ? 'on' : 'off' }], affectedCount: 1,
      })
    },
    run: async (ctx, t) => { setEnabled(bridgeCtx(ctx), t.enabled); return { enabled: t.enabled } },
    verify: async (ctx, t) => ({ ok: readBridge(ctx.db).enabled === t.enabled, detail: { enabled: readBridge(ctx.db).enabled } }),
    recover: async (ctx, t) => (readBridge(ctx.db).enabled === t.enabled ? 'applied' : 'not_applied'),
  })

  registerAction<{ entry: string }>({
    id: 'cultural.pin_trust_root', version: 1, title: 'Pin the cultural trust root', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.state'],
    parseTarget: entryTarget,
    preview: (ctx, t): PreviewResult => {
      const p = previewPinTrustRoot(bridgeCtx(ctx), t.entry)
      if ('refuse' in p) return p
      return body({
        effects: [`Pins publisher ${p.trustRoot.publisherId} and package stream ${p.trustRoot.packageId}. Only packages signed by these keys can be imported.`, 'There is no trust on first use: compare every full fingerprint below with the publisher out of band before approving.'],
        sideEffects: [`Trust root environment: ${p.trustRoot.environment}`],
        recovery: ['A pinned trust root is not replaced by this action. New keys arrive only as rotation proposals you approve by fingerprint.'],
        irreversible: true,
        fingerprint: p.trustSha256,
        affected: p.trustRoot.keys.map((k) => ({ keyId: k.keyId, fingerprint: k.fingerprint, status: k.status, validFromGeneration: k.validFromGeneration })), affectedCount: p.trustRoot.keys.length,
      })
    },
    run: async (ctx, t, h) => {
      const p = previewPinTrustRoot(bridgeCtx(ctx), t.entry)
      if ('refuse' in p) throw new NotApplied(p.refuse.code)
      if (p.trustSha256 !== h.approved.fingerprint) throw new NotApplied('trust_root_changed')
      pinTrustRoot(bridgeCtx(ctx), p, h.actorUserId)
      return { publisherId: p.trustRoot.publisherId, packageId: p.trustRoot.packageId, keys: p.trustRoot.keys.length }
    },
    verify: async (ctx, _t, o) => { const r = readBridge(ctx.db); return { ok: !!r.trustRoot && r.trustRoot.packageId === o.packageId, detail: { pinned: !!r.trustRoot } } },
    recover: async (ctx) => (readBridge(ctx.db).trustRoot ? 'applied' : 'not_applied'),
  })

  registerAction<{ entry: string }>({
    id: 'cultural.import_package', version: 1, title: 'Import a cultural package', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: TOUCHES, lockGroup: 'cultural.state',
    parseTarget: entryTarget,
    preview: (ctx, t): PreviewResult => {
      const c = bridgeCtx(ctx)
      const files = readEntry(c, t.entry)
      const p = 'refuse' in files ? files : previewImport(c, t.entry, null, files)
      if ('refuse' in p) return p
      stageImport(c, files as Map<string, Uint8Array>, p.fingerprint)
      const s = p.summary
      const effects = [
        `Verifies and activates generation ${s.generation} of package stream ${s.packageId} (manifest ${s.manifestSha256}).`,
        `Signed by ${s.keyId} (${s.keyFingerprint}); published ${s.publishedAt}${s.expiresAt ? `, expires ${s.expiresAt}` : ''}.`,
        `${s.newRevocations} new revocation(s) and ${s.newReinstatements} new reinstatement(s) join the durable ledger.`,
      ]
      if (s.skippedGenerations > 0) effects.push(`${s.skippedGenerations} generation(s) were skipped; the cumulative ledger still applies every revocation.`)
      if (s.reinstatementsNeedingAck > 0) effects.push(`${s.reinstatementsNeedingAck} reinstatement(s) stay withheld until you acknowledge each one.`)
      return body({
        effects,
        sideEffects: [`Profile: ${s.profile}. Attribution shown with the data: ${s.attribution}`, `${s.strippedByRights} field(s) are withheld by the rights policy`, 'No URL in the package is fetched and nothing in it is executed'],
        recovery: ['Roll back to a retained generation; the revocation ledger is never rolled back'],
        fingerprint: p.fingerprint,
        affected: [{ generation: s.generation, manifestSha256: s.manifestSha256, keyFingerprint: s.keyFingerprint }], affectedCount: 1,
        info: Object.fromEntries(Object.entries(s.records).map(([k, v]) => [`records.${k}`, v])) as Record<string, FactValue>,
      })
    },
    run: async (ctx, t, h) => {
      const r = executeImport(bridgeCtx(ctx), t.entry, h.approved.fingerprint, h.actorUserId)
      if (!r.ok) throw new NotApplied(r.code)
      return { generation: r.generation, manifestSha256: r.manifestSha256, anchor: r.anchor }
    },
    verify: async (ctx, _t, o) => {
      const s = readBridge(ctx.db).state
      const ok = !!s && s.seen[String(o.generation)] === o.manifestSha256 && s.activeGeneration === o.generation
      return { ok, detail: { activeGeneration: s?.activeGeneration ?? 0, anchor: o.anchor ?? null } }
    },
    // A crash between the state commit and the anchor is completed at start-up (bridge.reconcileAtStartup).
    recover: async () => 'unknown',
  })

  registerAction<{ reinstatementId: string }>({
    id: 'cultural.acknowledge_reinstatement', version: 1, title: 'Acknowledge a cultural reinstatement', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.state'], lockGroup: 'cultural.state',
    confirmPhrase: 'ACKNOWLEDGE REINSTATEMENT',
    parseTarget: (raw) => {
      const id = (raw as { reinstatementId?: unknown } | null)?.reinstatementId
      return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) ? { ok: true, targetId: `cultural-reinstatement:${id}`, target: { reinstatementId: id } } : { ok: false, message: 'A reinstatement id is required' }
    },
    preview: (ctx, t): PreviewResult => {
      const row = readBridge(ctx.db)
      if (!row.enabled || !row.state) return { refuse: { code: 'bridge_disabled', message: 'The Cultural Bridge is off or has no state' } }
      const p = pendingAcknowledgements(row.state).find((x) => x.reinstatementId === t.reinstatementId)
      if (!p) return { refuse: { code: 'not_pending', message: 'That reinstatement is not waiting for an acknowledgement' } }
      return body({
        effects: [`The publisher reinstated a ${p.subjectKind} it had withdrawn for reason ${p.reasonClass}. After this acknowledgement it may be shown again.`],
        sideEffects: ['Reinstatements are never automatic for LEGAL, RIGHTS and SUPPRESSION revocations'],
        recovery: ['Only a later revocation from the publisher withdraws it again'],
        irreversible: true,
        fingerprint: hashOf({ state: stateJson(row.state) }),
        affected: [{ reinstatementId: p.reinstatementId, revocationId: p.revocationId, reasonClass: p.reasonClass, subjectKind: p.subjectKind, subjectId: p.subjectId }], affectedCount: 1,
      })
    },
    run: async (ctx, t) => { acknowledgeReinstatement(bridgeCtx(ctx), t.reinstatementId); return { reinstatementId: t.reinstatementId } },
    verify: async (ctx, t) => { const s = readBridge(ctx.db).state; return { ok: !!s?.ledger.acknowledged[t.reinstatementId], detail: { acknowledged: !!s?.ledger.acknowledged[t.reinstatementId] } } },
    recover: async (ctx, t) => (readBridge(ctx.db).state?.ledger.acknowledged[t.reinstatementId] ? 'applied' : 'not_applied'),
  })

  registerAction<{ fingerprint: string }>({
    id: 'cultural.approve_key_rotation', version: 1, title: 'Trust a new cultural signing key', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.state'], lockGroup: 'cultural.state',
    confirmPhrase: 'TRUST NEW KEY',
    parseTarget: (raw) => {
      const f = (raw as { fingerprint?: unknown } | null)?.fingerprint
      return typeof f === 'string' && /^sha256:[0-9a-f]{64}$/.test(f) ? { ok: true, targetId: `cultural-key:${f.slice(7, 23)}`, target: { fingerprint: f } } : { ok: false, message: 'Type the FULL fingerprint you verified with the publisher (sha256:…64 hex)' }
    },
    preview: (ctx, t): PreviewResult => {
      const row = readBridge(ctx.db)
      const rp = row.rotationProposal
      if (!row.enabled || !row.trustRoot || !rp) return { refuse: { code: 'no_proposal', message: 'There is no key rotation proposal' } }
      if (rp.toFingerprint !== t.fingerprint) return { refuse: { code: 'TRUST_ROOT_FINGERPRINT_MISMATCH', message: 'The fingerprint you typed does not match the proposed key' } }
      return body({
        effects: [`Key ${rp.toKeyId} becomes trusted for generation ${rp.generation} onwards. It was endorsed by the pinned key ${rp.fromKeyId}.`],
        sideEffects: ['Existing keys stay as they are; the revocation ledger is unchanged'],
        recovery: ['Removing a trusted key is not offered here'],
        irreversible: true,
        fingerprint: hashOf({ trust: row.trustRoot, rp }),
        affected: [{ keyId: rp.toKeyId, fingerprint: rp.toFingerprint, endorsedBy: rp.fromKeyId, generation: rp.generation }], affectedCount: 1,
      })
    },
    run: async (ctx, t) => { approveRotation(bridgeCtx(ctx), t.fingerprint); return { fingerprint: t.fingerprint } },
    verify: async (ctx, t) => { const tr = readBridge(ctx.db).trustRoot; return { ok: !!tr?.keys.some((k) => k.fingerprint === t.fingerprint), detail: { keys: tr?.keys.length ?? 0 } } },
    recover: async (ctx, t) => (readBridge(ctx.db).trustRoot?.keys.some((k) => k.fingerprint === t.fingerprint) ? 'applied' : 'not_applied'),
  })

  registerAction<{ generation: number }>({
    id: 'cultural.rollback', version: 1, title: 'Roll the Cultural Bridge back to a retained generation', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.state'], lockGroup: 'cultural.state',
    parseTarget: (raw) => {
      const g = (raw as { generation?: unknown } | null)?.generation
      return typeof g === 'number' && Number.isSafeInteger(g) && g >= 1 ? { ok: true, targetId: `cultural-generation:${g}`, target: { generation: g } } : { ok: false, message: 'A generation number is required' }
    },
    preview: (ctx, t): PreviewResult => {
      const row = readBridge(ctx.db)
      if (!row.enabled || !row.state) return { refuse: { code: 'bridge_disabled', message: 'The Cultural Bridge is off or has no state' } }
      if (row.state.activeGeneration === t.generation) return { refuse: { code: 'no_change', message: 'That generation is already active' } }
      if (!row.state.retained.includes(t.generation) || !loadGeneration(bridgeCtx(ctx), t.generation)) return { refuse: { code: 'ROLLBACK_NOT_RETAINED', message: 'That generation is not retained intact' } }
      return body({
        effects: [`Generation ${t.generation} becomes active again (from ${row.state.activeGeneration}).`, 'Every revocation already received still applies: a rollback never brings revoked content back.'],
        recovery: ['Roll forward with the same action'],
        fingerprint: hashOf({ state: stateJson(row.state) }),
        affected: [{ from: row.state.activeGeneration, to: t.generation }], affectedCount: 1,
      })
    },
    run: async (ctx, t) => { rollbackTo(bridgeCtx(ctx), t.generation); return { generation: t.generation } },
    verify: async (ctx, t) => ({ ok: readBridge(ctx.db).state?.activeGeneration === t.generation, detail: { activeGeneration: readBridge(ctx.db).state?.activeGeneration ?? 0 } }),
    recover: async (ctx, t) => (readBridge(ctx.db).state?.activeGeneration === t.generation ? 'applied' : 'not_applied'),
  })

  // ---- Wave XI-B identity decisions: an administrator links a cultural work to a catalogue entry, or rejects a proposal ----
  const pairTarget = (raw: unknown) => {
    const r = raw as { workId?: unknown; mediaItemId?: unknown } | null
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    return typeof r?.workId === 'string' && uuid.test(r.workId) && typeof r.mediaItemId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.mediaItemId)
      ? { ok: true as const, targetId: `cultural-mapping:${r.workId}:${r.mediaItemId}`, target: { workId: r.workId, mediaItemId: r.mediaItemId } }
      : { ok: false as const, message: 'A cultural work id and a catalogue item id are required' }
  }
  const pairState = (ctx: AdminContext, t: { workId: string; mediaItemId: string }) =>
    hashOf({ item: listMappings(ctx.db, { mediaItemId: t.mediaItemId }).map((m) => [m.workId, m.decision]), work: listMappings(ctx.db, { workId: t.workId }).map((m) => [m.mediaItemId, m.decision]) })

  registerAction<{ workId: string; mediaItemId: string }>({
    id: 'cultural.confirm_mapping', version: 1, title: 'Link a catalogue title to a cultural work', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.mappings'], lockGroup: 'cultural.mappings',
    parseTarget: pairTarget,
    preview: (ctx, t): PreviewResult => {
      const a = activeCulturalView(bridgeCtx(ctx))
      if (!a.view) return { refuse: { code: 'culture_unavailable', message: 'Cultural content is off or withheld, so nothing can be linked now' } }
      const ix = indexView(a.view)
      const item = itemRef(ctx.db, t.mediaItemId)
      if (!item) return { refuse: { code: 'item_missing', message: 'That catalogue entry does not exist' } }
      const fam = itemFamily(item.kind)
      if (!fam) return { refuse: { code: 'item_not_mappable', message: 'Only films and series link to cultural works; seasons and episodes link through their show' } }
      const r = resolveWork(ix, t.workId)
      if (!r) return { refuse: { code: 'work_unavailable', message: 'That work is not in the active package, or it was revoked or is withheld' } }
      if (r.redirectedFrom) return { refuse: { code: 'work_redirected', message: `That work was merged into ${r.workId}; link to that work instead` } }
      const w = ix.works.get(r.workId)!
      if (workFamily(w) !== fam) return { refuse: { code: 'kind_mismatch', message: `A ${item.kind} cannot be linked to a ${(w.workType as { format: string }).format}` } }
      const other = effectiveMappings(ctx.db, ix).filter((m) => m.mediaItemId === t.mediaItemId && m.effectiveWorkId && m.effectiveWorkId !== r.workId)
      if (other.length) return { refuse: { code: 'item_already_linked', message: 'That catalogue entry is already linked to another work; remove that link first' } }
      const cand = propose(ix, item).candidates.find((c) => c.workId === r.workId)
      const concerns = cand ? cand.concerns : ['no_title_evidence']
      return body({
        effects: [`Links "${item.title}"${item.year ? ` (${item.year})` : ''} to the cultural work "${w.title as string}"${typeof w.year === 'number' ? ` (${w.year})` : ''}.`,
          'Members who can already see this title may see public cultural information about the work. Nobody gains access to anything.'],
        sideEffects: [cand ? `Title evidence: ${cand.signals.join(', ')}${cand.yearDelta !== null ? `; year difference ${cand.yearDelta}` : ''}` : 'There is no title evidence for this link: confirm it only from a trusted source',
          ...(concerns.length ? [`Check before approving: ${concerns.join(', ').replace(/_/g, ' ')}`] : []), 'Playback, downloads and which copies count as the same title are unchanged'],
        recovery: ['Remove the link with the matching action at any time'],
        fingerprint: hashOf({ pair: pairState(ctx, t), work: canonicalWork(w), item }),
        affected: [{ work: w.title as string, workId: r.workId, title: item.title, mediaItemId: item.id }], affectedCount: 1,
      })
    },
    run: async (ctx, t, h) => {
      const item = itemRef(ctx.db, t.mediaItemId)
      decide(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId, decision: 'confirmed', by: h.actorUserId, at: ctx.now().toISOString(), evidence: { basis: 'administrator', title: item?.title ?? null, year: item?.year ?? null } })
      return { workId: t.workId, mediaItemId: t.mediaItemId }
    },
    verify: async (ctx, t) => { const m = listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId })[0]; return { ok: m?.decision === 'confirmed', detail: { decision: m?.decision ?? null } } },
    recover: async (ctx, t) => (listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId })[0]?.decision === 'confirmed' ? 'applied' : 'not_applied'),
  })

  registerAction<{ workId: string; mediaItemId: string }>({
    id: 'cultural.reject_mapping', version: 1, title: 'Reject a proposed cultural link', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.mappings'], lockGroup: 'cultural.mappings',
    parseTarget: pairTarget,
    preview: (ctx, t): PreviewResult => {
      const item = itemRef(ctx.db, t.mediaItemId)
      if (!item) return { refuse: { code: 'item_missing', message: 'That catalogue entry does not exist' } }
      return body({ effects: [`Records that "${item.title}" is NOT the cultural work ${t.workId}; it is no longer proposed.`], recovery: ['Remove the decision to have it proposed again'],
        fingerprint: hashOf({ pair: pairState(ctx, t) }), affected: [{ title: item.title, mediaItemId: item.id, workId: t.workId }], affectedCount: 1 })
    },
    run: async (ctx, t, h) => { decide(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId, decision: 'rejected', by: h.actorUserId, at: ctx.now().toISOString(), evidence: { basis: 'administrator' } }); return { workId: t.workId } },
    verify: async (ctx, t) => ({ ok: listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId })[0]?.decision === 'rejected', detail: {} }),
    recover: async (ctx, t) => (listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId })[0]?.decision === 'rejected' ? 'applied' : 'not_applied'),
  })

  registerAction<{ workId: string; mediaItemId: string }>({
    id: 'cultural.remove_mapping', version: 1, title: 'Remove a cultural link decision', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['cultural.mappings'], lockGroup: 'cultural.mappings',
    parseTarget: pairTarget,
    preview: (ctx, t): PreviewResult => {
      const m = listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId })[0]
      if (!m) return { refuse: { code: 'no_decision', message: 'There is no decision for that pair' } }
      return body({ effects: [`Removes the ${m.decision} decision between work ${t.workId} and catalogue entry ${t.mediaItemId}.`], recovery: ['Decide again with the confirm or reject action'],
        fingerprint: hashOf({ pair: pairState(ctx, t) }), affected: [{ workId: t.workId, mediaItemId: t.mediaItemId, decision: m.decision }], affectedCount: 1 })
    },
    run: async (ctx, t) => ({ removed: removeDecision(ctx.db, t.workId, t.mediaItemId) }),
    verify: async (ctx, t) => ({ ok: listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId }).length === 0, detail: {} }),
    recover: async (ctx, t) => (listMappings(ctx.db, { workId: t.workId, mediaItemId: t.mediaItemId }).length === 0 ? 'applied' : 'not_applied'),
  })
}

const canonicalWork = (w: Record<string, unknown>) => hashOf(w)
