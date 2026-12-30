/**
 * O repasse da API.
 *
 * A API continua sendo a porta: casa a rota, autentica (JWT, chave, segredo
 * do webhook) e monta o `ctx.user` como sempre. Com `WA_SERVICO=1`, em vez de
 * chamar o handler ela manda o pedido para cá num envelope, e devolve ao
 * cliente o status, os cabeçalhos e o corpo que voltarem — o mesmo
 * `reply.status(r.status).send(r.body)` de hoje.
 *
 * O HTTP desta chamada é sempre 200 quando a rota rodou (mesmo que ela
 * responda 4xx/5xx): status diferente de 200 aqui é falha de transporte, e a
 * API trata como serviço fora do ar.
 */
import { z } from 'zod'
import type { Pool } from 'pg'
import type { App } from '../plataforma/real.js'
import type { Fila } from '../fila/fila.js'
import type { Contexto, Plataforma, Rede, Resposta } from '../nucleo/contexto.js'
import { executarRota, naoEncontrada, type Registro } from '../nucleo/rota.js'

export const Envelope = z.object({
  /** `MÉTODO /caminho/:param`, exatamente o `path` da rota que a API casou. */
  chave: z.string().min(3).max(300),
  params: z.record(z.string()).default({}),
  query: z.record(z.unknown()).default({}),
  body: z.unknown().optional(),
  rawBody: z.string().nullable().default(null),
  files: z.array(z.object({
    field: z.string(), filename: z.string(), contentType: z.string(), size: z.number(), data: z.string().optional(),
  })).nullable().default(null),
  filesTruncated: z.boolean().default(false),
  /** Só os cabeçalhos que as rotas do WhatsApp leem (hoje, `x-portal-sessao`). */
  headers: z.record(z.string()).default({}),
  /** O `ctx.user` que a API montou. */
  user: z.unknown().optional(),
})
export type Envelope = z.infer<typeof Envelope>

export type Ambiente = {
  pool: Pool
  registro: Registro
  app: App
  plataforma: (ator: string | null) => Promise<Plataforma>
  rede: () => Rede
  relogio?: () => number
  log: Contexto['log']
  /** A fila, para as rotas que enfileiram (a entrada do webhook). */
  fila?: Fila
}

function atorDe(user: unknown): string | null {
  // O mesmo critério do `notify` da API: só `user.id`.
  if (user && typeof user === 'object' && 'id' in user) return String((user as { id?: unknown }).id || '') || null
  return null
}

/** `naoTenho`: a API usa o handler de sempre para esta rota. */
export async function executarEnvelope(amb: Ambiente, e: Envelope): Promise<Resposta & { naoTenho?: true }> {
  const rota = amb.registro.achar(e.chave)
  if (!rota) return { ...naoEncontrada(e.chave), naoTenho: true }
  const ctx: Contexto = {
    method: e.chave.split(' ')[0],
    params: e.params,
    query: e.query,
    body: e.body ?? null,
    rawBody: e.rawBody,
    files: e.files,
    filesTruncated: e.filesTruncated,
    headers: e.headers,
    user: e.user ?? null,
    app: amb.app,
    db: amb.pool,
    plat: await amb.plataforma(atorDe(e.user)),
    rede: amb.rede(),
    relogio: { agora: amb.relogio ?? Date.now },
    log: amb.log,
    fila: amb.fila,
  }
  return executarRota(rota, ctx)
}
