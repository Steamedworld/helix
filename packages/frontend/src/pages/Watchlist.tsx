import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getWatchlist, setWatchlist } from '../api/personal'
import type { ItemCard } from '../api/library'
import { ItemGrid } from '../components/library/ItemTile'

export function Watchlist() {
  const [items, setItems] = useState<ItemCard[] | null>(null)
  const load = useCallback(async () => {
    const r = await getWatchlist(200)
    setItems(r.ok ? r.data.items : [])
  }, [])
  useEffect(() => { load() }, [load])

  async function remove(id: string) {
    setItems((prev) => prev?.filter((i) => i.id !== id) ?? null)
    await setWatchlist(id, false)
  }

  return (
    <div className="page-stack">
      <div>
        <p className="mono eyebrow">YOURS</p>
        <h1 className="display page-title">Watchlist</h1>
        <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Only you can see your watchlist. Finished films leave it automatically.</p>
      </div>
      {items === null && <p className="muted" role="status">Loading…</p>}
      {items?.length === 0 && <div className="surface empty-hint">Your watchlist is empty. Add titles from any film or series page, or from <Link to="/search">Search</Link>.</div>}
      {items && items.length > 0 && (
        <ItemGrid items={items} renderAction={(item) => (
          <div className="tile-actions"><button className="btn btn-sm btn-ghost" onClick={() => remove(item.id)} aria-label={`Remove ${item.title} from watchlist`}>Remove</button></div>
        )} />
      )}
    </div>
  )
}
