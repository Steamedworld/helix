import { useEffect, useRef, useState } from 'react'
import type { CinemaTitle } from '../data/types'

interface Layer { id: string; title: CinemaTitle }

/**
 * The Stage: one persistent backdrop under Ambient, Detail and Screening.
 * It cross-fades between titles and never cuts. Provisional artwork is never
 * drawn full-bleed: blurred fill plus a sharp 16:9 card.
 */
export function Stage({ title, dim = 0, cardRight, cardOffset = 0 }: { title?: CinemaTitle; dim?: number; cardRight?: string | number; cardOffset?: number }) {
  const [layers, setLayers] = useState<Layer[]>([])
  const last = useRef<string | undefined>()
  useEffect(() => {
    if (!title || last.current === title.id) return
    last.current = title.id
    setLayers((l) => [...l.filter((x) => x.id !== title.id), { id: title.id, title }].slice(-3))
  }, [title])
  return (
    <>
      <div className="atmos" style={{ opacity: title ? 0.5 : 0, ['--hue' as string]: title?.hue ?? 215 }} />
      <div className="stage" aria-hidden="true" style={{ filter: dim ? `brightness(${1 - dim})` : undefined }}>
        {layers.map(({ id, title: t }) => {
          const on = id === title?.id
          const prov = t.art.framing === 'provisional'
          return (
            <div key={id} className="stage-layer" style={{ opacity: on ? 1 : 0, transform: on ? 'scale(1.04)' : 'scale(1)' }}>
              <div className={`stage-img${prov ? ' blur' : ''}`} style={{ backgroundImage: `url('${t.art.backdrop}')` }} />
              {prov && <div className="stage-card" style={{ backgroundImage: `url('${t.art.backdrop}')`, right: cardRight ?? '6%', top: 84 + cardOffset }} />}
            </div>
          )
        })}
      </div>
    </>
  )
}
