/**
 * Conta de WhatsApp da conversa: o token de cada conta e a trava por id.
 *
 * Duas leituras de "qual é a conta" coexistem nos handlers e NÃO são iguais
 * num caso de borda:
 *   - `_contaDaConversaAcesso` (a das travas, = `contaDaConversa` de
 *     nucleo/guarda.ts): `String(c.conta_id || c.contaId || "")`;
 *   - `_contaDaConversa` (a do token, aqui `contaDoToken`):
 *     `String(c.conta_id || c.contaId)` sem o `|| ""` — com um valor falso que
 *     não é null nem undefined nos dois campos (`conta_id: 0, contaId: 0`), ela
 *     dá "0", e a de acesso dá "default".
 * Cada rota continua usando a que usava.
 */
import { T } from '../db/esquema.js'
import type { Contexto, Resposta } from '../nucleo/contexto.js'
import { barrarPorConta } from '../nucleo/guarda.js'

/** `_contaOuDefault` (432, 434, 464, 471, 485, 490i, 490l, 490m; 490n com `CONTA_DEFAULT = "default"`, igual). */
export function contaOuDefault(cru: unknown): string {
  const t = String(cru == null ? '' : cru).trim()
  return t || 'default'
}

/** `_contaDaConversa` (mesmos handlers): a conta cujo token responde a conversa. */
export function contaDoToken(c: unknown): string {
  const o = c as { conta_id?: unknown; contaId?: unknown } | null | undefined
  return contaOuDefault(o && (o.conta_id || o.contaId))
}

/**
 * `_tokenDaConta` (as duas variantes, 5307faa0 em 8 handlers e 058f4eb7 em
 * 490n, só diferem pela constante `CONTA_DEFAULT`, que vale "default"):
 * conta nomeada lê `whatsapp_token_<id>`; sem ele, ou na default, o
 * `whatsapp_token`. Erro do cofre é engolido nas duas leituras (vira `null`).
 */
export async function tokenDaConta(ctx: Pick<Contexto, 'plat'>, contaId: unknown): Promise<string | null> {
  const id = contaOuDefault(contaId)
  if (id !== 'default') {
    try {
      const proprio = await ctx.plat.secrets.get('whatsapp_token_' + id)
      if (proprio) return proprio
    } catch {
      /* cai no token único */
    }
  }
  try {
    return await ctx.plat.secrets.get('whatsapp_token')
  } catch {
    /* sem cofre: sem token */
  }
  return null
}

/**
 * `_barrarPorContaPorId` (1545feab em 429/434/435/437/467/470; b5b0b61d em
 * 436/490d/490l). As duas variantes dão o mesmo resultado: a segunda só
 * repete à mão o `_perfilDeQuemChamou` e usa `_podeVerContaX`, com as mesmas
 * tabelas de nível e apelido.
 *
 * Sem id: passa (`null`), como hoje. Leitura que falha conta como conversa
 * ausente (404). O resto é `barrarPorConta`.
 */
export async function barrarPorContaPorId(ctx: Contexto, convId: unknown): Promise<Resposta | null> {
  if (!convId) return null
  let conv: unknown = null
  try {
    conv = await T.conversas.porId(ctx.db, String(convId))
  } catch {
    conv = null
  }
  return barrarPorConta(ctx, conv)
}
