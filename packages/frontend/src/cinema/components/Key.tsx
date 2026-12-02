import type { ButtonHTMLAttributes, ReactNode } from 'react'
interface KeyProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'attn' | 'text' | 'icon'
  pressed?: boolean
  children?: ReactNode
}
/** Squared, outlined Key. One primary per view. Icon-only Keys need aria-label. */
export function Key({ variant = 'default', pressed, className = '', children, type = 'button', ...rest }: KeyProps) {
  const cls = `key ${variant === 'default' ? '' : variant}${pressed ? ' toggled' : ''} ${className}`.trim()
  return <button type={type} className={cls} aria-pressed={pressed} {...rest}>{children}</button>
}
