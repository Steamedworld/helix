import { useMemo } from 'react'
import { useAuth } from '../context/AuthContext'
import { ProductionApp } from './ProductionApp'
import { createHelixSource } from './data/helixSource'
import { ProductionSignIn, SessionLoading } from './screens/ProductionEntry'

/** The Helix web application: Cinema OS over the existing cookie session and APIs. No demo module is imported here. */
export function ProductionCinema() {
  const { user, loading, logout } = useAuth()
  const source = useMemo(() => (user ? createHelixSource(user) : null), [user])
  const session = useMemo(() => ({ signOut: logout }), [logout])
  if (loading) return <SessionLoading />
  if (!user || !source) return <ProductionSignIn />
  return <ProductionApp key={user.id} source={source} session={session} />
}
