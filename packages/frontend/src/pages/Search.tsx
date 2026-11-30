import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { searchLibrary, listGenres, type ItemCard, type BrowseKind, type SortKey } from '../api/library'
import { ItemGrid } from '../components/library/ItemTile'

/**
 * Search and browse. The URL holds the full query so results are shareable within
 * the household and survive reloads. Typing is debounced; stale responses are dropped.
 */

const PAGE = 40
const KIND_OPTIONS: Array<{ value: '' | BrowseKind; label: string }> = [
  { value: '', label: 'Films & series' },
  { value: 'movie', label: 'Films' },
  { value: 'show', label: 'Series' },
  { value: 'episode', label: 'Episodes' },
]

export function Search() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const kind = (params.get('kind') ?? '') as '' | BrowseKind
  const genre = params.get('genre') ?? ''
  const decade = params.get('decade') ?? ''
  const unwatched = params.get('unwatched') === 'true'
  const sort = (params.get('sort') ?? '') as '' | SortKey

  const [draft, setDraft] = useState(q)
  const [items, setItems] = useState<ItemCard[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [genres, setGenres] = useState<Array<{ genre: string; count: number }>>([])
  const seq = useRef(0)

  useEffect(() => { setDraft(q) }, [q])
  useEffect(() => { listGenres().then((r) => { if (r.ok) setGenres(r.data) }) }, [])

  // Debounce typing into the URL.
  useEffect(() => {
    if (draft === q) return
    const t = setTimeout(() => update({ q: draft || null }), 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  const request = useMemo(() => {
    const yearFrom = decade ? Number(decade) : undefined
    return {
      q: q || undefined,
      kind: kind ? [kind] : undefined,
      genre: genre ? [genre] : undefined,
      yearFrom,
      yearTo: yearFrom !== undefined ? yearFrom + 9 : undefined,
      unwatched: unwatched || undefined,
      sort: sort || undefined,
    }
  }, [q, kind, genre, decade, unwatched, sort])

  useEffect(() => {
    const mine = ++seq.current
    setLoading(true)
    searchLibrary({ ...request, limit: PAGE, offset: 0 }).then((r) => {
      if (mine !== seq.current) return
      setLoading(false)
      if (r.ok) { setItems(r.data.items); setTotal(r.data.total); setError(null) } else setError('Search is unavailable right now.')
    })
  }, [request])

  async function loadMore() {
    const mine = seq.current
    const r = await searchLibrary({ ...request, limit: PAGE, offset: items.length })
    if (mine === seq.current && r.ok) setItems((prev) => [...prev, ...r.data.items])
  }

  const decades = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950]
  const hasFilters = !!(kind || genre || decade || unwatched || sort)

  return (
    <div className="page-stack">
      <div>
        <p className="mono eyebrow">LIBRARY</p>
        <h1 className="display page-title">Search</h1>
      </div>

      <div role="search" className="search-bar">
        <label htmlFor="library-search" className="sr-only">Search titles, people and genres</label>
        <input
          id="library-search"
          type="search"
          className="input search-input"
          placeholder="Titles, people, genres…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          autoFocus
          autoComplete="off"
        />
      </div>

      <div className="filter-row" aria-label="Filters">
        <select className="input filter" aria-label="Type" value={kind} onChange={(e) => update({ kind: e.target.value })}>
          {KIND_OPTIONS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <select className="input filter" aria-label="Genre" value={genre} onChange={(e) => update({ genre: e.target.value })}>
          <option value="">Any genre</option>
          {genres.map((g) => <option key={g.genre} value={g.genre}>{g.genre} ({g.count})</option>)}
        </select>
        <select className="input filter" aria-label="Decade" value={decade} onChange={(e) => update({ decade: e.target.value })}>
          <option value="">Any year</option>
          {decades.map((d) => <option key={d} value={d}>{d}s</option>)}
        </select>
        <select className="input filter" aria-label="Sort" value={sort} onChange={(e) => update({ sort: e.target.value })}>
          <option value="">{q ? 'Best match' : 'Title'}</option>
          <option value="year">Newest</option>
          <option value="added">Recently added</option>
          <option value="title">Title</option>
        </select>
        <label className="filter-check">
          <input type="checkbox" checked={unwatched} onChange={(e) => update({ unwatched: e.target.checked ? 'true' : null })} />
          Unwatched
        </label>
        {hasFilters && <button className="btn btn-ghost" onClick={() => update({ kind: null, genre: null, decade: null, unwatched: null, sort: null })}>Clear filters</button>}
      </div>

      <p className="muted" role="status" aria-live="polite" style={{ fontSize: 13 }}>
        {loading ? 'Searching…' : error ? error : `${total} result${total === 1 ? '' : 's'}`}
      </p>

      {!loading && !error && items.length === 0 && (
        <div className="surface empty-hint">
          {q ? <>Nothing matched “{q}”. Try fewer words or clear the filters.</> : 'No titles match these filters yet.'}
        </div>
      )}

      <ItemGrid items={items} />
      {items.length < total && (
        <div><button className="btn" onClick={loadMore}>Show more</button></div>
      )}
    </div>
  )
}
