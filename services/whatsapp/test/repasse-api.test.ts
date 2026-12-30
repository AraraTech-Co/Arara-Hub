/**
 * O repasse da API (packages/api/src/lib/repasse-whatsapp.ts) contra o
 * servidor de verdade deste serviço, por HTTP: a chave desligada não repassa,
 * a rota repassada volta igual, a rota que o serviço não tem volta para o
 * handler de sempre, e credencial errada ou serviço fora do ar viram falha.
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { configDoRepasse, ehRotaDoServico, repassar } from '../../../packages/api/src/lib/repasse-whatsapp.js'
import { lerConfig } from '../src/config.js'
import { montarServidor } from '../src/http/subir.js'
import { registroCompleto } from '../src/rotas/registro.js'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'
import { Camada, MODELS_PLATAFORMA } from './legado/camada.js'
import { SEMENTE_PESSOAS } from './legado/pessoas.js'

const TOKEN = 'k'.repeat(48)
let b: Awaited<ReturnType<typeof bancoDeTeste>>
let app: FastifyInstance
let url = ''

before(async () => {
  b = await bancoDeTeste()
  const config = lerConfig({ WA_DATABASE_URL: b.url, DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', WA_INTERNAL_TOKEN: TOKEN }, 'api')
  const camada = new Camada(Date.now())
  for (const [k, v] of Object.entries(SEMENTE_PESSOAS)) camada.semear(k, v)
  app = montarServidor({
    config, pool: b.pool,
    ambiente: {
      pool: b.pool, registro: registroCompleto(), app: { id: 'a', slug: 'portal-suporte', name: 'P' },
      plataforma: async () => ({ models: camada.models(MODELS_PLATAFORMA), secrets: { get: async () => null }, notify: async (n) => n }),
      rede: () => ({ fetch: async () => { throw new Error('sem rede') } }),
    },
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const end = app.server.address() as { port: number }
  url = `http://127.0.0.1:${end.port}`
  await T.tags.criar(b.pool, { id: 'wat_1', name: 'VIP', color: '#f00', active: true })
})
after(async () => { await app.close(); await b.fechar() })

const pedido = (over: Record<string, unknown> = {}) => ({
  method: 'GET', caminhoDaRota: '/whatsapp/tags', params: {}, query: {}, body: null, rawBody: null,
  files: null, filesTruncated: false, headers: { 'x-portal-sessao': 'ok.v1', authorization: 'Bearer nao-vai' }, user: null, ...over,
})

test('a chave: desligada por padrão, e só com URL e token completos', () => {
  assert.equal(configDoRepasse({}), null)
  assert.equal(configDoRepasse({ WA_SERVICO: '0', WA_SERVICO_URL: url, WA_INTERNAL_TOKEN: TOKEN }), null)
  assert.equal(configDoRepasse({ WA_SERVICO: '1', WA_INTERNAL_TOKEN: TOKEN }), null)
  assert.equal(configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: url, WA_INTERNAL_TOKEN: 'curto' }), null)
  assert.deepEqual(configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: url + '/', WA_INTERNAL_TOKEN: TOKEN }), { url, token: TOKEN, timeoutMs: 30000 })
})

test('só as rotas /whatsapp do portal de suporte vão para o serviço', () => {
  assert.equal(ehRotaDoServico('portal-suporte', '/whatsapp'), true)
  assert.equal(ehRotaDoServico('portal-suporte', '/whatsapp/:id/messages'), true)
  assert.equal(ehRotaDoServico('portal-suporte', '/whatsapp-x'), false)
  assert.equal(ehRotaDoServico('portal-suporte', '/tickets'), false)
  assert.equal(ehRotaDoServico('portal-crm', '/whatsapp'), false)
})

test('rota repassada volta com o status e o corpo da rota; só a sessão do portal atravessa', async () => {
  const cfg = configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: url, WA_INTERNAL_TOKEN: TOKEN })!
  const r = await repassar(cfg, pedido())
  assert.deepEqual(r, { tipo: 'resposta', status: 200, headers: {}, body: { success: true, data: [{ id: 'wat_1', name: 'VIP', color: '#f00', active: true }] } })
  const negado = await repassar(cfg, pedido({ headers: {}, user: { id: 'u_usr' } }))
  assert.deepEqual(negado, { tipo: 'resposta', status: 403, headers: {}, body: { success: false, error: 'Sem permissão para esta operação' } })
})

test('rota que o serviço não tem: naoTenho (a API usa o handler de sempre)', async () => {
  const cfg = configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: url, WA_INTERNAL_TOKEN: TOKEN })!
  assert.deepEqual(await repassar(cfg, pedido({ caminhoDaRota: '/whatsapp/nao-existe' })), { tipo: 'naoTenho' })
})

test('token errado e serviço fora do ar viram falha (a API responde 502)', async () => {
  const errado = configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: url, WA_INTERNAL_TOKEN: 'z'.repeat(48) })!
  assert.deepEqual(await repassar(errado, pedido()), { tipo: 'falhou', motivo: 'HTTP 401' })
  const fora = configDoRepasse({ WA_SERVICO: '1', WA_SERVICO_URL: 'http://127.0.0.1:1', WA_INTERNAL_TOKEN: TOKEN })!
  assert.deepEqual(await repassar(fora, pedido()), { tipo: 'falhou', motivo: 'sem conexão' })
})
