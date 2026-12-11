import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useSource, useStage } from '../CinemaContext'
import { Key } from '../components/Key'
import { EmptyState } from '../components/States'
import { askHelix, endAsk, type AskAnswer } from '../../api/ask'

const page: React.CSSProperties = { position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.9)', overflow: 'auto', padding: '22px 28px 60px', animation: 'cosIn .3s both' }

export const UNSUPPORTED_TEXT: Record<string, string> = {
  mood: 'mood or feeling',
  country: 'country of origin',
  language: 'spoken language',
  cinematic_tradition: 'cinematic tradition',
  narrative_structure: 'narrative structure',
  awards: 'awards',
}
/** Codes that are about an exclusion, not about metadata the library lacks. They get their own sentence. */
export const EXCLUSION_NOTE: Record<string, string> = {
  exclusion: 'I could not match part of what you asked to leave out to a genre or theme, so nothing was removed for it and I added no meaning-based results.',
  genre_gaps: 'Some titles list no genre, so I left them out rather than risk showing something you asked to exclude.',
}
export const splitUnsupported = (codes: string[]) => ({ missing: codes.filter((c) => !EXCLUSION_NOTE[c]), notes: codes.filter((c) => EXCLUSION_NOTE[c]).map((c) => EXCLUSION_NOTE[c]) })
export const NOTICE: Record<string, string> = {
  similar_not_found: 'I could not find that title in the libraries you can see, so I did not look for similar ones.',
  personal_needs_consent: 'Personal taste is off. Turn on personal suggestions in Personal Curator to use it here.',
  nothing_to_look_for: 'Try a theme, a genre, a year, a creator, a length, or “like” and a title.',
  index_warming: 'Helix is still reading part of your library, so some titles may be missing for now.',
  runtime_known_only: 'Length filters only include titles whose length is known.',
}
const EXAMPLES = ['Dramas about grief under two hours', 'Something like a title I loved, not seen yet', 'Crime films from the 1990s', 'Films about loneliness in space']

