import { useState } from 'react'
import { SharingPanel } from './SharingPanel'
import { revokeRelationship, type InviteSummary, type NodeRecord } from '../../api/nodes'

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
     {!revoked && sharingOpen && <SharingPanel nodeId={node.id} nodeName={node.name} />}
    </div>
  )
}
