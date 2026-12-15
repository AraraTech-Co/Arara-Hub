/**
 * Servidor HTTP interno do serviço. Não tem porta no host: só a API o alcança,
 * pela rede `arara_net`, e toda rota exceto `/health` exige o token interno.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from '../config.js'
import { criarPool, type Pool } from '../db/pool.js'
import { PlataformaReal } from '../plataforma/real.js'
import { registroCompleto } from '../rotas/registro.js'
import { Envelope, executarEnvelope, type Ambiente } from './executar.js'
import { CABECALHO_TOKEN, tokenConfere } from './token-interno.js'

export type Dependencias = {
  config: Config
  pool: Pool
  /** O que o repasse precisa; sem ele, só `/health` existe (teste de subida). */
  ambiente?: Omit<Ambiente, 'log'>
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

  if (deps.ambiente) {
    const amb: Ambiente = { ...deps.ambiente, log: app.log }
    app.post('/executar', async (req, reply) => {
      const e = Envelope.safeParse(req.body)
      if (!e.success) return reply.status(400).send({ success: false, error: 'Envelope inválido' })
      const r = await executarEnvelope(amb, e.data)
      return reply.status(200).send({ status: r.status, headers: r.headers ?? {}, body: r.body ?? null, ...(r.naoTenho ? { naoTenho: true } : {}) })
    })
  }

  return app
}

export async function subirApi(config: Config): Promise<void> {
  const pool = criarPool(config.waDatabaseUrl)
  const plataforma = await PlataformaReal.abrir(config.plataformaDatabaseUrl, config.appSlug)
  const app = montarServidor({
    config,
    pool,
    ambiente: {
      pool,
      registro: registroCompleto(),
      app: plataforma.app,
      plataforma: (ator) => plataforma.paraRequisicao(ator),
      rede: () => plataforma.rede(),
    },
  })
  app.addHook('onClose', async () => {
    await pool.end()
    await plataforma.fechar()
  })
  await app.listen({ port: config.porta, host: config.host })
}
