'use client'

// =============================================================================
// Meu nível e meus grants — numa única fonte.
//
// Três telas já repetiam este mesmo carregamento (menu lateral, membros,
// quadro Dev): buscar `/api/profiles`, achar a própria linha, ler `role` e
// `feature_grants`. Repetir de novo aqui seria a quarta cópia — e a diretriz do
// projeto é consolidar, não ampliar a dívida.
//
// A régua daqui só decide o que a TELA mostra. Quem recusa de verdade é o
// servidor, em cada rota.
// =============================================================================

import { useAuth } from '@/lib/arara/AuthProvider'
import { useNivelDoPortal } from '@/hooks/use-nivel-do-portal'
import type { SystemAccessLevel } from '@/lib/auth/types'
import {
  canCadastrarEmpresa, canPlanejar, canVerProjetos, type FeatureGrant,
} from '@/lib/auth/feature-grants'

const ORDEM: SystemAccessLevel[] = ['user', 'developer', 'admin', 'master']

export type MeuAcesso = {
  /**
   * O id da pessoa logada, como a plataforma o conhece (users.id).
   *
   * Sai daqui porque este hook já resolve a identidade: quem precisasse do id
   * chamaria `useAuth` de novo, e aí haveria duas respostas possíveis para
   * "quem sou eu" na mesma tela.
   */
  meuId: string
  nivel: SystemAccessLevel | null
  grants: string[]
  carregando: boolean
  /** Nível igual ou acima do pedido. */
  temNivel: (min: SystemAccessLevel) => boolean
  tem: (grant: FeatureGrant) => boolean
  /** admin+ ou o grant `planejamento`. Espelha canPlanejar() do servidor. */
  podePlanejar: boolean
  /**
   * Acesso ao módulo de Projetos. Espelha canVerProjetos(), que é a ÚNICA
   * fonte da regra. Não refaz a conta aqui: duas cópias da mesma régua
   * divergem no dia em que uma delas vira.
   */
  podeVerProjetos: boolean
  /** admin+ ou o grant `cadastro_empresa`. Espelha a regra de POST /admin/companies. */
  podeCadastrarEmpresa: boolean
}

export function useMeuAcesso(): MeuAcesso {
  const { user } = useAuth()
  const { nivel, grants, carregando } = useNivelDoPortal()

  const temNivel = (min: SystemAccessLevel) =>
    !!nivel && ORDEM.indexOf(nivel) >= ORDEM.indexOf(min)

  return {
    meuId: String(user?.id || ''),
    nivel,
    grants,
    carregando,
    temNivel,
    tem: (g: FeatureGrant) => grants.includes(g),
    // Chama a regra do catálogo em vez de refazê-la. A conta inline passava
    // por `temNivel('developer')` sem nenhum teste reprovar — e este campo
    // decide o botão de criar atividade e o seletor de responsável. Duas
    // cópias da mesma régua divergem no dia em que uma delas muda.
    podePlanejar: canPlanejar({ role: nivel || 'user', featureGrants: grants }),
    podeVerProjetos: canVerProjetos({ role: nivel || 'user', featureGrants: grants }),
    podeCadastrarEmpresa: canCadastrarEmpresa({ role: nivel || 'user', featureGrants: grants }),
  }
}
