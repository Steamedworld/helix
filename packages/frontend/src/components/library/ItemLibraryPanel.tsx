import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getCredits, collectionsForItem, addToCollection, removeFromCollection, createCollection, type Credits } from '../../api/library'
import { WatchlistButton } from './WatchlistButton'

/**
 * Genres, credits and collection membership for one item. Self-contained so the
 * film, episode and series pages can all show it without sharing state.
 */
export function ItemLibraryPanel({ mediaItemId }: { mediaItemId: string }) {
  const [credits, setCredits] = useState<Credits | null>(null)

  useEffect(() => {
    let live = true
    getCredits(mediaItemId).then((r) => { if (live && r.ok) setCredits(r.data) })
    return () => { live = false }
  }, [mediaItemId])

  const directors = credits?.people.filter((p) => p.role === 'director' || p.role === 'creator') ?? []
  const writers = credits?.people.filter((p) => p.role === 'writer') ?? []
  const cast = credits?.people.filter((p) => p.role === 'cast').slice(0, 12) ?? []

  return (
    <div className="library-panel" style={{ display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 24 }}>
      <div className="filter-row">
        {credits?.genres.map((g) => (
          <Link key={g} to={`/search?genre=${encodeURIComponent(g)}`} className="chip">{g}</Link>
        ))}
        <WatchlistButton mediaItemId={mediaItemId} />
        <AddToCollection mediaItemId={mediaItemId} />
      </div>
      {(directors.length > 0 || writers.length > 0 || cast.length > 0) && (
        <section aria-label="Cast and crew">
          <h2 className="section-title">Cast &amp; crew</h2>
          <div className="credits">
            {[...directors, ...writers, ...cast].map((p, i) => (
              <div key={`${p.role}-${p.name}-${i}`}>
                <Link className="credit-name" to={`/search?q=${encodeURIComponent(p.name)}`}>{p.name}</Link>
                <div className="credit-role">
                  {p.role === 'cast' ? (p.character || 'Cast') : p.role === 'director' ? 'Director' : p.role === 'creator' ? 'Creator' : 'Writer'}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export function AddToCollection({ mediaItemId }: { mediaItemId: string }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Array<{ id: string; name: string; contains: boolean }> | null>(null)
  const [newName, setNewName] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await collectionsForItem(mediaItemId)
    if (r.ok) setRows(r.data)
  }, [mediaItemId])

  useEffect(() => { if (open) load() }, [open, load])

  async function toggle(id: string, contains: boolean) {
    const r = contains ? await removeFromCollection(id, mediaItemId) : await addToCollection(id, mediaItemId)
    setMessage(r.ok ? (contains ? 'Removed.' : 'Added.') : 'That didn’t work. Try again.')
    load()
  }

  async function createAndAdd() {
    const name = newName.trim()
    if (!name) return
    const c = await createCollection({ name })
    if (!c.ok) { setMessage('Could not create the collection.'); return }
    await addToCollection(c.data.id, mediaItemId)
    setNewName('')
    setMessage(`Added to “${name}”.`)
    load()
  }

  return (
    <span className="hp-menu-wrap">
      <button className="btn btn-sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        + Collection
      </button>
      {open && (
        <div className="hp-menu" role="dialog" aria-label="Add to collection" style={{ left: 0, right: 'auto', top: 'calc(100% + 6px)', bottom: 'auto' }}>
          {rows === null && <div className="hp-info">Loading…</div>}
          {rows?.map((c) => (
            <button key={c.id} role="menuitemcheckbox" aria-checked={c.contains} className="hp-menu-item" onClick={() => toggle(c.id, c.contains)}>
              <span className="hp-check" aria-hidden="true">{c.contains ? '✓' : ''}</span>
              <span>{c.name}</span>
            </button>
          ))}
          <form className="filter-row" style={{ padding: 6 }} onSubmit={(e) => { e.preventDefault(); createAndAdd() }}>
            <input className="input" style={{ flex: 1, minHeight: 34 }} aria-label="New collection name" placeholder="New collection…" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={120} />
            <button className="btn btn-sm btn-primary" type="submit" disabled={!newName.trim()}>Add</button>
          </form>
          {message && <div className="hp-info" role="status">{message}</div>}
        </div>
      )}
    </span>
  )
}
