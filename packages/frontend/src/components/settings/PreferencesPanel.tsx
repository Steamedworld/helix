import { useEffect, useState } from 'react'
import { getViewerPreferences, updateViewerPreferences, type ViewerPreferences } from '../../api/playbackEngine'

/** The member's own playback and Home preferences. Saved per change. */

const LANGUAGES: Array<[string, string]> = [
  ['', 'File default'], ['eng', 'English'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German'], ['ita', 'Italian'],
  ['por', 'Portuguese'], ['nld', 'Dutch'], ['swe', 'Swedish'], ['nor', 'Norwegian'], ['dan', 'Danish'], ['fin', 'Finnish'],
  ['pol', 'Polish'], ['rus', 'Russian'], ['jpn', 'Japanese'], ['kor', 'Korean'], ['zho', 'Chinese'], ['hin', 'Hindi'], ['ara', 'Arabic'], ['tur', 'Turkish'],
]

const ROWS: Array<[string, string]> = [
  ['continue', 'Continue watching'], ['next_up', 'Next up'], ['watchlist', 'Your watchlist'],
  ['because', 'Because you watched…'], ['recommended', 'Picked for you'], ['recently_added', 'Recently added'], ['collections', 'Household collections'],
]

type Prefs = ViewerPreferences & { autoplayNext?: boolean; recommendationsEnabled?: boolean; homeHiddenRows?: string[] }

export function PreferencesPanel() {
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => { getViewerPreferences().then((r) => { if (r.ok) setPrefs(r.data as Prefs) }) }, [])

  async function save(patch: Partial<Prefs>) {
    if (!prefs) return
    const previous = prefs
    setPrefs({ ...prefs, ...patch })
    const r = await updateViewerPreferences(patch)
    if (r.ok) { setPrefs(r.data as Prefs); setStatus('Saved.') } else { setPrefs(previous); setStatus('Couldn’t save that change.') }
  }

  if (!prefs) return null
  const hidden = new Set(prefs.homeHiddenRows ?? [])

  return (
    <section aria-labelledby="prefs-title">
      <h2 id="prefs-title" className="display" style={{ fontSize: 28, lineHeight: 1.1, marginBottom: 4 }}>Your preferences</h2>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 16, lineHeight: 1.6 }}>
        These apply only to you, on every device you sign in from.
      </p>
      <div className="surface form-card" style={{ maxWidth: 'none' }}>
        <div className="pref-grid">
          <label className="field"><span>Audio language</span>
            <select className="input" value={prefs.audioLanguage ?? ''} onChange={(e) => save({ audioLanguage: e.target.value || null })}>
              {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field"><span>Subtitles</span>
            <select className="input" value={prefs.subtitleMode} onChange={(e) => save({ subtitleMode: e.target.value as Prefs['subtitleMode'] })}>
              <option value="auto">Only when needed (forced)</option>
              <option value="always">Always on</option>
              <option value="forced_only">Forced only</option>
              <option value="off">Off</option>
            </select>
          </label>
          <label className="field"><span>Subtitle language</span>
            <select className="input" value={prefs.subtitleLanguage ?? ''} onChange={(e) => save({ subtitleLanguage: e.target.value || null })}>
              {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{v ? l : 'Same as audio'}</option>)}
            </select>
          </label>
          <label className="field"><span>Playback quality</span>
            <select className="input" value={prefs.playbackQuality} onChange={(e) => save({ playbackQuality: e.target.value as Prefs['playbackQuality'] })}>
              <option value="original">Original</option><option value="1080p">1080p</option><option value="720p">720p</option><option value="480p">480p (saves data)</option>
            </select>
          </label>
        </div>
        <label className="filter-check"><input type="checkbox" checked={prefs.autoplayNext !== false} onChange={(e) => save({ autoplayNext: e.target.checked })} /> Play the next episode automatically</label>
        <label className="filter-check"><input type="checkbox" checked={prefs.recommendationsEnabled !== false} onChange={(e) => save({ recommendationsEnabled: e.target.checked })} /> Suggest titles based on what I watch (worked out on this Home only)</label>
        <fieldset className="field">
          <legend>Rows on your Home</legend>
          <div className="filter-row">
            {ROWS.map(([id, label]) => (
              <label key={id} className="filter-check">
                <input type="checkbox" checked={!hidden.has(id)} onChange={(e) => {
                  const next = new Set(hidden)
                  if (e.target.checked) next.delete(id); else next.add(id)
                  save({ homeHiddenRows: [...next] })
                }} /> {label}
              </label>
            ))}
          </div>
        </fieldset>
        {status && <p role="status" className="muted" style={{ fontSize: 12 }}>{status}</p>}
      </div>
    </section>
  )
}
