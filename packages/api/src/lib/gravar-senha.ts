import type { Prisma } from '@prisma/client'
import { PREFIXO_RESERVADO } from './reserved-models.js'
import { encerrarSessoesDoPortal } from './sessoes-do-portal.js'

/** Onde fica o pedido de recuperação de uma conta: uma linha por conta, pela chave primária. */
export const MODEL_RECUPERACAO = `${PREFIXO_RESERVADO}senha`
export const idDaRecuperacao = (userId: string): string => `nucleo_senha_${userId}`

/**
 * Grava a senha de UMA conta, dentro da transação de quem chama, invalida o código de
 * recuperação pendente dela e encerra a renovação de login (refresh tokens) da conta,
 * menos a do `manterHash`, se vier. Ordem de trava: conta, depois o resto — a mesma do
 * login e da renovação, que por isso acontecem antes ou depois disto, nunca no meio.
 * Quem chama faz o hash ANTES de abrir a transação.
 */
export async function gravarSenha(
  tx: Prisma.TransactionClient,
  userId: string,
  passwordHash: string,
  opcoes: { manterHash?: string | null; agora?: Date; encerrarSessoesDoPortal?: boolean } = {},
): Promise<{ refreshEncerrados: number; sessoesEncerradas: number }> {
  const travadas = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId} FOR UPDATE`
  if (travadas.length !== 1) throw new Error('gravarSenha: conta não encontrada')

  const { count } = await tx.user.updateMany({ where: { id: userId }, data: { passwordHash } })
  if (count !== 1) throw new Error('gravarSenha: a conta não foi gravada')

  // Zero linhas aqui é legítimo: a maioria das contas não tem código pendente.
  await tx.$executeRaw`
    UPDATE model_records
       SET data = data || '{"u": true}'::jsonb, updated_at = now() AT TIME ZONE 'UTC'
     WHERE id = ${idDaRecuperacao(userId)} AND model_name = ${MODEL_RECUPERACAO}
       AND data->>'u' = 'false'`

  const { manterHash } = opcoes
  const encerrados = await tx.refreshToken.updateMany({
    where: { userId, revokedAt: null, ...(manterHash ? { tokenHash: { not: manterHash } } : {}) },
    data: { revokedAt: opcoes.agora ?? new Date() },
  })
  // Redefinição por outra pessoa e recuperação: as sessões do portal também caem.
  const sessoesEncerradas = opcoes.encerrarSessoesDoPortal ? await encerrarSessoesDoPortal(tx, userId) : 0
  return { refreshEncerrados: encerrados.count, sessoesEncerradas }
}

export const TX_SENHA = { maxWait: 5_000, timeout: 10_000 }
