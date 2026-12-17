import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './fonts'
import './cinema.css'
import { CinemaProvider, type CinemaSession } from './CinemaContext'
import { Shell } from './Shell'
import type { CinemaSource } from './data/types'
import { Ambient } from './screens/Ambient'
import { Explore, Search, Library } from './screens/Browse'
import { Detail } from './screens/Detail'
import { Constellation } from './screens/Constellation'
import { Curator } from './screens/Curator'
import { CulturalEntity, PathwayView, Pathways } from './screens/Pathways'
import { AskHelix } from './screens/AskHelix'
import { ProductionSettings } from './screens/ProductionSettings'
import { ProductionMembers } from './screens/ProductionEntry'
import { Unavailable, AdminOnly } from './screens/Unavailable'
import { ProductionControl } from './screens/ProductionControl'
import { ProductionHomes } from './screens/ProductionHomes'
import { MediaLink, ProductionScreening } from './screens/ProductionScreening'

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
            <Route path="constellation" element={<Constellation />} />
            <Route path="curator" element={<Curator />} />
            <Route path="pathways" element={<Pathways />} />
            <Route path="pathways/:id" element={<PathwayView />} />
            <Route path="culture/:id" element={<CulturalEntity />} />
            <Route path="ask" element={<AskHelix />} />
            <Route path="watch/:id" element={<ProductionScreening />} />
            <Route path="media/:id" element={<MediaLink />} />
            <Route path="offline" element={<Unavailable title="Offline" text="Downloads are managed in the Helix app for Android. This browser does not store media." />} />
            <Route path="connect-devices" element={<Unavailable title="Helix Connect" text="Send playback to a receiver from the Helix app. Browser-controlled handoff is not available." />} />
            <Route path="homes" element={<ProductionHomes />} />
            <Route path="settings" element={<ProductionSettings />} />
            <Route path="control/*" element={<AdminOnly><ProductionControl /></AdminOnly>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </CinemaProvider>)
}
