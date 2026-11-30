import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { HelixMark } from './HelixMark'

/**
 * App frame. On wide screens the sidebar sits beside the content; at 900px and
 * below it becomes a drawer opened from a top bar, closed by navigating, by the
 * scrim, or with Escape.
 */
export function AppShell() {
  const [navOpen, setNavOpen] = useState(false)
  const location = useLocation()

  useEffect(() => { setNavOpen(false) }, [location.pathname, location.search])

  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  return (
    <div className={`app-shell${navOpen ? ' nav-open' : ''}`}>
      <a className="skip-link" href="#main-content" onClick={(e) => { e.preventDefault(); document.getElementById('main-content')?.focus() }}>Skip to content</a>
      <header className="app-topbar">
        <button
          type="button"
          className="app-menu-button"
          aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          onClick={() => setNavOpen((o) => !o)}
        >
          <span aria-hidden="true">{navOpen ? '✕' : '☰'}</span>
        </button>
        <HelixMark size={22} style={{ color: 'var(--accent)' }} />
        <span className="display app-topbar-title">Helix</span>
      </header>

      <div className="app-sidebar-wrap" id="app-sidebar">
        <Sidebar />
      </div>
      {navOpen && <div className="app-scrim" data-testid="app-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />}

      <main className="app-main" id="main-content" tabIndex={-1}>
        <div className="app-content">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
