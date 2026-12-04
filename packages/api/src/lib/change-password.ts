import type { PrismaClient } from '@prisma/client'
import { gravarSenha, TX_SENHA } from './gravar-senha.js'
import { hashPassword, hashRefreshToken, seloDaSenha, signAccessToken, verifyPassword } from './crypto.js'

/**
 * Troca da senha de UM usuário, por ele mesmo.
 *
 * É uma operação inteira, e não uma função de "conferir senha" solta: um handler
 * que pudesse perguntar "esta senha confere?" para qualquer usuário viraria um
 * oráculo de senha. Aqui conferir, limitar tentativas, gravar e encerrar o resto
 * andam juntos, e a única resposta de "errou" é a que conta como tentativa.
 *
 * QUEM CHAMA passa o `userId` do PRÓPRIO usuário autenticado (JWT ou sessão do
 * portal), nunca um valor vindo do corpo da requisição.
 *
 * LIMITE DE TENTATIVAS: 5 senhas atuais erradas em 15 minutos, por usuário. O
 * contador vive na memória do processo (não há tabela para ele); reiniciar o
 * processo o zera. Com o limite atingido, nem a senha certa é aceita até a
 * janela esvaziar.
 *
 * O QUE ENCERRA: os tokens de renovação do usuário, menos o que o chamador
 * disse ser o dele (`manterRefreshToken`). Os JWT já emitidos deixam de valer
 * (levam o selo da senha antiga); quem trocou recebe um novo, com o selo novo.
 */
export const SENHA_MIN = 8
/** O bcrypt só usa os primeiros 72 bytes; acima disso a senha seria truncada em silêncio. */
export const SENHA_MAX_BYTES = 72
export const LIMITE_ERROS = 5
export const JANELA_MS = 15 * 60 * 1000

export type ResultadoTroca =
  | { ok: true; refreshTokensEncerrados: number; accessToken: string }
  | {
      ok: false
      codigo: 'invalida' | 'igual' | 'limite' | 'senha_atual' | 'nao_encontrado'
      esperaSegundos?: number
    }

const erros = new Map<string, number[]>()

function errosRecentes(userId: string, agora: number): number[] {
  const lista = (erros.get(userId) ?? []).filter((t) => agora - t < JANELA_MS)
  if (lista.length) erros.set(userId, lista)
  else erros.delete(userId)
  return lista
}

/** Para os testes. */
export function limparErrosDeTroca(): void {
  erros.clear()
}

export async function changeOwnPassword(
  prisma: PrismaClient,
  input: { userId: string; current: string; next: string; manterRefreshToken?: string },
  agora: () => number = Date.now,
): Promise<ResultadoTroca> {
  const { userId, current, next } = input
  if (typeof userId !== 'string' || !userId.trim()) return { ok: false, codigo: 'nao_encontrado' }
  if (
    typeof next !== 'string' ||
    next.length < SENHA_MIN ||
    Buffer.byteLength(next, 'utf8') > SENHA_MAX_BYTES
  ) {
    return { ok: false, codigo: 'invalida' }
  }
  if (typeof current !== 'string' || !current) return { ok: false, codigo: 'senha_atual' }
  if (next === current) return { ok: false, codigo: 'igual' }

  const t = agora()
  const recentes = errosRecentes(userId, t)
  if (recentes.length >= LIMITE_ERROS) {
    const esperaSegundos = Math.max(1, Math.ceil((recentes[0] + JANELA_MS - t) / 1000))
    return { ok: false, codigo: 'limite', esperaSegundos }
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, passwordHash: true },
  })
  if (!user) return { ok: false, codigo: 'nao_encontrado' }

  if (!(await verifyPassword(current, user.passwordHash))) {
    erros.set(userId, [...recentes, t])
    return { ok: false, codigo: 'senha_atual' }
  }
  erros.delete(userId)

  const passwordHash = await hashPassword(next)
  const manterHash = input.manterRefreshToken ? hashRefreshToken(input.manterRefreshToken) : null
  const { refreshEncerrados } = await prisma.$transaction(
    (tx) => gravarSenha(tx, userId, passwordHash, { manterHash, agora: new Date(t) }),
    TX_SENHA,
  )
  const accessToken = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(passwordHash) })
  return { ok: true, refreshTokensEncerrados: refreshEncerrados, accessToken }
}
