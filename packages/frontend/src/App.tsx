import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { Dashboard } from './pages/Dashboard'
import { Libraries } from './pages/Libraries'
import { AddLibrary } from './pages/AddLibrary'
import { LibraryDetail } from './pages/LibraryDetail'
import { MediaDetail } from './pages/MediaDetail'
import { Shows } from './pages/Shows'
import { ShowDetail } from './pages/ShowDetail'
import { Settings } from './pages/Settings'
import { Integrations } from './pages/Integrations'
import { Nodes } from './pages/Nodes'
import { Setup } from './pages/Setup'
import { Login } from './pages/Login'
import { Search } from './pages/Search'
import { Collections } from './pages/Collections'
import { CollectionDetail } from './pages/CollectionDetail'
import { Watchlist } from './pages/Watchlist'
import { History } from './pages/History'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ProductionCinema } from './cinema/production'

const CLASSIC = '/classic'
const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'libraries', element: <Libraries /> },
      { path: 'libraries/new', element: <AddLibrary /> },
      { path: 'libraries/:id', element: <LibraryDetail /> },
      { path: 'media/:id', element: <MediaDetail /> },
      { path: 'shows', element: <Shows /> },
      { path: 'shows/:id', element: <ShowDetail /> },
      { path: 'search', element: <Search /> },
      { path: 'collections', element: <Collections /> },
      { path: 'collections/:id', element: <CollectionDetail /> },
      { path: 'watchlist', element: <Watchlist /> },
      { path: 'history', element: <History /> },
      { path: 'settings', element: <Settings /> },
      { path: 'integrations', element: <Integrations /> },
      { path: 'nodes', element: <Nodes /> },
    ],
  },
], { basename: window.location.pathname.startsWith(CLASSIC) ? CLASSIC : undefined })

function AuthGate() {
  const { user, loading, setupRequired } = useAuth()

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg)',
          color: 'var(--text-muted)',
          fontSize: 14,
        }}
      >
        Loading…
      </div>
    )
  }

  if (setupRequired) {
    return <Setup />
  }

  if (!user) {
    return <Login />
  }

  return <RouterProvider router={router} />
}

/** The classic operator console (existing pages), served under /classic until Helix Control is fully connected. */
export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  )
}

/** Production entry: Cinema OS is the application; /classic keeps the existing console. */
export function Root() {
  if (window.location.pathname.startsWith(CLASSIC)) return <App />
  return <AuthProvider><CinemaGate /></AuthProvider>
}
function CinemaGate() {
  const { setupRequired, loading } = useAuth()
  if (!loading && setupRequired) return <Setup />
  return <ProductionCinema />
}
