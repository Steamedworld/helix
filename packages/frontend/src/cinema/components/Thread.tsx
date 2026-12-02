import type { ThreadState } from '../data/types'

const WORDS: Record<ThreadState, string> = {
  saved: '', 'on-device': '', waiting: 'Waiting to sync', 'two-places': 'Two places · you choose', watched: 'Watched',
}
interface Props { fraction: number; state?: ThreadState; label?: string; secondFraction?: number; large?: boolean; minutesLeft?: number }

/** One progress element everywhere. Exposes value text for assistive tech. */
export function Thread({ fraction, state = 'saved', label, secondFraction, large, minutesLeft }: Props) {
  const pct = Math.round(fraction * 100)
  const words = label ?? (state === 'saved' && minutesLeft != null ? `${minutesLeft} min left` : WORDS[state])
  const hollow = state === 'on-device' || state === 'waiting'
  const text = `${pct} percent${minutesLeft != null ? `, ${minutesLeft} minutes left` : ''}${state !== 'saved' ? `, ${WORDS[state] || state.replace('-', ' ')}` : ''}`
  return (
    <div className={`thread${large ? ' lg' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={text}>
      <div className="thread-track">
        <div className={`thread-fill${state === 'waiting' ? ' dashed' : ''}${state === 'watched' ? ' watched' : ''}`} style={{ width: `${state === 'watched' ? 100 : pct}%` }} />
        {state !== 'watched' && <div className={`thread-head${hollow ? ' hollow' : ''}`} style={{ left: `${pct}%` }} />}
        {state === 'two-places' && secondFraction != null && <div className="thread-head hollow second" style={{ left: `${secondFraction * 100}%` }} />}
      </div>
      {words && <span className="thread-words">{words}</span>}
    </div>
  )
}
