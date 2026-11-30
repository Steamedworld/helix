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
])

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

export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  )
}
