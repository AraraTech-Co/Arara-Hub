'use client'

// =============================================================================
// Meu nível e meus grants no portal, carregados num lugar só.
//
// Usado pelo menu lateral e pelo useMeuAcesso. A regra do nível está em
// `@/lib/auth/nivel-do-portal`: o Profile vale quando existe; os papéis da
// sessão são só a reserva enquanto ele não chega.
// =============================================================================

import { useEffect, useState } from 'react'
import { useAuth } from '@/lib/arara/AuthProvider'
import { api } from '@/lib/api/client'
import type { SystemAccessLevel } from '@/lib/auth/types'
import { nivelPelaSessao, nivelPeloProfile } from '@/lib/auth/nivel-do-portal'

export type NivelDoPortal = {
  nivel: SystemAccessLevel | null
  grants: string[]
  carregando: boolean
}

export function useNivelDoPortal(): NivelDoPortal {
  const { user } = useAuth()
  const [nivel, setNivel] = useState<SystemAccessLevel | null>(null)
  const [grants, setGrants] = useState<string[]>([])
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let ativo = true

    const reserva = nivelPelaSessao(user?.roles || [])
    if (reserva) setNivel(reserva)

    if (!user?.id && !user?.email) {
      setCarregando(false)
      return () => { ativo = false }
    }

    api
      .get<{ data?: Record<string, unknown>[] } | Record<string, unknown>[]>('/api/profiles')
      .then((res) => {
        if (!ativo) return
        const linhas = Array.isArray(res) ? res : res?.data || []
        const minha =
          linhas.find((p) => p.id === user?.id) ||
          linhas.find(
            (p) => String(p.email || '').toLowerCase() === String(user?.email || '').toLowerCase(),
          )
        if (!minha) return
        const peloProfile = nivelPeloProfile(minha.role)
        if (peloProfile) setNivel(peloProfile)
        const fg = minha.feature_grants ?? minha.featureGrants
        if (Array.isArray(fg)) setGrants(fg.map(String))
      })
      .catch(() => { /* mantém a reserva */ })
      .finally(() => { if (ativo) setCarregando(false) })

    return () => { ativo = false }
  }, [user?.id, user?.email, user?.roles])

  return { nivel, grants, carregando }
}
