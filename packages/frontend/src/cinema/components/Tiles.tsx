import type { CinemaTitle, Progress } from '../data/types'
import { tint } from '../CinemaContext'

export function Poster({ t, progress, done, selected, dim, onClick, onDoubleClick, where, landscape }: {
  t: CinemaTitle; progress?: Progress; done?: boolean; selected?: boolean; dim?: boolean
  onClick?: () => void; onDoubleClick?: () => void; where?: { label: string; dot: string }; landscape?: boolean
}) {
  const src = landscape ? t.art.thumb : t.art.poster ?? t.art.thumb
  return (
    <div style={{ cursor: 'pointer', minWidth: 0, opacity: dim ? 0.5 : 1 }}>
      <button onClick={onClick} onDoubleClick={onDoubleClick} aria-pressed={selected} aria-label={`${t.title}, ${t.year}`}
        style={{ all: 'unset', display: 'block', width: '100%', cursor: 'pointer', borderRadius: 2 }}>
        <div style={{ position: 'relative', aspectRatio: landscape ? '16/9' : '2/3', borderRadius: 2, overflow: 'hidden', background: tint(t.hue),
          outline: selected ? '2px solid var(--c-accent)' : 'none', outlineOffset: 3 }}>
          {(t.art.poster || landscape) || t.art.thumb
            ? <div style={{ position: 'absolute', inset: 0, background: `url('${src}') center/cover no-repeat` }} />
            : null}
          {!t.art.poster && !landscape && (
            <div style={{ position: 'absolute', inset: 0, padding: 10, display: 'flex', alignItems: 'flex-end', background: 'linear-gradient(0deg,rgba(5,5,6,.8),transparent 60%)' }}>
              <span style={{ font: '500 16px/1.08 var(--font)' }}>{t.title}</span>
            </div>)}
          {progress && progress.state !== 'watched' && (
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(0,0,0,.6)' }}>
              <div style={{ height: '100%', background: 'var(--c-accent)', width: `${progress.fraction * 100}%` }} /></div>)}
          {done && <div aria-label="Watched" style={{ position: 'absolute', right: 6, top: 6, width: 18, height: 18, borderRadius: 2, background: 'rgba(0,0,0,.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11 }}>✓</div>}
        </div>
        <div style={{ font: '600 13px var(--font)', marginTop: 9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</div>
        <div style={{ fontSize: 12, color: 'var(--c-muted)', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', overflow: 'hidden' }}>
          <span>{t.year}</span>
          {where && <><span className="dot" style={{ width: 5, height: 5, background: where.dot }} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{where.label}</span></>}
        </div>
      </button>
    </div>
  )
}

export function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '30px 0 10px', paddingBottom: 8, borderBottom: '1px solid var(--c-line)' }}>
      <span className="t-label" style={{ fontSize: 10 }}>{children}</span><span style={{ flex: 1 }} />{right}
    </div>)
}
