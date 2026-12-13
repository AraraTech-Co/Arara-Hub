'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/lib/arara/AuthProvider'
import { loginComRetorno } from '@/lib/destino-interno'

/** Client-side gate replacing server auth.require / middleware cookies. */
export function RequireAuth({
  children,
  staffOnly = false,
}: {
  children: React.ReactNode
  staffOnly?: boolean
}) {
  const { ready, user, isStaff } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!ready) return
    if (!user) {
      // O endereço inteiro: sem a busca, o link de um registro (`?id=`) se perdia no login.
      router.replace(loginComRetorno(window.location))
      return
    }
    if (staffOnly && !isStaff) {
      router.replace('/dashboard')
    }
  }, [ready, user, isStaff, staffOnly, router])

  if (!ready) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground">
        Carregando sessão…
      </div>
    )
  }

  if (!user) return null
  if (staffOnly && !isStaff) return null
  return <>{children}</>
}
