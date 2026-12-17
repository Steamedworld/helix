import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { familyText, getTitleContext, memberLang, predicateText, type ContextData } from '../../api/culturalMember'
import { ClaimList, OutboundLink, SourceLine } from './Pathways'

/**
 * Wave XI-D/F: the "Cultural context" tab on a title. Loaded only for a real Home; null (no tab) when the title has no
 * live link to a published work or the Cultural Bridge is off. Every section says where it comes from: the publisher's
 * statements are labelled Published, the link itself is labelled as Helix's (made by an administrator).
 */
export function useTitleContext(itemId: string | undefined, enabled: boolean): ContextData | null {
  const [d, setD] = useState<ContextData | null>(null)
  useEffect(() => {
    setD(null)
    if (!itemId || !enabled) return
    let on = true
    void getTitleContext(itemId, memberLang()).then((r) => { if (on && r.ok) setD(r.data) })
    return () => { on = false }
  }, [itemId, enabled])
  return d
}

export function CulturalContextPanel({ d }: { d: ContextData }) {
  const nav = useNavigate()
  const w = d.work
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: '18px 40px', maxWidth: 1100 }}>
      <section aria-label="About the work">
        <div className="t-label" style={{ fontSize: 10, marginBottom: 6 }}>ABOUT THE WORK · PUBLISHED</div>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{w.title}{w.year ? ` (${w.year})` : ''}{w.originalTitle && w.originalTitle !== w.title ? <span className="muted"> · original title {w.originalTitle}</span> : null}</div>
        {d.titles.length > 0 && <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>Also known as {d.titles.slice(0, 4).map((t) => `${t.text}${t.language ? ` (${t.language})` : ''}`).join(', ')}</div>}
        {w.summary && <p style={{ fontSize: 14, lineHeight: 1.55, margin: '8px 0 0' }}>{w.summary}</p>}
        {d.entities.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>{d.entities.map((e) => <button key={`${e.id}${e.predicate}`} className="chip" onClick={() => nav(`/culture/${e.id}`, { state: { from: w.title } })} style={{ fontSize: 11, cursor: 'pointer' }}>{predicateText(e.predicate)}: {e.name}</button>)}</div>}
        <div style={{ marginTop: 10 }}><SourceLine attribution={d.attribution} source={d.source} outbound={d.outbound} /></div>
      </section>
      {d.claims.length > 0 && <section aria-label="Context">
        <div className="t-label" style={{ fontSize: 10 }}>CONTEXT · PUBLISHED STATEMENTS</div>
        <ClaimList claims={d.claims} />
      </section>}
      {(d.appearsIn.length > 0 || d.relatedElsewhere.length > 0) && <section aria-label="Appears in and related works">
        {d.appearsIn.length > 0 && <><div className="t-label" style={{ fontSize: 10, marginBottom: 6 }}>APPEARS IN</div>
          <ul style={{ listStyle: 'none', margin: '0 0 12px', padding: 0 }}>{d.appearsIn.map((p) => <li key={p.id}><button onClick={() => nav(`/pathways/${p.id}`, { state: { from: w.title } })} style={{ border: 0, background: 'none', color: 'var(--c-accent)', padding: '2px 0', font: '500 14px var(--font)' }}>{p.title}</button></li>)}</ul></>}
        {d.relatedElsewhere.length > 0 && <><div className="t-label" style={{ fontSize: 10, marginBottom: 6 }}>RELATED WORKS ELSEWHERE</div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{d.relatedElsewhere.map((r) => <li key={`${r.id}${r.predicate}`} style={{ fontSize: 14, margin: '4px 0' }}>
            <span className="chip" style={{ fontSize: 10, marginRight: 8 }}>{familyText(r.family).toUpperCase()}</span>{r.title}{r.year ? <span className="muted"> · {r.year}</span> : null}{r.creators.length ? <span className="muted"> · {r.creators.join(', ')}</span> : null}
            <span className="muted" style={{ fontSize: 12 }}> · {predicateText(r.predicate)}</span></li>)}</ul>
          {d.outbound && <div style={{ marginTop: 6 }}><OutboundLink o={d.outbound} /></div>}
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Helix does not read, play or store these works.</div></>}
      </section>}
      <section aria-label="How this link was made">
        <div className="t-label" style={{ fontSize: 10, marginBottom: 6 }}>LINKED BY HELIX</div>
        <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>An administrator of this Home linked this title to the published work. Helix never links titles on its own.</div>
        {d.canReviewLink && <button onClick={() => nav('/control/cultural')} style={{ marginTop: 6, border: 0, background: 'none', color: 'var(--c-accent)', padding: 0, font: '600 13px var(--font)' }}>This link is wrong</button>}
      </section>
    </div>)
}
