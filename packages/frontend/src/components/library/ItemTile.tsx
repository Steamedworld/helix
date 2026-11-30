import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ItemCard } from '../../api/library'

/** Where a card opens: shows have their own page, everything else the media page. */
export function itemHref(item: Pick<ItemCard, 'id' | 'kind'>): string {
  return item.kind === 'show' ? `/shows/${item.id}` : `/media/${item.id}`
}

export function itemSubtitle(item: ItemCard): string {
  if (item.kind === 'episode') {
    const code = `S${String(item.seasonNumber ?? 0).padStart(2, '0')}E${String(item.episodeNumber ?? 0).padStart(2, '0')}`
    return item.episodeTitle ? `${code} · ${item.episodeTitle}` : code
  }
  const parts = [item.year ? String(item.year) : null, item.kind === 'show' ? 'Series' : null].filter(Boolean)
  return parts.join(' · ')
}

export function ItemTile({ item, action, wide = false }: { item: ItemCard; action?: ReactNode; wide?: boolean }) {
  const [imgError, setImgError] = useState(false)
  const image = wide ? (item.backdropUrl ?? item.posterUrl) : item.posterUrl
  const pct = item.progress && item.progress.durationSeconds && !item.progress.completed
    ? Math.min(100, (item.progress.positionSeconds / item.progress.durationSeconds) * 100)
    : null
  return (
    <div className={`item-tile ${wide ? 'item-tile-wide' : ''}`}>
      <Link to={itemHref(item)} className="item-tile-link" aria-label={`${item.title}${item.year ? ` (${item.year})` : ''}`}>
        <div className="item-tile-art">
          {image && !imgError
            ? <img src={image} alt="" loading="lazy" onError={() => setImgError(true)} />
            : <span className="item-tile-fallback" aria-hidden="true">{item.title.slice(0, 1)}</span>}
          {item.progress?.completed && <span className="item-tile-badge" title="Watched">✓</span>}
          {item.remote && <span className="item-tile-badge item-tile-badge-left" title="From a Trusted Home">Shared</span>}
          {!item.remote && item.alsoOn && item.alsoOn.length > 0 && (
            <span className="item-tile-badge item-tile-badge-left" title={`Also on ${item.alsoOn.join(', ')}`}>+{item.alsoOn.length}</span>
          )}
          {!item.available && <span className="item-tile-unavailable">Unavailable</span>}
          {pct !== null && <span className="item-tile-progress" style={{ width: `${pct}%` }} aria-hidden="true" />}
        </div>
        <div className="item-tile-title">{item.title}</div>
        <div className="item-tile-sub">{itemSubtitle(item)}</div>
        {item.alsoOn && item.alsoOn.length > 0 && <div className="item-tile-also">Also on {item.alsoOn.join(', ')}</div>}
      </Link>
      {action}
    </div>
  )
}

export function ItemGrid({ items, renderAction, wide = false }: { items: ItemCard[]; renderAction?: (item: ItemCard) => ReactNode; wide?: boolean }) {
  return (
    <div className={`item-grid ${wide ? 'item-grid-wide' : ''}`}>
      {items.map((item) => <ItemTile key={item.id} item={item} wide={wide} action={renderAction?.(item)} />)}
    </div>
  )
}