export function AskHelix() {
  const s = useSource(); const nav = useNavigate()
  const enabled = s.discovery?.().ask === true
  const [params] = useSearchParams()
  // Search can hand a request over to continue it here as a conversation; it is only prefilled, never sent automatically.
  const [q, setQ] = useState(() => (params.get('q') ?? '').slice(0, 300))
  const [answer, setAnswer] = useState<AskAnswer | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'limited' | 'ended'>('idle')
  const conv = useRef<string | undefined>(undefined)
  useStage(undefined)
  useEffect(() => () => { if (conv.current) void endAsk(conv.current) }, [])

  if (!enabled) return <div data-screen-label="Ask Helix" style={{ ...page, overflow: 'hidden' }}><EmptyState title="Ask Helix is off" text="An administrator has not turned on Helix Intelligence for this Home. Search and your library work as before." action="Back" onAction={() => nav(-1)} /></div>

  const submit = async (text: string) => {
    const t = text.trim(); if (!t) return
    setState('busy')
    const r = await askHelix(t, conv.current)
    if (r.ok) { conv.current = r.data.conversationId; setAnswer(r.data); setState('idle'); setQ('') }
    else if (/ended/i.test(r.error ?? '')) { conv.current = undefined; setState('ended') }
    else setState(/Too many/i.test(r.error ?? '') ? 'limited' : 'failed')
  }
  const fresh = () => { if (conv.current) void endAsk(conv.current); conv.current = undefined; setAnswer(null); setState('idle') }
  const card = (id: string) => answer?.items.find((c) => c.id === id)

  return (
    <div data-screen-label="Ask Helix" style={page}>
      <h1 className="t-title" style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Ask Helix</h1>
      <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: '10px 0 14px', maxWidth: 640 }}>Ask for something to watch in your own libraries. Helix reads your question as filters and themes, runs on this Home, and answers only from what is stored about the titles you can see. It is basic mode: no chat model is involved, so it does not hold a free conversation. Follow-ups refine the last question and are forgotten when you leave.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(q) }} style={{ display: 'flex', gap: 8, maxWidth: 720 }}>
        <input aria-label="Ask Helix" value={q} maxLength={300} onChange={(e) => setQ(e.target.value)} placeholder={answer ? 'Refine: only after 2000, shorter, without crime…' : 'For example: dramas about grief under two hours'} style={{ flex: 1, padding: '10px 12px', borderRadius: 8, border: '1px solid var(--c-line)', background: 'rgba(255,255,255,.05)', color: 'var(--c-text)', font: '400 15px var(--font)' }} />
        <Key variant="primary" disabled={state === 'busy' || !q.trim()} onClick={() => void submit(q)}>Ask</Key>
        {answer && <Key onClick={fresh}>New question</Key>}
      </form>

      {!answer && state !== 'busy' && <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap', maxWidth: 720 }}>{EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => setQ(e)} style={{ cursor: 'pointer' }}>{e}</button>)}</div>}
      {state === 'busy' && <div role="status" className="muted" style={{ marginTop: 16 }}>Looking through your library…</div>}
      {state === 'failed' && <div role="alert" style={{ marginTop: 16 }}>That didn’t work. Nothing was guessed in its place. <button className="chip" onClick={() => void submit(q)}>Try again</button></div>}
      {state === 'limited' && <div role="alert" style={{ marginTop: 16 }}>That was a lot of questions at once. Try again in a minute.</div>}
      {state === 'ended' && <div role="alert" style={{ marginTop: 16 }}>That conversation ended. Ask your question again to start a new one.</div>}

      {answer && (
        <section aria-label="Answer" style={{ marginTop: 22, maxWidth: 780 }}>
          <div role="status" style={{ fontSize: 16, lineHeight: 1.5 }}>{answer.summary}</div>
          {answer.understood.length > 0 && <div aria-label="What Helix understood" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>{answer.understood.map((c, i) => <span key={i} className="chip">{c.label}</span>)}</div>}
          {splitUnsupported(answer.unsupported).missing.length > 0 && <div className="muted" style={{ fontSize: 13, margin: '8px 0', lineHeight: 1.5 }}>Helix cannot answer by {splitUnsupported(answer.unsupported).missing.map((u) => UNSUPPORTED_TEXT[u] ?? u).join(', ')}: the library does not store that. I ignored it rather than guess.</div>}
          {splitUnsupported(answer.unsupported).notes.map((n) => <div key={n} role="note" className="muted" style={{ fontSize: 13, margin: '8px 0', lineHeight: 1.5 }}>{n}</div>)}
          {answer.notices.map((n) => <div key={n} className="muted" style={{ fontSize: 13, margin: '6px 0' }}>{NOTICE[n]}</div>)}
          {answer.relaxations.length > 0 && <div style={{ fontSize: 13, margin: '10px 0' }}>To see more: {answer.relaxations.map((r) => `drop ${r.drop} (${r.total})`).join(', or ')}.</div>}
          <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0 }}>
            {answer.matches.map((m) => { const c = card(m.mediaItemId); if (!c) return null; return (
              <li key={m.mediaItemId} style={{ borderBottom: '1px solid rgba(255,255,255,.06)', padding: '10px 0' }}>
                <button onClick={() => nav(`/title/${c.id}`, { state: { from: 'Ask Helix' } })} style={{ border: 0, background: 'none', color: 'var(--c-text)', textAlign: 'left', padding: 0, font: '500 16px var(--font)' }}>{c.title}{c.year ? <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{c.year}</span> : null}</button>
                {m.why.map((w, i) => <div key={i} style={{ fontSize: 13, lineHeight: 1.5, marginTop: 4 }}><span className="chip" style={{ fontSize: 10, marginRight: 8 }}>{w.truth === 'fact' ? 'FACT' : 'INFERRED'}</span>{w.text}
                  {w.evidence && w.evidence.length > 0 && <details style={{ marginTop: 2 }}><summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>Show the wording</summary>{w.evidence.map((e, j) => <blockquote key={j} style={{ margin: '6px 0 0', paddingLeft: 10, borderLeft: '2px solid var(--c-line)' }}>{e.snippet}</blockquote>)}<div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Inferred from the wording above. It can be wrong.</div></details>}
                </div>)}
              </li>) })}
          </ul>
        </section>
      )}
    </div>
  )
}
