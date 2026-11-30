import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getSources, type SourcesResult } from '../../api/library'

function clock(seconds: number): string {
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/**
 * Unified Home: where this title can play from. Shows the copy Helix would use, a
 * link to it when it is not the one on screen, and — only as an explicit choice —
 * the member's position from another copy of the same title. Choosing it writes
 * nothing; progress is saved by normal playback.
 */
export function SourcesNotice({ mediaItemId, hasOwnProgress, onResume }: {
  mediaItemId: string
  hasOwnProgress: boolean
  onResume: (positionSeconds: number) => void
}) {
  const [data, setData] = useState<SourcesResult | null>(null)
  const [resumed, setResumed] = useState(false)

  useEffect(() => {
    let live = true
    setData(null)
    setResumed(false)
    getSources(mediaItemId).then((res) => { if (live && res.ok) setData(res.data) }).catch(() => undefined)
    return () => { live = false }
  }, [mediaItemId])

  if (!data) return null
  const others = data.copies.filter((c) => c.mediaItemId !== mediaItemId)
  const elsewhere = data.chosen && data.chosen.mediaItemId !== mediaItemId ? data.chosen : null
  const resumeOther = data.resume && data.resume.mediaItemId !== mediaItemId && !hasOwnProgress && !resumed ? data.resume : null
  const resumeHome = resumeOther ? data.copies.find((c) => c.mediaItemId === resumeOther.mediaItemId)?.home ?? 'another Home' : null
  if (others.length === 0 && !resumeOther && data.chosen) return null

  return (
    <section className="sources-notice" aria-label="Where this plays from">
      {data.chosen === null && <p className="sources-reason">{data.reason}</p>}
      {elsewhere && (
        <p className="sources-reason">
          {data.reason}{' '}
          <Link className="btn btn-ghost btn-sm" to={`/media/${elsewhere.mediaItemId}`}>
            {elsewhere.local ? 'Play the copy on this Home' : `Play from ${elsewhere.home}`}
          </Link>
        </p>
      )}
      {!elsewhere && data.chosen && others.length > 0 && (
        <p className="sources-also">Also on {[...new Set(others.map((o) => o.home))].join(', ')}</p>
      )}
      {resumeOther && (
        <p className="sources-resume">
          You stopped at {clock(resumeOther.positionSeconds)} on {resumeHome === 'This Home' ? 'this Home' : resumeHome}.{' '}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setResumed(true); onResume(resumeOther.positionSeconds) }}>
            Resume from {clock(resumeOther.positionSeconds)}
          </button>
        </p>
      )}
    </section>
  )
}
