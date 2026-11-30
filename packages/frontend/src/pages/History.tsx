import { useCallback, useEffect, useState } from 'react'
import { getHistory, removeHistoryEntry } from '../api/personal'
import type { ItemCard } from '../api/library'
import { ItemGrid } from '../components/library/ItemTile'

const PAGE = 60

export function History() {
  const [items, setItems] = useState<ItemCard[] | null>(null)
  const [total, setTotal] = useState(0)
  const load = useCallback(async () => {
    const r = await getHistory(PAGE, 0)
    if (r.ok) { setItems(r.data.items); setTotal(r.data.total) } else setItems([])
  }, [])
  useEffect(() => { load() }, [load])

  async function more() {
    const r = await getHistory(PAGE, items?.length ?? 0)
    if (r.ok) setItems((prev) => [...(prev ?? []), ...r.data.items])
  }

  async function remove(item: ItemCard) {
    const r = await removeHistoryEntry(item.id)
    if (r.ok) { setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? null); setTotal((t) => t - 1) }
  }

  return (
    <div className="page-stack">
      <div>
        <p className="mono eyebrow">YOURS</p>
        <h1 className="display page-title">History</h1>
        <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
          What you’ve watched on this Home. Only you can see it. Removing a title clears your saved position for it here.
        </p>
      </div>
      {items === null && <p className="muted" role="status">Loading…</p>}
      {items?.length === 0 && <div className="surface empty-hint">Nothing watched yet.</div>}
      {items && items.length > 0 && (
        <ItemGrid items={items} renderAction={(item) => (
          <div className="tile-actions"><button className="btn btn-sm btn-ghost" onClick={() => remove(item)} aria-label={`Remove ${item.title} from history`}>Remove</button></div>
        )} />
      )}
      {items && items.length < total && <div><button className="btn" onClick={more}>Show more</button></div>}
    </div>
  )
}
