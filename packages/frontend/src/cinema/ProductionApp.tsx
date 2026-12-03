import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './fonts'
import './cinema.css'
import { CinemaProvider, type CinemaSession } from './CinemaContext'
import { Shell } from './Shell'
import type { CinemaSource } from './data/types'
import { Ambient } from './screens/Ambient'
import { Explore, Search, Library } from './screens/Browse'
import { Detail } from './screens/Detail'
import { ProductionSettings } from './screens/ProductionSettings'
import { ProductionMembers } from './screens/ProductionEntry'
import { Unavailable, AdminOnly } from './screens/Unavailable'

/** Production route table: only screens backed by real services. Demonstration screens are not imported here. */
export function ProductionApp({ source, session }: { source: CinemaSource; session: CinemaSession }) {
  return (
    <CinemaProvider source={source} session={session}>
      <BrowserRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Ambient />} />
            <Route path="members" element={<ProductionMembers />} />
            <Route path="explore" element={<Explore />} />
            <Route path="search" element={<Search />} />
            <Route path="library" element={<Library />} />
            <Route path="title/:id" element={<Detail />} />
            <Route path="watch/:id" element={<Unavailable title="Screening" text="Playback is being connected to the Helix player in this build." />} />
            <Route path="offline" element={<Unavailable title="Offline" text="Downloads are managed in the Helix app for Android. This browser does not store media." />} />
            <Route path="connect-devices" element={<Unavailable title="Helix Connect" text="Send playback to a receiver from the Helix app. Browser-controlled handoff is not available." />} />
            <Route path="homes" element={<Unavailable title="Trusted Homes" text="Trusted Home management is being connected in this build." />} />
            <Route path="settings" element={<ProductionSettings />} />
            <Route path="control/*" element={<AdminOnly><Unavailable title="Helix Control" text="Operator tools are being connected in this build. The classic console is available at /classic." /></AdminOnly>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </CinemaProvider>)
}
