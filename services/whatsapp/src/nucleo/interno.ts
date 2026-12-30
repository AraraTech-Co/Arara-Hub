/**
 * Contexto das chamadas que não vêm de HTTP: o worker da fila e o agendador.
 *
 * `agendadorInterno` só existe aqui. O repasse da API monta o contexto pelo
 * envelope (`http/executar.ts`), que não tem esse campo: não há como uma
 * chamada de fora se passar pelo agendador.
 */
import type { Pool } from 'pg'
import type { App } from '../plataforma/real.js'
import type { Contexto, Plataforma, Rede } from './contexto.js'

export type Base = {
  pool: Pool
  app: App
  plataforma: (ator: string | null) => Promise<Plataforma>
  rede: () => Rede
  relogio?: () => number
  log: Contexto['log']
}

export async function contextoInterno(base: Base, body: unknown = {}): Promise<Contexto> {
  return {
    method: 'POST',
    params: {},
    query: {},
    body,
    rawBody: null,
    files: null,
    filesTruncated: false,
    headers: {},
    user: { type: 'agendador', appSlug: base.app.slug },
    app: base.app,
    db: base.pool,
    plat: await base.plataforma(null),
    rede: base.rede(),
    relogio: { agora: base.relogio ?? Date.now },
    log: base.log,
    agendadorInterno: true,
  }
}
