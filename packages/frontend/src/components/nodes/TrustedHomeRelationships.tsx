import { useCallback, useEffect, useState } from 'react'
import { SharingPanel } from './SharingPanel'
import { rotateCredential, listPendingRevocations, retryPendingRevocation, type PendingRevocation, type CredentialState, revokeRelationship, type InviteSummary, type NodeRecord } from '../../api/nodes'

/** Calm, plain-language state for an invitation. */
export function inviteStatusView(inv: Pick<InviteSummary, 'status' | 'used_by_home_name'>): { label: string; tone: 'accent' | 'ok' | 'ghost' | 'bad'; hint: string } {
  switch (inv.status) {
    case 'pending':
      return { label: 'Pending', tone: 'accent', hint: 'Waiting for the other Home to accept. It can be used once.' }
    case 'accepted':
      return { label: 'Accepted', tone: 'ok', hint: `${inv.used_by_home_name ?? 'A Home'} connected with this invite. Manage the connection under Connected Homes — revoking or expiry of an accepted invite does not disconnect it.` }
    case 'expired':
      return { label: 'Expired', tone: 'ghost', hint: 'This invite can no longer be accepted. Create a new one.' }
    case 'revoked':
      return { label: 'Revoked', tone: 'bad', hint: 'This invite was revoked and can no longer be accepted.' }
  }
}

/** Human state of an inbound relationship (a Home that connected to this one with an invitation). */
export function relationshipView(state: NodeRecord['relationshipState'], status: NodeRecord['status']): { label: string; tone: 'ok' | 'accent' | 'ghost' | 'bad' } {
  if (state === 'revoked') return { label: 'Connection revoked', tone: 'bad' }
  if (state === 'awaiting_first_use') return { label: 'Connection established — not used yet', tone: 'accent' }
  if (status === 'offline' || status === 'error') return { label: 'Connection unavailable', tone: 'ghost' }
  return { label: 'Connection established', tone: 'ok' }
}

const TONE: Record<string, string> = { ok: 'var(--ok)', accent: 'var(--accent)', ghost: 'var(--ink-3)', bad: 'var(--bad)' }

/**
 * A Home that connected to this Home with an invitation. It reads this Home's catalog with its
 * own credential; revoking ends that credential immediately and does not delete any media.
 */
export function ConnectedHomeRow({ node, onChanged }: { node: NodeRecord; onChanged: (node: NodeRecord) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sharingOpen, setSharingOpen] = useState(false)
  const view = relationshipView(node.relationshipState, node.status)
  const revoked = node.relationshipState === 'revoked'

  async function handleRevoke() {
    if (!confirm(
      `Revoke the connection with "${node.name}"?\n\n` +
      '• It stops being able to browse your catalog, play your media or send progress, immediately.\n' +
      '• Nothing is deleted from your Home. It can reconnect only with a new invitation.\n' +
      '• Its saved copy of your catalog on its own Home is not removed by this.',
    )) return
    setBusy(true)
    setError(null)
    const res = await revokeRelationship(node.id)
    setBusy(false)
    if (res.ok) onChanged({ ...node, relationshipState: 'revoked', status: 'offline' })
    else setError('Could not revoke the connection. Try again.')
  }

  return (
    <div className="surface" style={{ padding: '12px 14px', display: 'grid', gap: 10 }} data-testid="connected-home-row">
     <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, color: 'var(--ink-1)' }}>{node.name}</div>
        <div style={{ fontSize: 12, color: TONE[view.tone] }}>{view.label}</div>
        <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>
          Connected to your Home with an invitation. {revoked ? 'It can no longer reach your Home.' : 'Trust is established; it only sees the libraries you share below.'}
        </div>
        {error && <div role="alert" style={{ fontSize: 12, color: 'var(--bad)' }}>{error}</div>}
      </div>
      {!revoked && (
        <button className="btn btn-ghost btn-sm" aria-expanded={sharingOpen} onClick={() => setSharingOpen((o) => !o)}>
          {sharingOpen ? 'Hide sharing' : 'Manage sharing'}
        </button>
      )}
      {!revoked && (
        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--bad)' }} onClick={handleRevoke} disabled={busy}>
          {busy ? '…' : 'Revoke connection'}
        </button>
      )}
     </div>
     <CredentialControls node={node} />
     {!revoked && sharingOpen && <SharingPanel nodeId={node.id} nodeName={node.name} />}
    </div>
  )
}

