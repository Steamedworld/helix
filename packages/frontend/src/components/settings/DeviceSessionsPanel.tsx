import { useCallback, useEffect, useState } from 'react'
import { listDeviceSessions, revokeDeviceSession, type DeviceSession } from '../../api/devices'
import { useAuth } from '../../context/AuthContext'

const PLATFORM_LABEL: Record<string, string> = {
  android_phone: 'Android phone', android_tablet: 'Android tablet', android_tv: 'Android TV / Google TV', desktop: 'Desktop', other: 'Other device',
}

function when(ms: number) { return new Date(ms).toLocaleString() }

/** Native app sign-ins. Members manage their own; admins see every device in the Home. */
export function DeviceSessionsPanel() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await listDeviceSessions(isAdmin)
    if (r.ok) setSessions(r.data.sessions); else setStatus('Couldn’t load devices.')
  }, [isAdmin])
  useEffect(() => { void load() }, [load])

  async function revoke(id: string) {
    const r = await revokeDeviceSession(id)
    setConfirming(null)
    if (r.ok) { setStatus('Device signed out.'); await load() } else setStatus('Couldn’t sign that device out.')
  }

  if (!sessions) return null
  return (
    <section aria-labelledby="devices-title">
      <h2 id="devices-title" className="display" style={{ fontSize: 28, lineHeight: 1.1, marginBottom: 4 }}>Signed-in devices</h2>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 16, lineHeight: 1.6 }}>
        {isAdmin ? 'Every Helix app signed in to this Home. ' : 'Helix apps signed in as you. '}
        Signing a device out stops it from making new requests straight away. A video that is already streaming may keep playing until its stream link expires.
      </p>
      <div className="surface form-card" style={{ maxWidth: 'none' }}>
        {sessions.length === 0 ? <p className="muted" style={{ fontSize: 14 }}>No apps are signed in.</p> : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {sessions.map((s) => (
              <li key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {s.deviceName}{s.current && <span className="chip" style={{ marginLeft: 8 }}>This device</span>}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {PLATFORM_LABEL[s.platform] ?? PLATFORM_LABEL.other}
                    {isAdmin && s.userDisplayName ? ` · ${s.userDisplayName}` : ''}
                    {` · signed in ${when(s.createdAt)} · last active ${when(s.lastSeenAt)}`}
                  </div>
                </div>
                {confirming === s.id ? (
                  <span style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-primary" onClick={() => revoke(s.id)}>Sign out {s.deviceName}</button>
                    <button className="btn btn-ghost" onClick={() => setConfirming(null)}>Cancel</button>
                  </span>
                ) : (
                  <button className="btn btn-ghost" aria-label={`Sign out ${s.deviceName}`} onClick={() => setConfirming(s.id)}>Sign out</button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="muted" style={{ fontSize: 12, marginTop: 12, minHeight: 16 }}>{status}</p>
      </div>
    </section>
  )
}
