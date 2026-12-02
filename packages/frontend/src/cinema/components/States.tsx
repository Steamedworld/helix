import type { ReactNode } from 'react'
import { Key } from './Key'
import { Mark } from './Mark'

export function Skeleton({ w, h, style }: { w?: number | string; h?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ width: w, height: h, ...style }} />
}
export function LoadingGrid({ label = 'Reading library…', count = 10 }: { label?: string; count?: number }) {
  return (
    <div role="status" aria-live="polite">
      <div className="t-label" style={{ marginBottom: 16 }}>{label}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(160px,1fr))', gap: 16 }}>
        {Array.from({ length: count }, (_, i) => <div key={i}><Skeleton h={240} /><Skeleton h={12} w="70%" style={{ marginTop: 10 }} /></div>)}
      </div>
    </div>
  )
}
export function EmptyState({ title, text, action, onAction }: { title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div style={{ maxWidth: 560, margin: '12vh auto 0', padding: '0 24px' }}>
      <div className="t-display" style={{ fontSize: 44 }}>{title}</div>
      <p className="muted" style={{ fontSize: 15, lineHeight: 1.5, marginTop: 14 }}>{text}</p>
      {action && <Key variant="primary" style={{ marginTop: 20 }} onClick={onAction}>{action}</Key>}
    </div>
  )
}
export function UnreachablePanel({ onRetry, onDownloads }: { onRetry: () => void; onDownloads?: () => void }) {
  return (
    <div role="alert" style={{ position: 'absolute', inset: 0, zIndex: 50, background: 'var(--c-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ maxWidth: 460 }}>
        <Mark scale={1} />
        <div className="t-display" style={{ fontSize: 44, marginTop: 28 }}>Can’t reach your Home</div>
        <p className="muted" style={{ lineHeight: 1.5, marginTop: 14 }}>Alder Row last answered at 19:52. Anything you’ve downloaded still plays.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
          <Key variant="primary" onClick={onRetry}>Try again</Key>
          {onDownloads && <Key onClick={onDownloads}>Open downloads</Key>}
        </div>
      </div>
    </div>
  )
}
export function FailureNote({ children }: { children: ReactNode }) {
  return <div role="alert" className="banner" style={{ borderColor: 'var(--c-attn-line)' }}><span className="dot" style={{ background: 'var(--c-attn)' }} />{children}</div>
}
