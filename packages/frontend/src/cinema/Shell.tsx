import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { FilmSlate, Compass, MagnifyingGlass, Books, DownloadSimple, Screencast, HouseLine, SlidersHorizontal } from '@phosphor-icons/react'
import { useCinema, useSource } from './CinemaContext'
import { Stage } from './components/Stage'
import { Mark } from './components/Mark'
import { useEffect } from 'react'
import { UnreachablePanel } from './components/States'

const RAIL = [
  { to: '/', end: true, icon: FilmSlate, name: 'Home', short: 'HOME' },
  { to: '/explore', icon: Compass, name: 'Explore', short: 'EXPLORE' },
  { to: '/search', icon: MagnifyingGlass, name: 'Search', short: 'SEARCH' },
  { to: '/library', icon: Books, name: 'Library', short: 'LIBRARY' },
  { to: '/offline', icon: DownloadSimple, name: 'Offline', short: 'OFFLINE', gap: true },
  { to: '/connect-devices', icon: Screencast, name: 'Helix Connect', short: 'CONNECT' },
  { to: '/homes', icon: HouseLine, name: 'Trusted Homes', short: 'HOMES' },
  { to: '/settings', icon: SlidersHorizontal, name: 'Settings', short: 'SETTINGS', gap: true },
]
const ENTRY = ['/launch', '/connect', '/signin', '/members']

export function Shell() {
  const { source, stageId, stageDim, toastText, atmosphere, reduceMotion } = useCinema()
  const s = useSource()
  const loc = useLocation()
  const nav = useNavigate()
  const path = loc.pathname
  const entry = ENTRY.includes(path) || path.startsWith('/control')
  const player = path.startsWith('/watch')
  const stageTitle = stageId ? source.title(stageId) : undefined
  const immersive = path === '/' && new URLSearchParams(loc.search).get('depth') === 'immersive'
  const overStage = path === '/' || path.startsWith('/title')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return
      if (e.key === '/' && !entry && !player) { e.preventDefault(); nav('/search') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [entry, player, nav])

  return (
    <div className="cos" data-reduce-motion={reduceMotion ? '1' : '0'} style={{ ['--hue' as string]: stageTitle?.hue ?? 215 }}>
      {!entry && <Stage title={atmosphere ? stageTitle : stageTitle} dim={overStage || player ? stageDim : 0.74} />}
      <Outlet />
      {!entry && !player && !immersive && (
        <nav aria-label="Helix" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 72, zIndex: 35, background: overStage ? 'rgba(5,5,6,.55)' : '#08080a', borderRight: `1px solid ${overStage ? 'transparent' : 'var(--c-line)'}`, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '14px 0 12px', gap: 2 }}>
          <div style={{ marginBottom: 12 }}><Mark scale={.5} label="Helix" /></div>
          {RAIL.map((r) => (
            <NavLink key={r.to} to={r.to} end={r.end} aria-label={r.name}
              style={({ isActive }) => ({ position: 'relative', width: 72, height: 52, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: r.gap ? 14 : 0, textDecoration: 'none', color: isActive ? 'var(--c-text)' : 'var(--c-muted)' })}>
              {({ isActive }) => (<>
                <span style={{ position: 'absolute', left: 0, top: 10, bottom: 10, width: 2, background: isActive ? 'var(--c-accent)' : 'transparent' }} />
                <r.icon size={20} aria-hidden /><span style={{ font: '600 9px var(--font)', letterSpacing: '.08em' }}>{r.short}</span>
              </>)}
            </NavLink>))}
        </nav>)}
      {!entry && s.homeState() === 'unreachable' && <UnreachablePanel onRetry={() => { s.setHomeState('normal') }} onDownloads={() => { s.setHomeState('normal'); nav('/offline') }} />}
      {toastText && <div className="toast" role="status" aria-live="polite">{toastText}</div>}
      {!player && !path.startsWith('/control') && <div className="demo-badge">Demonstration data · simulated</div>}
      {!player && !path.startsWith('/control') && <DemoBar />}
    </div>)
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