/** Plain-language credential state. Never shows secrets or addresses. */
export function credentialStateView(state: CredentialState | null | undefined): { label: string; tone: 'ok' | 'accent' | 'ghost' | 'bad'; hint: string } | null {
  switch (state) {
    case 'active': return { label: 'Connection credential active', tone: 'ok', hint: 'This connection uses its own credential.' }
    case 'rotation_in_progress': return { label: 'Credential rotation in progress', tone: 'accent', hint: 'The old credential keeps working until the new one is confirmed. Select Rotate credential to finish.' }
    case 'rotation_failed': return { label: 'Credential rotation failed', tone: 'bad', hint: 'The existing credential was not changed. Try again when the other Home is reachable.' }
    case 'revoked': return { label: 'Connection revoked', tone: 'bad', hint: 'This connection can no longer be used. A new invitation is needed.' }
    case 'credential_rejected': return { label: 'Credential rejected by the other Home', tone: 'bad', hint: 'The other Home no longer accepts this connection. It may have been revoked there; reconnect with a new invitation.' }
    case 'legacy': return { label: 'Legacy Home-wide token', tone: 'ghost', hint: 'Connected with a shared token. It cannot be rotated per Home or limited per library; reconnect with an invitation to upgrade.' }
    default: return null
  }
}

/** Credential state and the rotate action for a Home this Home connected to with an invitation. */
export function CredentialControls({ node, onChanged }: { node: NodeRecord; onChanged?: () => void }) {
  const view = credentialStateView(node.credentialState)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (!view) return null
  const canRotate = node.relationshipDirection === 'outbound' && node.credentialState !== 'revoked'

  async function rotate() {
    setBusy(true); setMessage(null)
    const res = await rotateCredential(node.id)
    setBusy(false)
    if (!res.ok) { setMessage('Could not rotate the credential. Nothing was changed.'); return }
    if (res.data.state === 'rotated') setMessage('Credential replaced. The old one no longer works.')
    else if (res.data.state === 'in_progress') setMessage('New credential issued but not confirmed yet. The old one still works. Try again shortly.')
    else setMessage(res.data.reason === 'source_unreachable' ? 'The other Home could not be reached. Nothing was changed.' : 'The other Home did not accept the rotation. Nothing was changed.')
    onChanged?.()
  }

  return (
    <div style={{ fontSize: 12, padding: '4px 14px 0' }} data-testid="credential-controls">
      <span style={{ color: TONE[view.tone], fontWeight: 600 }}>{view.label}</span>
      <span style={{ color: 'var(--ink-4)' }}> — {view.hint}</span>
      {canRotate && (
        <button className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={rotate} disabled={busy}>{busy ? '…' : 'Rotate credential'}</button>
      )}
      <div aria-live="polite" style={{ color: 'var(--ink-3)' }}>{message}</div>
    </div>
  )
}

/** Disconnects whose other Home could not be told yet. Never claims a revocation that is not confirmed. */
export function PendingRevocations() {
  const [rows, setRows] = useState<PendingRevocation[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const res = await listPendingRevocations()
    if (res.ok) setRows(res.data.filter((r) => r.state !== 'confirmed'))
  }, [])
  useEffect(() => { void load() }, [load])
  if (rows.length === 0) return null

  async function retry(id: string) {
    setBusy(id)
    await retryPendingRevocation(id)
    setBusy(null)
    await load()
  }

  return (
    <section className="surface" style={{ padding: '10px 14px', display: 'grid', gap: 6 }} aria-label="Disconnects awaiting confirmation" data-testid="pending-revocations">
      <div style={{ fontWeight: 600, color: 'var(--ink-1)' }}>Disconnects awaiting confirmation</div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {rows.map((r) => (
          <li key={r.id} style={{ fontSize: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ flex: 1 }}>
              <strong>{r.homeName}</strong>{' '}
              {r.state === 'abandoned'
                ? '— could not be reached after repeated attempts. Its connection credential may still be valid there; ask that Home\u2019s admin to revoke it.'
                : '— could not be reached yet. Its connection credential is not revoked there until Helix confirms; retrying automatically.'}
            </span>
            {r.state === 'pending' && (
              <button className="btn btn-ghost btn-sm" onClick={() => void retry(r.id)} disabled={busy === r.id}>Retry now</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
