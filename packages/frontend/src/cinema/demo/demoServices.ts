import type { AfterKind, CinemaServices, TickKind } from '../services'

/** Demonstration timing for review builds only. Nothing is played, downloaded or connected. */
const EVERY: Record<TickKind, number> = { playback: 1000, connectClock: 1000, scan: 700 }
const AFTER: Record<AfterKind, number> = { launch: 1700, controlsIdle: 3000, connectHandshake: 2600, invitation: 2800, rotation: 1800 }

export const demoServices: CinemaServices = {
  every(kind, fn) { const i = window.setInterval(fn, EVERY[kind]); return () => window.clearInterval(i) },
  after(kind, fn) { const t = window.setTimeout(fn, AFTER[kind]); return () => window.clearTimeout(t) },
}
