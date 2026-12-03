import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { CinemaSource, CinemaTitle } from './data/types'

export interface CinemaSession { signOut: () => Promise<void> }
interface Ctx {
  chrome?: ReactNode
  source: CinemaSource
  session?: CinemaSession
  stageId: string | undefined
  setStageId: (id: string | undefined) => void
  stageDim: number
  setStageDim: (n: number) => void
  toast: (t: string) => void
  toastText: string
  atmosphere: boolean
  setAtmosphere: (b: boolean) => void
  reduceMotion: boolean
  setReduceMotion: (b: boolean) => void
}
const C = createContext<Ctx | null>(null)

export function CinemaProvider({ source, session, chrome, children }: { source: CinemaSource; session?: CinemaSession; chrome?: ReactNode; children: ReactNode }) {
  const [stageId, setStageId] = useState<string | undefined>()
  const [stageDim, setStageDim] = useState(0)
  const [toastText, setToastText] = useState('')
  const [atmosphere, setAtmosphere] = useState(true)
  const [reduceMotion, setReduceMotion] = useState(false)
  const t = useRef<number>()
  const toast = useCallback((s: string) => { setToastText(s); window.clearTimeout(t.current); t.current = window.setTimeout(() => setToastText(''), 3200) }, [])
  return <C.Provider value={{ chrome, source, session, stageId, setStageId, stageDim, setStageDim, toast, toastText, atmosphere, setAtmosphere, reduceMotion, setReduceMotion }}>{children}</C.Provider>
}
export function useCinema() { const c = useContext(C); if (!c) throw new Error('CinemaProvider missing'); return c }

/** Re-renders when the source mutates. */
export function useSource(): CinemaSource {
  const { source } = useCinema()
  useSyncExternalStore(source.subscribe, source.version)
  return source
}
export function useStage(id: string | undefined, dim = 0) {
  const { setStageId, setStageDim } = useCinema()
  useEffect(() => { if (id) setStageId(id) }, [id, setStageId])
  useEffect(() => { setStageDim(dim); return () => setStageDim(0) }, [dim, setStageDim])
}
export const tint = (hue: number, l = 0.24) => `oklch(${l} 0.045 ${hue})`
/** "1 season · 6 episodes" for a series. */
export function seriesCount(t: { seasons?: unknown[][] }) {
  if (!t.seasons) return ''
  const n = t.seasons?.length ?? 0; const e = (t.seasons ?? []).reduce((a, x) => a + x.length, 0)
  return `${n} season${n === 1 ? '' : 's'} · ${e} episodes`
}
export function runLabel(min: number, series?: boolean) {
  if (!min) return ''
  if (series) return `${min} min episodes`
  const h = Math.floor(min / 60), m = min % 60
  return h ? `${h} h ${m} min` : `${m} min`
}
export function whereOf(t: CinemaTitle, homes: { id: string; name: string; reachable: boolean }[]) {
  const id = t.sources[0]
  const h = homes.find((x) => x.id === id)
  const remote = id !== 'home'
  const down = !!h && !h.reachable
  return { label: h?.name ?? 'This Home', dot: down ? 'var(--c-attn)' : remote ? 'var(--c-remote)' : 'var(--c-ok)', down, remote }
}
