import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { derivarChave } from './app-secrets.js'
import { SENHA_MAX_BYTES, SENHA_MIN } from './change-password.js'
import { hashPassword } from './crypto.js'
import { canonicalEmail } from './email-aliases.js'
import { gravarSenha, idDaRecuperacao, MODEL_RECUPERACAO, TX_SENHA } from './gravar-senha.js'

/**
 * Recuperação de senha por código. Uma linha por conta em `model_records`, fora de `ctx.models`:
 *   n  identificador do pedido     c  HMAC do código      x  validade (ms)
 *   e  tentativas deste código     u  usado
 *   p  horários dos pedidos        h  horários das tentativas
 * As janelas são deslizantes e todo limite é conferido na mesma instrução que grava.
 * O relógio é um só (`agora`, em ms), passado por parâmetro a todas as instruções.
 */
export const VALIDADE_MS = 10 * 60 * 1000
export const PEDIDOS_POR_HORA = 3
export const TENTATIVAS_POR_CODIGO = 5
export const TENTATIVAS_POR_DIA = 15
const HORA_MS = 60 * 60 * 1000
const DIA_MS = 24 * HORA_MS
/** Separa esta chave de qualquer outro uso da chave mestra. */
const ROTULO = 'arara/senha-codigo/v1'

type App = { id: string; slug: string }
type Relogio = () => number
/** Recusa é valor de retorno; exceção é falha (o chamador responde 502). */
export type ResultadoRecuperacao = { ok: true } | { ok: false; motivo: 'senha' | 'codigo' }

function hmacDoCodigo(userId: string, pedido: string, codigo: string): Buffer {
  return createHmac('sha256', derivarChave(ROTULO))
    .update(JSON.stringify([userId, pedido, codigo]))
    .digest()
}

/** A conta, como o login a acha: alias primeiro, depois o e-mail exato. Só conta ativa. */
async function contaAtiva(prisma: PrismaClient, email: unknown): Promise<string | null> {
  if (typeof email !== 'string' || !email.trim()) return null
  const digitado = email.trim().toLowerCase()
  // Caractere de controle ou par incompleto não existe em e-mail, e o banco não o aceita.
  if (/[\p{Cc}\p{Cs}]/u.test(digitado)) return null
  const canonico = canonicalEmail(digitado)
  const conta =
    (await prisma.user.findUnique({ where: { email: canonico } })) ??
    (canonico !== digitado
      ? await prisma.user.findUnique({ where: { email: digitado } })
      : null)
  return conta && conta.status === 'active' ? conta.id : null
}

