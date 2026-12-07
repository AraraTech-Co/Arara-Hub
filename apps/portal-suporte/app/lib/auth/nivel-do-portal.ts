import type { SystemAccessLevel } from './types'

// =============================================================================
// O nível que a TELA usa, numa regra só (menu lateral e useMeuAcesso).
//
// Quem decide de verdade é o servidor, pelo Profile do portal. Aqui só se
// escolhe o que mostrar.
// =============================================================================

/**
 * Reserva: vale enquanto o Profile não chega, ou quando a leitura dele falha.
 * Lê os papéis que a sessão traz (o do portal vem primeiro, quando já é conhecido).
 */
export function nivelPelaSessao(roles: readonly string[]): SystemAccessLevel | null {
  if (roles.includes('master')) return 'master'
  if (roles.includes('admin')) return 'admin'
  if (roles.includes('developer')) return 'developer'
  if (roles.length) return 'user'
  return null
}

/**
 * O nível pelo Profile do portal. É ele que vale quando existe.
 *
 * `support` (agente) conta como `developer` na tela: a régua da tela não tem
 * `support`, e é isso que o agente sempre viu (Kanban Dev, Doc de Apoio).
 * Papel desconhecido devolve null, e a reserva continua valendo.
 */
export function nivelPeloProfile(papel: unknown): SystemAccessLevel | null {
  const p = String(papel ?? '')
  if (p === 'master' || p === 'admin' || p === 'developer' || p === 'user') return p
  if (p === 'support') return 'developer'
  return null
}
