import type { Prisma } from '@prisma/client'

/** O app que guarda as sessões do portal, e os nomes possíveis do model delas. */
export const APP_DAS_SESSOES = 'portal-suporte'
const NOMES_DO_MODEL = ['Sessao', `${APP_DAS_SESSOES}-Sessao`]

/**
 * Apaga as sessões do portal de UMA conta, dentro da transação de quem chama.
 * Sem o app ou sem o model, apaga zero, sem erro. Só linhas do app do portal, do model
 * de sessão e daquela conta.
 */
export async function encerrarSessoesDoPortal(tx: Prisma.TransactionClient, userId: string): Promise<number> {
  const app = await tx.app.findUnique({ where: { slug: APP_DAS_SESSOES }, select: { id: true } })
  if (!app) return 0
  const defs = await tx.modelDef.findMany({
    where: { appId: app.id, name: { in: NOMES_DO_MODEL } },
    select: { name: true },
  })
  if (defs.length === 0) return 0
  const nomes = defs.map((d) => d.name)
  return tx.$executeRaw`
    DELETE FROM model_records
     WHERE app_id = ${app.id} AND model_name = ANY(${nomes}) AND data->>'user_id' = ${userId}`
}