/** `null`: sem conta ativa ou teto de pedidos atingido. O código só existe no retorno. */
export async function pedirCodigo(
  prisma: PrismaClient,
  app: App,
  input: { email: string },
  agora: Relogio = Date.now,
): Promise<{ userId: string; codigo: string } | null> {
  const userId = await contaAtiva(prisma, input?.email)
  if (!userId) return null

  const t = agora()
  const pedido = randomBytes(16).toString('hex')
  const codigo = String(randomInt(100_000, 1_000_000))
  const hmac = hmacDoCodigo(userId, pedido, codigo).toString('hex')
  const gravadas = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO model_records AS m (id, app_id, model_name, data, created_at, updated_at)
    VALUES (
      ${idDaRecuperacao(userId)}, ${app.id}, ${MODEL_RECUPERACAO},
      jsonb_build_object('n', ${pedido}::text, 'c', ${hmac}::text, 'x', ${t + VALIDADE_MS}::float8,
        'e', 0, 'u', false, 'p', jsonb_build_array(${t}::float8), 'h', '[]'::jsonb),
      now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
    ON CONFLICT (id) DO UPDATE SET
      updated_at = now() AT TIME ZONE 'UTC',
      data = m.data || jsonb_build_object('n', ${pedido}::text, 'c', ${hmac}::text,
        'x', ${t + VALIDADE_MS}::float8, 'e', 0, 'u', false,
        'p', (SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM jsonb_array_elements(m.data->'p') v
               WHERE v::text::float8 > ${t - HORA_MS}::float8) || jsonb_build_array(${t}::float8))
     WHERE m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}
       AND (SELECT count(*) FROM jsonb_array_elements(m.data->'p') v
             WHERE v::text::float8 > ${t - HORA_MS}::float8) < ${PEDIDOS_POR_HORA}
    RETURNING m.id`
  return gravadas.length === 1 ? { userId, codigo } : null
}

class Recusada extends Error {}

export async function redefinirComCodigo(
  prisma: PrismaClient,
  app: App,
  input: { email: string; codigo: string; senha: string },
  agora: Relogio = Date.now,
): Promise<ResultadoRecuperacao> {
  const { email, codigo, senha } = input ?? {}
  if (
    typeof senha !== 'string' ||
    senha.length < SENHA_MIN ||
    Buffer.byteLength(senha, 'utf8') > SENHA_MAX_BYTES
  ) {
    return { ok: false, motivo: 'senha' }
  }
  if (typeof codigo !== 'string' || !/^[0-9]{6}$/.test(codigo)) return { ok: false, motivo: 'codigo' }

  const userId = await contaAtiva(prisma, email)
  if (!userId) return { ok: false, motivo: 'codigo' }

  // Reserva a tentativa ANTES de conferir, já confirmada no banco: o acerto também conta.
  const t = agora()
  const id = idDaRecuperacao(userId)
  const reservadas = await prisma.$queryRaw<{ n: string; c: string }[]>`
    UPDATE model_records m
       SET updated_at = now() AT TIME ZONE 'UTC',
           data = m.data || jsonb_build_object(
             'e', (m.data->>'e')::int + 1,
             'h', (SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM jsonb_array_elements(m.data->'h') v
                    WHERE v::text::float8 > ${t - DIA_MS}::float8) || jsonb_build_array(${t}::float8))
     WHERE m.id = ${id} AND m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}
       AND m.data->>'u' = 'false'
       AND (m.data->>'x')::float8 > ${t}::float8
       AND (m.data->>'e')::int < ${TENTATIVAS_POR_CODIGO}
       AND (SELECT count(*) FROM jsonb_array_elements(m.data->'h') v
             WHERE v::text::float8 > ${t - DIA_MS}::float8) < ${TENTATIVAS_POR_DIA}
    RETURNING m.data->>'n' AS n, m.data->>'c' AS c`
  if (reservadas.length !== 1) return { ok: false, motivo: 'codigo' }

  const { n: pedido, c } = reservadas[0]
  const esperado = Buffer.from(c, 'hex')
  const recebido = hmacDoCodigo(userId, pedido, codigo)
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) {
    return { ok: false, motivo: 'codigo' }
  }

  // Fora da transação: o hash é lento e a conta fica travada enquanto ela durar.
  const passwordHash = await hashPassword(senha)
  try {
    await prisma.$transaction(async (tx) => {
      const contas = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM users WHERE id = ${userId} FOR UPDATE`
      if (contas.length !== 1 || contas[0].status !== 'active') throw new Recusada()

      const consumidas = await tx.$executeRaw`
        UPDATE model_records
           SET data = data || '{"u": true, "h": []}'::jsonb, updated_at = now() AT TIME ZONE 'UTC'
         WHERE id = ${id} AND app_id = ${app.id} AND model_name = ${MODEL_RECUPERACAO}
           AND data->>'u' = 'false' AND data->>'n' = ${pedido}`
      if (consumidas !== 1) throw new Recusada()

      await gravarSenha(tx, userId, passwordHash)
      // Zero é legítimo nos dois encerramentos abaixo: a conta pode não ter nada aberto.
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(agora()) },
      })
      // As sessões do portal da conta são apagadas.
      const defs = await tx.modelDef.findMany({
        where: { appId: app.id, name: { in: ['Sessao', `${app.slug}-Sessao`] } },
        select: { name: true },
      })
      if (defs.length === 0) throw new Error('redefinirComCodigo: model de sessão não encontrado')
      const nomes = defs.map((d) => d.name)
      await tx.$executeRaw`
        DELETE FROM model_records
         WHERE app_id = ${app.id} AND model_name = ANY(${nomes}) AND data->>'user_id' = ${userId}`
    }, TX_SENHA)
  } catch (e) {
    if (e instanceof Recusada) return { ok: false, motivo: 'codigo' }
    throw e
  }
  return { ok: true }
}
