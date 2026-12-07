import { verify } from '@/lib/auth/verify'
import type { SystemAccessLevel } from '@/lib/auth/types'

// Quem vê cada item e cada grupo do menu lateral. Fica fora do .tsx para o
// teste chamar a regra que a tela usa, com o menu do próprio arquivo.

type Nivel = SystemAccessLevel

export type ItemDoMenu = {
  minLevel?: Nivel
  grant?: string
  pode?: (actor: { role: Nivel; featureGrants: string[] }) => boolean
  hidden?: boolean
}

/** Item visível por NÍVEL ou por GRANT; `pode`, quando existe, decide sozinho. */
export function itemVisivel(item: ItemDoMenu, role: Nivel | null, grants: string[]): boolean {
  if (item.hidden) return false
  if (item.pode) return item.pode({ role: role || 'user', featureGrants: grants })
  const byLevel = !item.minLevel || (!!role && verify(item.minLevel, { role }))
  const byGrant = !!item.grant && grants.includes(item.grant)
  return byLevel || byGrant
}

export function grupoVisivel(grupo: { minLevel?: Nivel }, role: Nivel | null): boolean {
  return !grupo.minLevel || (!!role && verify(grupo.minLevel, { role }))
}
