import { useCallback, useEffect, useId, useState } from 'react'
import { getSharing, shareLibrary, unshareLibrary, type SharingInfo, type SharingLibrary } from '../../api/nodes'

type Level = 'none' | 'view' | 'play'
const levelOf = (l: SharingLibrary): Level => (!l.shared ? 'none' : l.canPlay ? 'play' : 'view')

const ACTION_LABEL: Record<string, string> = {
  sharing_grant_added: 'Library shared',
  sharing_grant_changed: 'Access changed',
  sharing_grant_removed: 'Library no longer shared',
  sharing_access_denied: 'Blocked a request for a library that is not shared',
}

/**
 * Source-side sharing for one Trusted Home. Trust and media access are separate decisions:
 * a newly connected Home sees nothing until a library is shared here.
 */
export function SharingPanel({ nodeId, nodeName }: { nodeId: string; nodeName: string }) {
  const [info, setInfo] = useState<SharingInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const headingId = useId()

  const load = useCallback(async () => {
    const res = await getSharing(nodeId)
    if (res.ok) { setInfo(res.data); setError(null) } else setError('Could not load sharing settings.')
  }, [nodeId])
  useEffect(() => { void load() }, [load])

  async function change(lib: SharingLibrary, level: Level) {
    setBusy(lib.id); setError(null); setNotice(null)
    const res = level === 'none' ? await unshareLibrary(nodeId, lib.id) : await shareLibrary(nodeId, lib.id, level === 'play')
    setBusy(null)
    if (!res.ok) { setError('Could not change sharing. Try again.'); return }
    setNotice(level === 'none'
      ? `"${lib.name}" is no longer shared. ${nodeName} is denied immediately and drops its copy of the listing the next time it syncs.`
      : `"${lib.name}" is shared with ${nodeName}.`)
    await load()
  }

  if (!info) return <div role="status" style={{ fontSize: 12, color: 'var(--ink-4)' }}>{error ?? 'Loading sharing…'}</div>
  if (info.mode !== 'scoped') {
    return (
      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
        {info.mode === 'legacy'
          ? 'This Home was connected with a Home-wide token, which cannot be limited per library. To share only selected libraries, reconnect it with an invitation and then revoke the Home-wide token.'
          : 'This Home decides what it shares with you.'}
      </div>
    )
  }
  const shared = info.libraries.filter((l) => l.shared).length

  return (
    <section aria-labelledby={headingId} data-testid="sharing-panel" style={{ display: 'grid', gap: 10 }}>
      <h4 id={headingId} style={{ margin: 0, fontSize: 14 }}>Shared with {nodeName}</h4>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-3)' }}>
        Connecting a Home does not share anything. {shared === 0 ? `${nodeName} currently sees none of your libraries.` : `${nodeName} sees ${shared} of ${info.libraries.length} libraries.`}
      </p>
      {info.libraries.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>This Home has no libraries to share.</div>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {info.libraries.map((lib) => (
          <li key={lib.id} className="surface" style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 10 }}>
            <label htmlFor={`share-${lib.id}`} style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 600, color: 'var(--ink-1)' }}>{lib.name}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-4)' }}> · {lib.itemCount} items</span>
            </label>
            <select id={`share-${lib.id}`} value={levelOf(lib)} disabled={busy === lib.id} onChange={(e) => void change(lib, e.target.value as Level)}>
              <option value="none">Not shared</option>
              <option value="view">Browse only</option>
              <option value="play">Browse and play</option>
            </select>
          </li>
        ))}
      </ul>
      {info.effective && (
        <details>
          <summary style={{ fontSize: 12, cursor: 'pointer' }}>What this means</summary>
          <ul style={{ fontSize: 12, color: 'var(--ink-3)', margin: '6px 0 0', paddingLeft: 18 }}>
            <li><strong>Browse only:</strong> titles, descriptions and artwork. No playback.</li>
            <li><strong>Browse and play:</strong> also streaming{' '}and watch progress (when progress sync is on for both Homes).</li>
            <li>Removing access stops new requests immediately. Helix cannot erase what a Home already received; it removes its listing when it next syncs.</li>
          </ul>
        </details>
      )}
      <div aria-live="polite" style={{ fontSize: 12, color: 'var(--ink-3)' }}>{notice}</div>
      {error && <div role="alert" style={{ fontSize: 12, color: 'var(--bad)' }}>{error}</div>}
      {info.recentActivity.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)' }}>Recent sharing activity</div>
          <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, fontSize: 12, color: 'var(--ink-4)' }}>
            {info.recentActivity.map((a, i) => (
              <li key={i}>{new Date(a.at).toLocaleString()} — {ACTION_LABEL[a.action] ?? a.action}{a.libraryName ? ` (${a.libraryName})` : ''}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
