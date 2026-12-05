import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getCollection, deleteCollection, removeFromCollection, reorderCollection, type CollectionDetail as Detail } from '../api/library'
import { ItemGrid } from '../components/library/ItemTile'

export function CollectionDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState<Detail | null>(null)
  const [missing, setMissing] = useState(false)

  const load = useCallback(async () => {
    const r = await getCollection(id)
    if (r.ok) { setData(r.data); setMissing(false) } else setMissing(true)
  }, [id])

  useEffect(() => { load() }, [load])

  if (missing) return <div className="surface empty-hint">This collection doesn’t exist or isn’t shared with you.</div>
  if (!data) return <p className="muted">Loading…</p>

  const manualEditable = data.editable && data.kind === 'manual'

  async function remove(itemId: string) {
    await removeFromCollection(id, itemId)
    load()
  }

  async function move(itemId: string, delta: number) {
    if (!data) return
    const order = data.items.map((i) => i.id)
    const i = order.indexOf(itemId)
    const j = i + delta
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    await reorderCollection(id, order)
    load()
  }

  async function destroy() {
    await deleteCollection(id)
    navigate('/collections')
  }

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <p className="mono eyebrow">{data.visibility === 'household' ? 'HOUSEHOLD COLLECTION' : 'YOUR COLLECTION'}</p>
          <h1 className="display page-title">{data.name}</h1>
          {data.description && <p className="muted" style={{ marginTop: 6 }}>{data.description}</p>}
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            {data.itemCount ?? data.items.length} title{(data.itemCount ?? data.items.length) === 1 ? '' : 's'}
            {data.kind === 'smart' || data.kind === 'intelligent' ? ' · updates automatically' : ''}
          </p>
        </div>
        {data.editable && <ConfirmDelete onConfirm={destroy} />}
      </div>
      {data.items.length === 0 && (
        <div className="surface empty-hint">
          {data.kind === 'smart' || data.kind === 'intelligent' ? 'Nothing matches these rules yet.' : 'Add titles from any film or series page.'}
        </div>
      )}
      <ItemGrid
        items={data.items}
        renderAction={manualEditable ? (item) => (
          <div className="tile-actions">
            <button className="btn btn-sm btn-ghost" onClick={() => move(item.id, -1)} aria-label={`Move ${item.title} earlier`}>←</button>
            <button className="btn btn-sm btn-ghost" onClick={() => move(item.id, 1)} aria-label={`Move ${item.title} later`}>→</button>
            <button className="btn btn-sm btn-ghost" onClick={() => remove(item.id)} aria-label={`Remove ${item.title}`}>Remove</button>
          </div>
        ) : undefined}
      />
    </div>
  )
}

function ConfirmDelete({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false)
  if (!armed) return <button className="btn btn-ghost" onClick={() => setArmed(true)}>Delete collection</button>
  return (
    <div className="filter-row" role="group" aria-label="Confirm delete">
      <span className="muted" style={{ fontSize: 13 }}>Delete this collection? Titles stay in your library.</span>
      <button className="btn btn-primary" onClick={onConfirm}>Delete</button>
      <button className="btn btn-ghost" onClick={() => setArmed(false)}>Keep</button>
    </div>
  )
}
