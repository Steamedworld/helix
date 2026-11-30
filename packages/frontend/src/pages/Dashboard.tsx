import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listLibraries } from '../api/libraries'
import { getHomeFeed, type HomeRow } from '../api/personal'
import { useAuth } from '../context/AuthContext'
import type { Library } from '@helix/shared'
import { EmptyState } from '../components/EmptyState'
import { HomeRail } from '../components/library/HomeRail'

function greeting(now = new Date()): string {
  const h = now.getHours()
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/**
 * Personal Home. Rows come from the member's own activity, the catalog they can see
 * and household collections; the server decides which rows exist.
 */
export function Dashboard() {
  const { user } = useAuth()
  const [libraries, setLibraries] = useState<Library[] | null>(null)
  const [rows, setRows] = useState<HomeRow[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([listLibraries(), getHomeFeed()]).then(([libRes, homeRes]) => {
      if (!live) return
      setLibraries(libRes.ok ? libRes.data : [])
      if (homeRes.ok) setRows(homeRes.data.rows)
      else { setRows([]); setError(true) }
    })
    return () => { live = false }
  }, [])

  if (libraries === null || rows === null) {
    return <div style={{ color: 'var(--ink-3)', padding: '24px 0' }} role="status">Loading your Home…</div>
  }

  if (libraries.length === 0) {
    if (user?.role === 'admin') {
      return (
        <EmptyState
          title="Welcome to Helix"
          description="Add your first media library to get started. Helix will scan your files and build your catalog automatically."
          ctaLabel="Add a Library"
          ctaHref="/libraries/new"
        />
      )
    }
    return (
      <EmptyState
        title="No libraries available"
        description="No libraries have been shared with your account yet. Contact your Helix admin to get access."
      />
    )
  }

  return (
    <div className="page-stack home">
      <div>
        <p className="mono eyebrow">HOME</p>
        <h1 className="display page-title">
          {greeting()}{user?.display_name ? <>, <em style={{ fontStyle: 'italic', color: 'var(--accent)' }}>{user.display_name}</em></> : null}
        </h1>
      </div>
      {error && <p className="muted" role="alert">Some of your Home couldn’t load. Your library is still available from Search.</p>}
      {rows.length === 0 && !error && (
        <div className="surface empty-hint">
          Nothing here yet. <Link to="/search">Browse the library</Link> and start something — your Home fills in as you watch.
        </div>
      )}
      {rows.map((row) => <HomeRail key={row.id} row={row} />)}
    </div>
  )
}
