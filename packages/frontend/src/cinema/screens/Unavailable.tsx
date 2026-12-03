import { Navigate, useNavigate } from 'react-router-dom'
import { EmptyState } from '../components/States'
import { useCinema, useStage } from '../CinemaContext'

/** Honest placeholder for a surface whose real service connection has not shipped in this build. Never shows sample data. */
export function Unavailable({ title, text }: { title: string; text: string }) {
  const nav = useNavigate(); useStage(undefined)
  return <div data-screen-label={title} style={{ position: 'absolute', inset: '0 0 0 72px' }}><EmptyState title={title} text={text} action="Back to Home" onAction={() => nav('/')} /></div>
}

/** Administrative surfaces: ordinary members are redirected before anything renders; the server enforces the same rule on every request. */
export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { source } = useCinema()
  const v = source.viewer?.()
  if (!v) return null
  if (v.role !== 'admin') return <Navigate to="/" replace />
  return <>{children}</>
}
