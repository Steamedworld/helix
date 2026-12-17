import { BrowserRouter, MemoryRouter, Navigate, Route, Routes } from 'react-router-dom'
import './fonts'

// Static review build (VITE_CINEMA_REVIEW=1) uses in-memory routing so it can be hosted anywhere, including inside a sandboxed frame.
const REVIEW = import.meta.env.VITE_CINEMA_REVIEW === '1'
const Router = REVIEW ? MemoryRouter : BrowserRouter
import './cinema.css'
import { CinemaProvider, type CinemaSession } from './CinemaContext'
import { Shell } from './Shell'
import type { CinemaSource } from './data/types'
import { Launch, ConnectHome, SignIn, Members } from './screens/Entry'
import { Ambient } from './screens/Ambient'
import { Explore, Search, Library } from './screens/Browse'
import { Detail } from './screens/Detail'
import { Constellation } from './screens/Constellation'
import { Curator } from './screens/Curator'
import { CulturalEntity, PathwayView, Pathways } from './screens/Pathways'
import { AskHelix } from './screens/AskHelix'
import { Screening } from './screens/Screening'
import { Offline, ConnectDevices, TrustedHomes, Settings } from './screens/Ecosystem'
import { Control } from './screens/Control'
import { DemoChrome } from './demo/DemoChrome'

export function CinemaApp({ source, session }: { source: CinemaSource; session?: CinemaSession }) {
  return (
    <CinemaProvider source={source} session={session} chrome={<DemoChrome />}>
      <Router {...(REVIEW ? {} : { basename: '/cinema' })}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="launch" element={<Launch />} />
            <Route path="connect" element={<ConnectHome />} />
            <Route path="signin" element={<SignIn />} />
            <Route path="members" element={<Members />} />
            <Route index element={<Ambient />} />
            <Route path="explore" element={<Explore />} />
            <Route path="search" element={<Search />} />
            <Route path="library" element={<Library />} />
            <Route path="title/:id" element={<Detail />} />
            <Route path="constellation" element={<Constellation />} />
            <Route path="curator" element={<Curator />} />
            <Route path="pathways" element={<Pathways />} />
            <Route path="pathways/:id" element={<PathwayView />} />
            <Route path="culture/:id" element={<CulturalEntity />} />
            <Route path="ask" element={<AskHelix />} />
            <Route path="watch/:id" element={<Screening />} />
            <Route path="offline" element={<Offline />} />
            <Route path="connect-devices" element={<ConnectDevices />} />
            <Route path="homes" element={<TrustedHomes />} />
            <Route path="settings" element={<Settings />} />
            <Route path="control/*" element={<Control />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Router>
    </CinemaProvider>)
}
