import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './fonts'
import './cinema.css'
import { CinemaProvider } from './CinemaContext'
import { Shell } from './Shell'
import type { CinemaSource } from './data/types'
import { Launch, ConnectHome, SignIn, Members } from './screens/Entry'
import { Ambient } from './screens/Ambient'
import { Explore, Search, Library } from './screens/Browse'
import { Detail } from './screens/Detail'
import { Screening } from './screens/Screening'
import { Offline, ConnectDevices, TrustedHomes, Settings } from './screens/Ecosystem'
import { Control } from './screens/Control'

export function CinemaApp({ source }: { source: CinemaSource }) {
  return (
    <CinemaProvider source={source}>
      <BrowserRouter basename="/cinema">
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
            <Route path="watch/:id" element={<Screening />} />
            <Route path="offline" element={<Offline />} />
            <Route path="connect-devices" element={<ConnectDevices />} />
            <Route path="homes" element={<TrustedHomes />} />
            <Route path="settings" element={<Settings />} />
            <Route path="control/*" element={<Control />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </CinemaProvider>)
}
