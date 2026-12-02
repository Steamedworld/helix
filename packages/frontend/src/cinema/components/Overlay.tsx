import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Traps focus, closes on Escape, restores focus to the opener. */
function useTrap(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>('button,[href],input,select,[tabindex]:not([tabindex="-1"])') ?? []).filter((n) => !n.hasAttribute('disabled'))
    focusables()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return }
      if (e.key !== 'Tab') return
      const f = focusables(); if (!f.length) return
      const first = f[0], lastEl = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus() }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [onClose])
  return ref
}

function cosRoot() { return document.querySelector<HTMLElement>('.cos') ?? document.body }

interface DialogProps { kicker?: string; title: string; children?: ReactNode; actions: ReactNode; onClose: () => void; attention?: boolean }
export function Dialog({ kicker, title, children, actions, onClose, attention }: DialogProps) {
  const ref = useTrap(onClose)
  return createPortal(
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`dialog${attention ? ' attn' : ''}`} role="alertdialog" aria-modal="true" aria-label={title}>
        {kicker && <div className="t-label" style={attention ? { color: 'var(--c-attn)' } : undefined}>{kicker}</div>}
        <h2>{title}</h2>
        <div className="muted" style={{ lineHeight: 1.5 }}>{children}</div>
        <div className="row">{actions}</div>
      </div>
    </div>, cosRoot())
}

export interface MenuOption { id: string; label: string; note?: string; disabled?: boolean }
interface MenuProps { title: string; options: MenuOption[]; value: string; onPick: (id: string) => void; onClose: () => void; foot?: string; style?: React.CSSProperties }
export function Menu({ title, options, value, onPick, onClose, foot, style }: MenuProps) {
  const ref = useTrap(onClose)
  return createPortal(
    <div className="scrim" style={{ background: 'transparent', alignItems: 'flex-end', justifyContent: 'flex-end' }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="menu" role="menu" aria-label={title} style={{ marginBottom: 100, ...style }}>
        <div className="t-label" style={{ padding: '10px 12px 6px' }}>{title}</div>
        {options.map((o) => (
          <button key={o.id} className="menu-item" role="menuitemradio" aria-checked={o.id === value} disabled={o.disabled} style={o.disabled ? { opacity: .5 } : undefined}
            onClick={() => { onPick(o.id); onClose() }}>
            <span className="gutter">{o.id === value ? '✓' : ''}</span>
            <span style={{ flex: 1 }}>{o.label}{o.note && <span className="muted" style={{ display: 'block', fontSize: 12 }}>{o.note}</span>}</span>
          </button>
        ))}
        {foot && <div className="menu-note">{foot}</div>}
      </div>
    </div>, cosRoot())
}
