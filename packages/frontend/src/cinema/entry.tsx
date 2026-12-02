import React from 'react'
import type { Root } from 'react-dom/client'
import { CinemaApp } from './CinemaApp'
import { createDemoSource } from './demo/demoSource'

/** Demo-enabled entry (selected by vite alias when VITE_CINEMA_DEMO=1). */
export function mountCinema(root: Root): boolean {
  root.render(<React.StrictMode><CinemaApp source={createDemoSource()} /></React.StrictMode>)
  return true
}
