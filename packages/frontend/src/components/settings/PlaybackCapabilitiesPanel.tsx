import { useCallback, useEffect, useState } from 'react'
import {
  getServerPlaybackCapabilities, qualifyServerEncoders, probeUnanalysedFiles,
  type ServerPlaybackCapabilities, type HwAccelReport,
} from '../../api/playbackEngine'

/**
 * Admin view of what this Home can do for playback. Hardware acceleration is shown
 * as "compiled / device / qualified" so a compiled-in encoder is never presented as
 * working until a real test encode has passed on this machine.
 */

const QUAL_LABEL: Record<HwAccelReport['qualification'], string> = {
  not_run: 'Not qualified',
  passed: 'Qualified',
  failed: 'Failed qualification',
}

function hwStatus(h: HwAccelReport): string {
  if (!h.compiled) return 'Not available in this ffmpeg build'
  if (!h.devicePresent) return 'No device on this server'
  return QUAL_LABEL[h.qualification]
}

export function PlaybackCapabilitiesPanel() {
  const [caps, setCaps] = useState<ServerPlaybackCapabilities | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'qualify' | 'probe' | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await getServerPlaybackCapabilities()
    if (res.ok) { setCaps(res.data); setError(null) } else setError('Could not read playback capabilities.')
  }, [])

  useEffect(() => { load() }, [load])

  const qualify = async () => {
    setBusy('qualify'); setMessage(null)
    const res = await qualifyServerEncoders()
    setBusy(null)
    if (res.ok) { setCaps(res.data); setMessage('Test encodes finished.') } else setMessage('Qualification could not run.')
  }

  const probe = async () => {
    setBusy('probe'); setMessage(null)
    const res = await probeUnanalysedFiles(200)
    setBusy(null)
    setMessage(res.ok ? `Analysed ${res.data.probed} file${res.data.probed === 1 ? '' : 's'}.` : 'Analysis could not run.')
  }

  return (
    <section aria-labelledby="playback-caps-title">
      <h2 id="playback-caps-title" className="display" style={{ fontSize: 28, lineHeight: 1.1, marginBottom: 4 }}>
        Playback
      </h2>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 16, lineHeight: 1.6 }}>
        Helix plays files directly when the browser supports them, and otherwise repackages
        or converts them on this server.
      </p>
      {error && <p role="alert" style={{ fontSize: 13, color: 'var(--ink-3)' }}>{error}</p>}
      {!caps && !error && <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>Checking this server…</p>}
      {caps && (
        <div className="surface" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
          <Row label="Media analysis (ffprobe)" value={caps.ffprobe.available ? 'Available' : 'Not installed'} />
          <Row label="Repackaging (remux)" value={caps.canRemux ? 'Available' : 'Unavailable'} />
          <Row label="Conversion (software)" value={caps.canTranscode ? `Available · ${caps.software.qualification === 'passed' ? 'qualified' : caps.software.qualification === 'failed' ? 'failed qualification' : 'not yet qualified'}` : 'Unavailable'} />
          <Row label="Simultaneous conversions" value={String(caps.maxConcurrentTranscodes)} />
          <Row label="Video encoder in use" value={caps.activeVideoEncoder ?? 'None'} />
          <div style={{ borderTop: '1px solid var(--line-1)', paddingTop: 8, marginTop: 4 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Hardware acceleration</div>
            {caps.hardware.map((h) => <Row key={h.kind} label={h.label} value={hwStatus(h)} />)}
            <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 6 }}>
              Helix never installs or changes GPU drivers. Hardware encoders are used only after a test encode passes here.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <button className="btn" onClick={qualify} disabled={busy !== null}>{busy === 'qualify' ? 'Testing…' : 'Run test encodes'}</button>
            <button className="btn" onClick={probe} disabled={busy !== null || !caps.ffprobe.available}>{busy === 'probe' ? 'Analysing…' : 'Analyse unanalysed files'}</button>
          </div>
          {message && <p role="status" style={{ fontSize: 12, color: 'var(--ink-3)' }}>{message}</p>}
        </div>
      )}
    </section>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <span style={{ color: 'var(--ink-2)' }}>{label}</span>
      <span className="mono" style={{ color: 'var(--ink-1)', fontSize: 12 }}>{value}</span>
    </div>
  )
}
