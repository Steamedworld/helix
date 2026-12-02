import { createContext, useContext, type ReactNode } from 'react'

/**
 * Presentation-facing timing hooks for behaviour that is SIMULATED in review builds: playback position,
 * Connect session clock and handshake, launch dwell, scan progress and credential rotation.
 * Screens depend only on this interface. The demo implementation (demo/demoServices.ts) is mounted by
 * the demo entry; integration supplies one backed by the qualified player, download and Connect services.
 * The default is inert: nothing advances unless a host provides an implementation.
 * Both functions return a cancel callback.
 */
export type TickKind = 'playback' | 'connectClock' | 'scan'
export type AfterKind = 'launch' | 'controlsIdle' | 'connectHandshake' | 'invitation' | 'rotation'
export interface CinemaServices {
  /** Repeatedly call `fn` for as long as the caller keeps the subscription. */
  every(kind: TickKind, fn: () => void): () => void
  /** Call `fn` once after the kind's natural delay. */
  after(kind: AfterKind, fn: () => void): () => void
}

export const inertServices: CinemaServices = { every: () => () => {}, after: () => () => {} }
const S = createContext<CinemaServices>(inertServices)
export function ServicesProvider({ services, children }: { services: CinemaServices; children: ReactNode }) {
  return <S.Provider value={services}>{children}</S.Provider>
}
export const useServices = () => useContext(S)
