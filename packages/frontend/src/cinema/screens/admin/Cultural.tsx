import { useCallback, useEffect, useState } from 'react'
import { Key } from '../../components/Key'
import { ActionFlow } from './ActionFlow'
import { getCulturalInbox, getCulturalMappings, getCulturalReview, getCulturalStatus, type CulturalBridgeStatus, type CulturalInboxEntry, type CulturalMappingView, type CulturalProposal } from '../../../api/cultural'

/**
 * Wave XI-A Cultural Bridge in Helix Control. Admin-only, read from the Home's own records: nothing is estimated and nothing is
 * fetched from Aravien. Every change (turn on or off, pin trust, import, acknowledge, trust a new key, roll back) opens the Wave IX
 * preview → approve → run dialog. No member-facing cultural screen exists in XI-A.
 */
const h1 = { font: '300 28px var(--font)', letterSpacing: '-.03em', margin: '0 0 6px' } as const
const lab = { fontSize: 10, margin: '26px 0 8px' } as const
const small = { minHeight: 30, height: 30, fontSize: 12 } as const
const cellS: React.CSSProperties = { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,.06)', font: '400 13px var(--mono)', overflow: 'hidden', textOverflow: 'ellipsis' }
const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const AVAIL: Record<string, string> = {
  DISABLED: 'Off. No cultural content is shown anywhere.',
  UNINITIALISED: 'No package has been imported yet.',
  AVAILABLE: 'Available from the active generation.',
  EXPIRED: 'The active package has expired, so its content is withheld until a newer one is imported.',
  RECONCILIATION_REQUIRED: 'Withheld: the revocation record could not be confirmed as current. Ordinary Helix is unaffected.',
  PROFILE_REFUSED: 'Withheld: development content is never shown by a Home running in production mode. Ordinary Helix is unaffected.',
}
type Flow = { actionId: string; target: unknown; title: string } | null

function Table({ head, rows, cols }: { head: string[]; rows: React.ReactNode[][]; cols: string }) {
  return <div role="table" tabIndex={0} aria-label={head.filter(Boolean).join(', ') || 'Table'} style={{ overflow: 'auto' }}>
    <div role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 600 }}>{head.map((h) => <span key={h} role="columnheader" className="t-label" style={{ ...cellS, fontSize: 10 }}>{h}</span>)}</div>
    {rows.map((r, i) => <div key={i} role="row" style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 600, alignItems: 'center' }}>{r.map((c, j) => <span key={j} role="cell" style={cellS}>{c}</span>)}</div>)}
  </div>
}

