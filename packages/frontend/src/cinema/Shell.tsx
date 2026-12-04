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
  const { source, stageId, stageDim, toastText, atmosphere, reduceMotion, chrome } = useCinema()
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
      <a href="#helix-main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('helix-main')?.focus() }}>Skip to content</a>
      {!entry && <Stage title={atmosphere ? stageTitle : stageTitle} dim={overStage || player ? stageDim : 0.74} />}
      {/* The landmark spans the stage like .cos does, so the screens' absolute layout is unchanged; no z-index, so no new stacking context. */}
      <main id="helix-main" tabIndex={-1} style={{ position: 'absolute', inset: 0, outline: 'none' }}><Outlet /></main>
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
      {!entry && s.homeState() === 'unreachable' && <UnreachablePanel reason={s.unavailableReason?.() ?? 'Helix could not reach your Home.'} onRetry={() => { s.setHomeState('normal') }} onDownloads={chrome ? () => { s.setHomeState('normal'); nav('/offline') } : undefined} />}
      {toastText && <div className="toast" role="status" aria-live="polite">{toastText}</div>}
            {chrome && !player && !path.startsWith('/control') && chrome}
    </div>)
}
