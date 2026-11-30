import { useEffect, useState } from 'react'
import { getWatchlistState, setWatchlist } from '../../api/personal'

export function WatchlistButton({ mediaItemId }: { mediaItemId: string }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    getWatchlistState(mediaItemId).then((r) => { if (live && r.ok) setOn(r.data.onWatchlist) })
    return () => { live = false }
  }, [mediaItemId])

  async function toggle() {
    if (on === null) return
    setBusy(true)
    const next = !on
    setOn(next) // optimistic
    const r = await setWatchlist(mediaItemId, next)
    if (!r.ok) setOn(!next)
    setBusy(false)
  }

  return (
    <button className={`btn btn-sm ${on ? 'btn-active' : ''}`} onClick={toggle} disabled={on === null || busy} aria-pressed={on ?? false}>
      {on ? '✓ On your watchlist' : '+ Watchlist'}
    </button>
  )
}
