import type { CSSProperties } from 'react'

export const page: CSSProperties = { position: 'absolute', inset: 0, zIndex: 80, background: 'var(--c-bg)', display: 'flex', padding: 32, overflow: 'auto', animation: 'cosIn .3s both' }
export const field: CSSProperties = { height: 48, border: '1px solid var(--c-line)', borderRadius: 2, background: 'var(--c-fill)', color: 'var(--c-text)', padding: '0 14px', font: '500 15px var(--font)', outline: 'none' }
export const lab: CSSProperties = { font: '600 13px var(--font)', color: 'var(--c-muted)' }
