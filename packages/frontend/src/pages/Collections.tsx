import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listCollections, createCollection, listGenres, type CollectionSummary, type SmartRules } from '../api/library'
import { useAuth } from '../context/AuthContext'

/** Collections index: the viewer's private collections plus household collections. */
export function Collections() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [list, setList] = useState<CollectionSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'manual' | 'smart'>('manual')
  const [household, setHousehold] = useState(false)
  const [genre, setGenre] = useState('')
  const [decade, setDecade] = useState('')
  const [unwatched, setUnwatched] = useState(false)
  const [genres, setGenres] = useState<string[]>([])
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    listCollections().then((r) => (r.ok ? setList(r.data) : setError('Collections are unavailable right now.')))
    listGenres().then((r) => { if (r.ok) setGenres(r.data.map((g) => g.genre)) })
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const rules: SmartRules = {}
    if (genre) rules.genres = [genre]
    if (decade) { rules.yearFrom = Number(decade); rules.yearTo = Number(decade) + 9 }
    if (unwatched) rules.unwatched = true
    const r = await createCollection({
      name: name.trim(),
      kind,
      visibility: household ? 'household' : 'private',
      ...(kind === 'smart' ? { rules } : {}),
    })
    if (!r.ok) { setFormError(r.error ?? 'Could not create the collection.'); return }
    navigate(`/collections/${r.data.id}`)
  }

  const mine = list?.filter((c) => c.visibility === 'private') ?? []
  const shared = list?.filter((c) => c.visibility === 'household') ?? []

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <p className="mono eyebrow">LIBRARY</p>
          <h1 className="display page-title">Collections</h1>
        </div>
        {!creating && <button className="btn btn-primary" onClick={() => setCreating(true)}>New collection</button>}
      </div>

      {creating && (
        <form className="surface form-card" onSubmit={submit} aria-label="New collection">
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoFocus />
          </label>
          <fieldset className="field">
            <legend>Type</legend>
            <label className="filter-check"><input type="radio" name="kind" checked={kind === 'manual'} onChange={() => setKind('manual')} /> Hand-picked</label>
            <label className="filter-check"><input type="radio" name="kind" checked={kind === 'smart'} onChange={() => setKind('smart')} /> Smart (fills itself from rules)</label>
          </fieldset>
          {kind === 'smart' && (
            <div className="filter-row">
              <select className="input filter" aria-label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)}>
                <option value="">Any genre</option>
                {genres.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select className="input filter" aria-label="Decade" value={decade} onChange={(e) => setDecade(e.target.value)}>
                <option value="">Any year</option>
                {[2020, 2010, 2000, 1990, 1980, 1970].map((d) => <option key={d} value={d}>{d}s</option>)}
              </select>
              <label className="filter-check"><input type="checkbox" checked={unwatched} onChange={(e) => setUnwatched(e.target.checked)} /> Unwatched only</label>
            </div>
          )}
          {user?.role === 'admin' && (
            <label className="filter-check">
              <input type="checkbox" checked={household} onChange={(e) => setHousehold(e.target.checked)} />
              Share with the household (everyone sees the titles their libraries allow)
            </label>
          )}
          {formError && <p role="alert" className="form-error">{formError}</p>}
          <div className="filter-row">
            <button className="btn btn-primary" type="submit" disabled={!name.trim()}>Create</button>
            <button className="btn btn-ghost" type="button" onClick={() => setCreating(false)}>Cancel</button>
          </div>
        </form>
      )}

      {error && <p role="alert" className="muted">{error}</p>}
      {list && list.length === 0 && !creating && (
        <div className="surface empty-hint">No collections yet. Make one for a mood, a series marathon or a film night.</div>
      )}
      {mine.length > 0 && <CollectionList title="Yours" items={mine} />}
      {shared.length > 0 && <CollectionList title="Household" items={shared} />}
    </div>
  )
}

function CollectionList({ title, items }: { title: string; items: CollectionSummary[] }) {
  return (
    <section aria-label={title}>
      <h2 className="section-title">{title}</h2>
      <ul className="collection-list">
        {items.map((c) => (
          <li key={c.id}>
            <Link to={`/collections/${c.id}`} className="surface collection-row">
              <span className="collection-name">{c.name}</span>
              <span className="muted collection-meta">
                {c.kind === 'smart' ? 'Smart' : c.kind === 'intelligent' ? 'Intelligent' : 'Hand-picked'} · {c.itemCount ?? 0} title{c.itemCount === 1 ? '' : 's'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