export function CulturalSection() {
  const [s, setS] = useState<CulturalBridgeStatus | null>(null)
  const [inbox, setInbox] = useState<CulturalInboxEntry[] | null>(null)
  const [err, setErr] = useState('')
  const [flow, setFlow] = useState<Flow>(null)
  const [links, setLinks] = useState<CulturalMappingView[] | null>(null)
  const [review, setReview] = useState<CulturalProposal[] | null>(null)
  const load = useCallback(async () => {
    const [a, b, m, r] = await Promise.all([getCulturalStatus(), getCulturalInbox(), getCulturalMappings(), getCulturalReview()])
    if (a.ok) { setS(a.data.bridge); setErr('') } else setErr(a.error ?? 'Could not read the Cultural Bridge.')
    if (b.ok) setInbox(b.data.entries)
    if (m.ok) setLinks(m.data.confirmed)
    if (r.ok) setReview(r.data.available ? r.data.proposals : [])
  }, [])
  useEffect(() => { void load() }, [load])
  const done = (changed: boolean) => { setFlow(null); if (changed) void load() }
  const av = s?.availability
  return <>
    <h1 style={h1}>Cultural Bridge</h1>
    <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, maxWidth: 720, margin: '0 0 14px' }}>
      Signed cultural packages imported from a folder on this Home. Helix never contacts Aravien, never sends it anything about this Home or its members, and never fetches addresses found in a package. A package only knows the revocations it carries; anything withdrawn after it was published is unknown here until a newer package is imported.
    </p>
    {err && <div role="alert" className="banner">{err}</div>}
    {!s ? <div className="muted">{err ? '' : 'Reading…'}</div> : <>
      <div className="t-label" style={lab}>STATE</div>
      <Table head={['ITEM', 'VALUE']} cols="230px 1fr" rows={[
        ['Bridge', s.enabled ? 'on' : 'off'],
        ['Environment', `${s.profile.label} · ${s.profile.reason}`],
        ['Availability', <span data-testid="cultural-availability">{av!.status} · {AVAIL[av!.status] ?? av!.reason}</span>],
        ...(av && (av.status === 'RECONCILIATION_REQUIRED' || av.status === 'PROFILE_REFUSED') ? [['Why', av.reason], ['To restore', av.restore]] : []),
        ['Active generation', s.activeGeneration === null ? 'none' : `${s.activeGeneration}${s.highestSeenGeneration !== null && s.highestSeenGeneration !== s.activeGeneration ? ` (newest seen ${s.highestSeenGeneration})` : ''}`],
        ['Verification', s.verification === 'verified' ? 'signature and files verified' : s.verification === 'unverifiable' ? 'retained files could not be verified' : 'nothing imported'],
        ['Last successful import', s.lastSuccessfulImport ? `${dt(s.lastSuccessfulImport.at)} · generation ${s.lastSuccessfulImport.generation ?? '—'}` : 'never'],
        ['Expiration', s.expiration ? (s.expiration.expiresAt ? `${dt(s.expiration.expiresAt)}${s.expiration.expired ? ' · EXPIRED' : ''}` : 'no expiry declared') : '—'],
        ['Revocations held', `${s.revocations.total} · reinstatements ${s.revocations.reinstatements}`],
        ['Content as of', av?.asOf ? dt(av.asOf) : '—'],
      ]} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        <Key onClick={() => setFlow({ actionId: 'cultural.set_enabled', target: { enabled: !s.enabled }, title: s.enabled ? 'Turn the Cultural Bridge off' : 'Turn the Cultural Bridge on' })}>{s.enabled ? 'Turn off…' : 'Turn on…'}</Key>
      </div>

      <div className="t-label" style={lab}>TRUST</div>
      {!s.trustRoot ? <div className="muted" style={{ fontSize: 14 }}>No trust root is pinned. Place one in the inbox folder and pin it below.</div>
        : <Table head={['KEY', 'FINGERPRINT', 'STATUS', 'GENERATIONS']} cols="210px 1fr 90px 120px" rows={s.trustRoot.keys.map((k) => [k.keyId, k.fingerprint, k.status, `${k.validFromGeneration}–${k.validToGeneration ?? ''}`])} />}
      {s.rotationProposal && <div role="status" className="banner" style={{ marginTop: 10 }}>
        Generation {s.rotationProposal.generation} is signed by a new key ({s.rotationProposal.toKeyId}), endorsed by {s.rotationProposal.fromKeyId}. It is not trusted until you confirm its fingerprint from a separate, trusted source.
        <div style={{ marginTop: 8 }}><Key style={small} onClick={() => setFlow({ actionId: 'cultural.approve_key_rotation', target: { fingerprint: s.rotationProposal!.toFingerprint }, title: 'Trust the new signing key' })}>Review the new key…</Key></div>
      </div>}

      {s.revocations.awaitingAcknowledgement.length > 0 && <>
        <div className="t-label" style={lab}>AWAITING ACKNOWLEDGEMENT</div>
        <Table head={['REINSTATEMENT', 'REASON', 'KIND', '']} cols="1fr 130px 110px 150px" rows={s.revocations.awaitingAcknowledgement.map((r) => [r.reinstatementId, r.reasonClass, r.subjectKind,
          <Key style={small} onClick={() => setFlow({ actionId: 'cultural.acknowledge_reinstatement', target: { reinstatementId: r.reinstatementId }, title: 'Acknowledge this reinstatement' })}>Acknowledge…</Key>])} />
      </>}

      <div className="t-label" style={lab}>RETAINED GENERATIONS</div>
      {s.retainedGenerations.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>None.</div>
        : <Table head={['GEN', 'PUBLISHED', 'IMPORTED', 'FILES', '']} cols="60px 1fr 1fr 110px 140px" rows={s.retainedGenerations.map((g) => [String(g.generation), dt(g.publishedAt), dt(g.importedAt), g.intact ? 'intact' : 'MISSING',
          g.generation === s.activeGeneration ? 'active' : <Key style={small} disabled={!g.intact} onClick={() => setFlow({ actionId: 'cultural.rollback', target: { generation: g.generation }, title: `Roll back to generation ${g.generation}` })}>Roll back…</Key>])} />}

      <div className="t-label" style={lab}>INBOX FOLDER</div>
      {inbox === null ? <div className="muted">Reading…</div> : inbox.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>The inbox folder is empty.</div>
        : <Table head={['ENTRY', 'KIND', '']} cols="1fr 110px 170px" rows={inbox.map((e) => [e.name, e.kind,
          e.kind === 'json' ? <Key style={small} disabled={!!s.trustRoot} onClick={() => setFlow({ actionId: 'cultural.pin_trust_root', target: { entry: e.name }, title: `Pin the trust root in ${e.name}` })}>Pin trust root…</Key>
            : e.kind === 'other' ? '—' : <Key style={small} onClick={() => setFlow({ actionId: 'cultural.import_package', target: { entry: e.name }, title: `Import ${e.name}` })}>Import…</Key>])} />}

      <div className="t-label" style={lab}>IDENTITY LINKS</div>
      <p className="muted" style={{ fontSize: 12, maxWidth: 720, margin: '0 0 8px' }}>A link says a catalogue title is a copy of a cultural work. Only you make one; titles and years only suggest. A link grants nobody access to anything, and a link to a work the publisher withdrew stays recorded but shows nothing.</p>
      {links === null ? <div className="muted">Reading…</div> : links.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>No titles are linked.</div>
        : <Table head={['TITLE', 'CULTURAL WORK', 'STATE', '']} cols="1fr 1fr 120px 130px" rows={links.map((m) => [m.title ?? m.mediaItemId, m.workTitle ?? m.workId, m.state,
          <Key style={small} onClick={() => setFlow({ actionId: 'cultural.remove_mapping', target: { workId: m.workId, mediaItemId: m.mediaItemId }, title: 'Remove this link' })}>Remove…</Key>])} />}
      <div className="t-label" style={lab}>PROPOSED LINKS TO REVIEW</div>
      {review === null ? <div className="muted">Reading…</div> : review.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>Nothing to review.</div>
        : <Table head={['TITLE', 'CANDIDATE WORK', 'WHY UNCERTAIN', '']} cols="1fr 1fr 1fr 230px" rows={review.flatMap((p) => p.candidates.map((c) => [`${p.title}${p.year ? ` (${p.year})` : ''}`, `${c.title}${c.year ? ` (${c.year})` : ''}`,
          c.concerns.length ? c.concerns.join(', ').replace(/_/g, ' ') : 'one plausible work',
          <span style={{ display: 'flex', gap: 6 }}><Key style={small} onClick={() => setFlow({ actionId: 'cultural.confirm_mapping', target: { workId: c.workId, mediaItemId: p.itemId }, title: `Link ${p.title} to ${c.title}` })}>Link…</Key>
            <Key variant="text" style={small} onClick={() => setFlow({ actionId: 'cultural.reject_mapping', target: { workId: c.workId, mediaItemId: p.itemId }, title: `Not ${c.title}` })}>Not this…</Key></span>]))} />}

      <div className="t-label" style={lab}>RECENT IMPORT FAILURES</div>
      {s.recentFailures.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>None recorded.</div>
        : <Table head={['WHEN', 'ENTRY', 'CODE']} cols="170px 1fr 1fr" rows={s.recentFailures.map((f) => [dt(f.at), f.entry, f.code ?? f.outcome])} />}
    </>}
    {flow && <ActionFlow {...flow} onClose={done} />}
  </>
}
