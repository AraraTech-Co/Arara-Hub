import type { PrismaClient } from '@prisma/client'
import { hasRole } from './canonical-roles.js'

type Leitor = Pick<PrismaClient, 'userRole' | 'appMembership' | 'app'>

/** Papéis globais que administram a plataforma. `developer` não entra: o cadastro público o concede. */
const PAPEIS_DE_ADMIN_GLOBAL = new Set(['admin', 'master'])

/**
 * Id de quem pede, tirado do `user` que o runtime montou. Só pessoa conta:
 * chave e webhook trazem `type` e nenhuma pessoa.
 */
export function quemPedeDe(user: unknown): string | null {
  if (!user || typeof user !== 'object') return null
  const u = user as Record<string, unknown>
  if ('type' in u) return null
  return typeof u.id === 'string' && u.id.trim() ? u.id.trim() : null
}

/** Lido na hora, em `user_roles`; nunca do que veio na requisição. */
export async function ehAdminGlobal(prisma: Leitor, userId: string): Promise<boolean> {
  const linhas = await prisma.userRole.findMany({
    where: { userId },
    select: { role: { select: { name: true } } },
  })
  return linhas.some((l) => PAPEIS_DE_ADMIN_GLOBAL.has(l.role.name.trim().toLowerCase()))
}

/**
 * Para guardas de app: a pessoa (id da plataforma, nunca o PK de um registro)
 * é admin global? Argumento que não é string não vazia conta como protegido.
 * Erro de leitura PROPAGA: quem chama recusa sem gravar. Devolver `true` aqui
 * abriria a porta quando a pergunta é sobre quem pede.
 */
export async function ehAdminGlobalParaGuarda(prisma: Leitor, userId: unknown): Promise<boolean> {
  if (typeof userId !== 'string' || !userId.trim()) return true
  return ehAdminGlobal(prisma, userId.trim())
}

/**
 * Quem pede pode redefinir a senha ou o telefone do alvo? Só leitura; qualquer
 * erro recusa.
 *
 * 1. Só pessoa (JWT). 2. A própria pessoa pode. 3. Admin global pode.
 * 4. Alvo admin global: não. 5. Cada app do alvo (membership ou dono) é o app
 * que chama, cujo nível o handler já conferiu, ou um app que quem pede
 * administra pela plataforma (dono, ou membership com papel de admin).
 */
export async function podeAgirSobre(
  prisma: Leitor,
  quemPede: string | null,
  appQueChama: string,
  alvoId: unknown,
): Promise<boolean> {
  try {
    if (!quemPede) return false
    if (typeof alvoId !== 'string' || !alvoId.trim()) return false
    const alvo = alvoId.trim()
    if (quemPede === alvo) return true
    if (await ehAdminGlobal(prisma, quemPede)) return true
    if (await ehAdminGlobal(prisma, alvo)) return false

    const [membrosDoAlvo, donosDoAlvo] = await Promise.all([
      prisma.appMembership.findMany({ where: { userId: alvo }, select: { appId: true } }),
      prisma.app.findMany({ where: { ownerId: alvo }, select: { id: true } }),
    ])
    const deFora = new Set([...membrosDoAlvo.map((m) => m.appId), ...donosDoAlvo.map((a) => a.id)])
    deFora.delete(appQueChama)
    if (deFora.size === 0) return true

    const ids = [...deFora]
    const [meus, minhasMemberships] = await Promise.all([
      prisma.app.findMany({ where: { id: { in: ids }, ownerId: quemPede }, select: { id: true } }),
      prisma.appMembership.findMany({
        where: { userId: quemPede, appId: { in: ids } },
        select: { appId: true, role: true },
      }),
    ])
    const administrados = new Set([
      ...meus.map((a) => a.id),
      ...minhasMemberships.filter((m) => hasRole([m.role], 'admin')).map((m) => m.appId),
    ])
    return ids.every((id) => administrados.has(id))
  } catch {
    return false
  }
}

/**
 * O telefone decide para onde vai o código de recuperação. O próprio só troca
 * sendo admin global; o de outra pessoa segue `podeAgirSobre`.
 */
export async function podeGravarTelefone(
  prisma: Leitor,
  quemPede: string | null,
  appQueChama: string,
  alvoId: unknown,
): Promise<boolean> {
  try {
    if (!quemPede) return false
    if (typeof alvoId !== 'string' || !alvoId.trim()) return false
    if (quemPede === alvoId.trim()) return await ehAdminGlobal(prisma, quemPede)
    return await podeAgirSobre(prisma, quemPede, appQueChama, alvoId)
  } catch {
    return false
  }
}
