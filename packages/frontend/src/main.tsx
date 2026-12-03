import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/global.css'
import { Root } from './App'

const root = ReactDOM.createRoot(document.getElementById('root')!)

// Cinema OS design-evaluation surface. `@cinema-entry` resolves to a no-op module
// unless the build sets VITE_CINEMA_DEMO=1, so demonstration data, artwork and the
// Cinema OS fonts cannot be present in a production bundle.
const renderApp = () => root.render(<React.StrictMode><Root /></React.StrictMode>)
if (import.meta.env.VITE_CINEMA_REVIEW === '1' || window.location.pathname.startsWith('/cinema')) {
  void import('@cinema-entry').then(({ mountCinema }) => { if (!mountCinema(root)) renderApp() })
} else {
  renderApp()
}
