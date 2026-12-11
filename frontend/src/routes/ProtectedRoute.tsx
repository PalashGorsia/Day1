import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { Spinner } from '../components/ui/Card'
import type { RoleName } from '../types'

export function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: RoleName[] }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <Spinner label="Loading your workspace…" className="h-full" />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (roles && !roles.some((r) => user.roles.includes(r))) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

export function GuestRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) return <Spinner className="h-full" />
  if (user) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}
