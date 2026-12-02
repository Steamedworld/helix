interface MarkProps { scale?: number; animate?: boolean; label?: string }
/** The Thread mark: 52x40 grid, stem + thread + trailing time + accent playhead. */
export function Mark({ scale = 1, animate = false, label }: MarkProps) {
  const w = 52 * scale, h = 40 * scale
  const a = (name: string, delay: string, dur: string) => animate ? { animation: `${name} ${dur} ${delay} both` } : {}
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      style={{ position: 'relative', width: w, height: h, display: 'inline-block', flex: 'none' }}>
      <span style={{ position: 'absolute', left: 0, top: 6 * scale, width: 5 * scale, height: 27 * scale, background: 'var(--c-text)', ...a('cosIn', '0s', '.25s') }} />
      <span style={{ position: 'absolute', left: 0, top: 19 * scale, width: 31 * scale, height: 3 * scale, background: 'var(--c-text)', transformOrigin: '0 50%', ...a('cosDraw', '.15s', '.4s') }} />
      <span style={{ position: 'absolute', left: 31 * scale, right: 0, top: 19 * scale, height: 3 * scale, background: 'var(--c-text)', opacity: .32, ...a('cosTrack', '.7s', '.3s') }} />
      <span style={{ position: 'absolute', left: 31 * scale, top: 0, width: 5 * scale, height: h, background: 'var(--c-accent)', ...a('cosIn', '.5s', '.3s') }} />
    </span>
  )
}
export function Wordmark({ size = 20 }: { size?: number }) {
  return <span style={{ font: `500 ${size}px var(--font)`, letterSpacing: '.42em', marginRight: '-.42em' }}>HELIX</span>
}
