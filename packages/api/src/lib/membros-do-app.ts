import type { PrismaClient } from '@prisma/client'

export type MembroDoApp = { id: string; name: string }

type Leitor = Pick<PrismaClient, 'app' | 'appMembership' | 'user'>

/** Teto de leitura: um app com mais membros que isso devolve só os primeiros. */
export const MEMBROS_DO_APP_TETO = 1000

/**
 * Pessoas ativas com acesso ao app que chama: quem tem membership e o dono.
 * Só nome e id (nome vazio usa o e-mail), em ordem de nome. Só para chamada com
 * pessoa: a chave de API do app não lista ninguém. O app é o da rota, nunca um
 * que o handler escolha.
 */
export async function membrosDoApp(prisma: Leitor, appId: string, quemPede: string | null): Promise<MembroDoApp[]> {
  if (!quemPede) throw new Error('users.membrosDoApp: só para chamada com pessoa')
  const app = await prisma.app.findUnique({ where: { id: appId }, select: { ownerId: true } })
  if (!app) return []
  const linhas = await prisma.appMembership.findMany({
    where: { appId },
    select: { user: { select: { id: true, name: true, email: true, status: true } } },
    orderBy: { createdAt: 'asc' },
    take: MEMBROS_DO_APP_TETO,
  })
  const pessoas = linhas.map((l) => l.user)
  const dono = await prisma.user.findUnique({
    where: { id: app.ownerId },
    select: { id: true, name: true, email: true, status: true },
  })
  if (dono) pessoas.push(dono)

  const vistos = new Set<string>()
  const lista: MembroDoApp[] = []
  for (const p of pessoas) {
    if (!p || p.status !== 'active' || vistos.has(p.id)) continue
    vistos.add(p.id)
    const nome = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : p.email
    lista.push({ id: p.id, name: nome })
  }
  lista.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  return lista
}
