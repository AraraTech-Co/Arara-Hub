/**
 * Servidor HTTP interno do serviço. Não tem porta no host: só a API o alcança,
 * pela rede `arara_net`, e toda rota exceto `/health` exige o token interno.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from '../config.js'
import { criarPool, type Pool } from '../db/pool.js'
import { CABECALHO_TOKEN, tokenConfere } from './token-interno.js'

export type Dependencias = {
  config: Config
  pool: Pool
  /** Saúde do que o processo depende além do banco (Redis, filas). */
  saudeExtra?: () => Promise<Record<string, unknown>>
}

export function montarServidor(deps: Dependencias): FastifyInstance {
  const app = Fastify({
    logger: { level: process.env.WA_LOG_LEVEL || 'info' },
    // Anexo em base64 no corpo: o mesmo teto da API.
    bodyLimit: 32 * 1024 * 1024,
  })

  app.addHook('onRequest', async (req, reply) => {
    if (req.url === '/health') return
    if (!tokenConfere(req.headers[CABECALHO_TOKEN], deps.config.tokenInterno)) {
      return reply.status(401).send({ success: false, error: 'Chamada interna sem credencial' })
    }
  })

  app.get('/health', async (_req, reply) => {
    const saida: Record<string, unknown> = { ok: true }
    try {
      await deps.pool.query('SELECT 1')
      saida.banco = 'ok'
    } catch {
      saida.ok = false
      saida.banco = 'falhou'
    }
    if (deps.saudeExtra) {
      try {
        Object.assign(saida, await deps.saudeExtra())
      } catch {
        saida.ok = false
      }
    }
    return reply.status(saida.ok ? 200 : 503).send(saida)
  })

  return app
}

export async function subirApi(config: Config): Promise<void> {
  const pool = criarPool(config.waDatabaseUrl)
  const app = montarServidor({ config, pool })
  app.addHook('onClose', async () => { await pool.end() })
  await app.listen({ port: config.porta, host: config.host })
}
