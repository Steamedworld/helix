import { useState } from 'react'
import { lookupPairing, decidePairing } from '../../api/devices'

/** Approve a TV that is showing a pairing code. Nothing is granted until the member explicitly approves. */
export function PairTvPanel({ onPaired }: { onPaired?: () => void }) {
  const [code, setCode] = useState('')
  const [found, setFound] = useState<{ deviceName: string } | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function check() {
    setStatus(null); setFound(null)
    const r = await lookupPairing(code.trim())
    if (r.ok) setFound({ deviceName: r.data.deviceName }); else setStatus('That code wasn’t found or has expired. Check the code on your TV.')
  }
  async function decide(decision: 'approve' | 'deny') {
    const r = await decidePairing(code.trim(), decision)
    setFound(null)
    if (r.ok) { setCode(''); setStatus(decision === 'approve' ? 'TV approved. It will sign in within a few seconds.' : 'Pairing declined.'); if (decision === 'approve') onPaired?.() }
    else setStatus('That code wasn’t found or has expired.')
  }

  return (
    <section aria-labelledby="pair-title">
      <h2 id="pair-title" className="display" style={{ fontSize: 28, lineHeight: 1.1, marginBottom: 4 }}>Add a TV</h2>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 16, lineHeight: 1.6 }}>
        Open Helix on your Android TV or Google TV and enter the code it shows. The TV gets your access only, and you can sign it out any time below.
      </p>
      <div className="surface form-card" style={{ maxWidth: 'none' }}>
        <label htmlFor="pair-code" style={{ fontSize: 13 }}>Code shown on your TV</label>
        <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <input id="pair-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCD-EFGH" autoComplete="off" maxLength={9} style={{ letterSpacing: 2, minWidth: 160 }} />
          <button className="btn btn-primary" onClick={check} disabled={code.replace('-', '').length !== 8}>Continue</button>
        </div>
        {found && (
          <div role="group" aria-label="Confirm TV" style={{ marginTop: 14 }}>
            <p style={{ fontSize: 14 }}>Allow <strong>{found.deviceName}</strong> to sign in as you?</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" onClick={() => decide('approve')}>Approve</button>
              <button className="btn btn-ghost" onClick={() => decide('deny')}>Decline</button>
            </div>
          </div>
        )}
        <p role="status" className="muted" style={{ fontSize: 12, marginTop: 12, minHeight: 16 }}>{status}</p>
      </div>
    </section>
  )
}
