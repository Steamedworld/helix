import { Link } from 'react-router-dom'
import type { HomeRow } from '../../api/personal'
import { ItemTile } from './ItemTile'

/** One horizontally scrolling row of the personal Home. Keyboard and touch scrollable. */
export function HomeRail({ row }: { row: HomeRow }) {
  const wide = row.kind === 'continue' || row.kind === 'next_up'
  const headingId = `rail-${row.id.replace(/[^a-z0-9_-]/gi, '-')}`
  return (
    <section className="rail" aria-labelledby={headingId}>
      <div className="rail-head">
        <h2 id={headingId} className="rail-title">{row.title}</h2>
        {row.href && <Link className="rail-more" to={row.href}>See all</Link>}
      </div>
      <ul className={`rail-track ${wide ? 'rail-track-wide' : ''}`} tabIndex={0} aria-label={row.title}>
        {row.items.map((item) => (
          <li key={item.id} className="rail-cell">
            <ItemTile item={item} wide={wide} />
            {row.reasons?.[item.id] && <p className="rail-reason">{row.reasons[item.id]}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}
