import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { planFailover, type FailoverPlan } from '../../api/library'

function clock(seconds: number): string {
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/**
 * Shown after playback failed for good. Never switches silently and never writes progress:
 * the viewer chooses another verified copy, and normal playback saves position afterwards.
 */
export function FailoverPrompt({ mediaItemId, positionSeconds, failedItemIds = [] }: {
  mediaItemId: string
  positionSeconds: number
  failedItemIds?: string[]
}) {
  const [plan, setPlan] = useState<FailoverPlan | null>(null)
  const [failed, setFailed] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let live = true
    planFailover(mediaItemId, { positionSeconds, failedItemIds, intent: 'recovery_check' })
      .then((r) => { if (!live) return; if (r.ok) setPlan(r.data); else setFailed(true) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [mediaItemId, positionSeconds, failedItemIds.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <p role="status" className="sources-reason">Playback stopped. Helix could not check other copies just now.</p>
  if (!plan) return <p role="status" className="sources-reason">Playback stopped. Checking other copies…</p>
  if (plan.alternatives.length === 0) {
    return (
      <section className="sources-notice" aria-label="Playback stopped" role="status">
        <p className="sources-reason">{plan.reason}</p>
        {plan.excludedDifferentCut > 0 && <p className="sources-also">Other Homes have a different cut of this title, so Helix did not offer it.</p>}
      </section>
    )
  }
  return (
    <section className="sources-notice" aria-label="Continue on another copy" role="status">
      <p className="sources-reason">{plan.reason}</p>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {plan.alternatives.map((a) => (
          <li key={a.mediaItemId}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate(`/media/${a.mediaItemId}`, { state: { resumeAt: a.resumeAt } })}
            >
              {a.equivalence === 'verified' ? 'Continue' : 'Continue (may differ slightly)'} from {a.home}
              {a.resumeVerified ? ` at ${clock(a.resumeAt)}` : ''}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
