import { useNavigate } from 'react-router-dom'
import { useSource } from '../CinemaContext'

/** Design-review chrome. Lives under demo/ so no production module imports it. */
export function DemoChrome() {
  return <><div className="demo-badge">Demonstration data · simulated</div><DemoBar /></>
}

function DemoBar() {
  const s = useSource()
  const nav = useNavigate()
  const states = [['normal', 'Normal'], ['loading', 'Loading'], ['degraded', 'Degraded'], ['unreachable', 'Home unreachable'], ['empty', 'Empty library']] as const
  return (
    <div role="toolbar" aria-label="Design review (not product UI)" style={{ position: 'absolute', right: 8, bottom: 6, zIndex: 99, display: 'flex', gap: 4, alignItems: 'center', font: '600 10px var(--font)', letterSpacing: '.08em', opacity: .55 }}
      onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')} onMouseLeave={(e) => (e.currentTarget.style.opacity = '.55')}>
      <span className="dim">REVIEW</span>
      {states.map(([id, l]) => (
        <button key={id} onClick={() => s.setHomeState(id)} aria-pressed={s.homeState() === id}
          style={{ height: 22, padding: '0 8px', border: '1px solid var(--c-line)', borderRadius: 2, background: s.homeState() === id ? 'var(--c-text)' : 'rgba(5,5,6,.7)', color: s.homeState() === id ? 'var(--c-on-accent)' : 'var(--c-muted)', font: 'inherit' }}>{l.toUpperCase()}</button>))}
      <button onClick={() => nav('/launch')} style={{ height: 22, padding: '0 8px', border: '1px solid var(--c-line)', borderRadius: 2, background: 'rgba(5,5,6,.7)', color: 'var(--c-accent)', font: 'inherit' }}>LAUNCH</button>
      <button onClick={() => nav('/control')} style={{ height: 22, padding: '0 8px', border: '1px solid var(--c-line)', borderRadius: 2, background: 'rgba(5,5,6,.7)', color: 'var(--c-accent)', font: 'inherit' }}>CONTROL</button>
    </div>)
}
