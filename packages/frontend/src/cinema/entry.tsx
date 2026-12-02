import React from 'react'
import type { Root } from 'react-dom/client'
import { CinemaApp } from './CinemaApp'
import { createDemoSource } from './demo/demoSource'
import { demoServices } from './demo/demoServices'
import { ServicesProvider } from './services'

/** Demo-enabled entry (selected by vite alias when VITE_CINEMA_DEMO=1). */
export function mountCinema(root: Root): boolean {
  root.render(<React.StrictMode><ServicesProvider services={demoServices}><CinemaApp source={createDemoSource()} /></ServicesProvider></React.StrictMode>)
  return true
}
