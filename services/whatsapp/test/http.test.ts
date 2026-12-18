import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { lerConfig } from '../src/config.js'
import { montarServidor } from '../src/http/subir.js'
import { registroCompleto } from '../src/rotas/registro.js'
import { bancoDeTeste } from './_pg.js'
import { Camada, MODELS_PLATAFORMA } from './legado/camada.js'
import { SEMENTE_PESSOAS } from './legado/pessoas.js'
import { T } from '../src/db/esquema.js'

const TOKEN = 't'.repeat(40)
let b: Awaited<ReturnType<typeof bancoDeTeste>>
let app: FastifyInstance

before(async () => {
  b = await bancoDeTeste()
  const config = lerConfig({ WA_DATABASE_URL: b.url, DATABASE_URL: 'postgres://nao-usado', REDIS_URL: 'redis://nao-usado', WA_INTERNAL_TOKEN: TOKEN }, 'api')
  const camada = new Camada(Date.now())
  for (const [k, v] of Object.entries(SEMENTE_PESSOAS)) camada.semear(k, v)
  app = montarServidor({
    config,
    pool: b.pool,
    ambiente: {
      pool: b.pool,
      registro: registroCompleto(),
      app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal' },
      plataforma: async () => ({ models: camada.models(MODELS_PLATAFORMA), secrets: { get: async () => null }, notify: async (n) => n }),
      rede: () => ({ fetch: async () => { throw new Error('sem rede no teste') } }),
    },
  })
  await T.motivos.criar(b.pool, { id: 'wcr_1', name: 'Resolvido', active: true, position: 0 })
})
after(async () => { await app.close(); await b.fechar() })

const executar = (payload: unknown, token: string | null = TOKEN) =>
  app.inject({ method: 'POST', url: '/executar', payload: payload as object, headers: token ? { 'x-wa-token': token } : {} })

test('/health responde sem token', async () => {
  const r = await app.inject({ method: 'GET', url: '/health' })
  assert.equal(r.statusCode, 200)
  assert.deepEqual(r.json(), { ok: true, banco: 'ok' })
})

test('sem token, ou com token errado, é 401 e a rota não roda', async () => {
  for (const t of [null, 'x'.repeat(40), TOKEN.slice(1)]) {
    const r = await executar({ chave: 'GET /whatsapp/close-reasons', user: { id: 'u_adm' } }, t)
    assert.equal(r.statusCode, 401)
  }
})

test('envelope inválido é 400', async () => {
  const r = await executar({ chave: 1 })
  assert.equal(r.statusCode, 400)
})

test('rota que o serviço não tem volta 404 dentro do envelope', async () => {
  const r = await executar({ chave: 'GET /whatsapp/nao-existe' })
  assert.equal(r.statusCode, 200)
  assert.equal(r.json().status, 404)
  assert.equal(r.json().naoTenho, true)
})

test('repasse de ponta a ponta: guarda, rota e resposta no envelope', async () => {
  const ok = await executar({ chave: 'GET /whatsapp/close-reasons', user: { id: 'u_sup' } })
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(ok.json(), { status: 200, headers: {}, body: { success: true, data: [{ id: 'wcr_1', name: 'Resolvido' }] } })
  const porSessao = await executar({ chave: 'GET /whatsapp/close-reasons', headers: { 'x-portal-sessao': 'ok.v1' } })
  assert.equal(porSessao.json().status, 200)
  const semPessoa = await executar({ chave: 'GET /whatsapp/close-reasons' })
  assert.deepEqual(semPessoa.json().body, { success: false, error: 'Requer sessão do portal' })
  const usuario = await executar({ chave: 'GET /whatsapp/close-reasons', user: { id: 'u_usr' } })
  assert.equal(usuario.json().status, 403)
})
