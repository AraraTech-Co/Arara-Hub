import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import pg from 'pg'
import { copiar } from '../scripts/copiar-historico.js'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'

const ADMIN = process.env.WA_TESTE_PG_ADMIN || 'postgres://postgres:teste@127.0.0.1:25432/postgres'
let destino: Awaited<ReturnType<typeof bancoDeTeste>>
let plataforma: pg.Pool
let nomePlat = ''

before(async () => {
  destino = await bancoDeTeste()
  nomePlat = 'plat_' + Math.random().toString(36).slice(2, 8)
  const a = new pg.Client({ connectionString: ADMIN }); await a.connect()
  await a.query(`CREATE DATABASE ${nomePlat}`); await a.end()
  const url = ADMIN.replace(/\/[^/]*$/, '/' + nomePlat)
  const setup = new pg.Client({ connectionString: url }); await setup.connect()
  await setup.query(`CREATE TABLE apps (id text PRIMARY KEY, slug text UNIQUE)`)
  await setup.query(`CREATE TABLE model_records (id text PRIMARY KEY, app_id text, model_name text, data jsonb, created_at timestamp, updated_at timestamp)`)
  await setup.query(`INSERT INTO apps VALUES ('app1','portal-suporte'), ('app2','portal-crm')`)
  const ins = (id: string, app: string, model: string, data: unknown, em: string) =>
    setup.query(`INSERT INTO model_records VALUES ($1,$2,$3,$4,$5,$5)`, [id, app, model, JSON.stringify(data), em])
  // Criadas fora de ordem de id: a ordem que vale é created_at.
  await ins('pk3', 'app1', 'portal-suporte-WhatsAppConversation', { id: 'wac_c', remote_jid: '553', status: 'open', unread_count: 1, resposta_1: 'X', created_at: '2026-01-03T00:00:00.000Z' }, '2026-01-03 00:00:00')
  await ins('pk1', 'app1', 'portal-suporte-WhatsAppConversation', { id: 'wac_a', remote_jid: '551', status: 'closed', contact_name: null }, '2026-01-01 00:00:00')
  await ins('pk2', 'app1', 'portal-suporte-WhatsAppConversation', { remote_jid: '552' }, '2026-01-02 00:00:00')
  await ins('pk4', 'app1', 'portal-suporte-WhatsAppMessage', { id: 'wam_1', conversation_id: 'wac_a', body: 'oi', media_data: 'arquivo:abc.jpg' }, '2026-01-01 00:00:01')
  await ins('pk5', 'app1', 'portal-suporte-WhatsAppMessage', { id: 'wam_2', conversation_id: 'wac_a', media_data: 'data:image/png;base64,AAAA' }, '2026-01-01 00:00:02')
  await ins('pk9', 'app1', 'portal-suporte-WhatsAppMessage', { id: 'wam_3', conversationId: 'wac_a', body: 'só camelCase' }, '2026-01-01 00:00:03')
  await ins('pk6', 'app1', 'portal-suporte-WaFlow', { id: 'velho' }, '2026-01-01 00:00:00')
  await ins('pk7', 'app2', 'portal-crm-WhatsAppConversation', { id: 'outro_app' }, '2026-01-01 00:00:00')
  await ins('pk8', 'app1', 'portal-suporte-Ticket', { id: 'tk1' }, '2026-01-01 00:00:00')
  await setup.end()
  plataforma = new pg.Pool({ connectionString: url, max: 2, options: '-c default_transaction_read_only=on' })
})
after(async () => {
  await plataforma.end(); await destino.fechar()
  const a = new pg.Client({ connectionString: ADMIN }); await a.connect()
  await a.query(`DROP DATABASE IF EXISTS ${nomePlat} WITH (FORCE)`); await a.end()
})

const rodar = (soContar = false) => {
  const linhas: string[] = []
  const anexos: string[] = []
  return copiar({
    plataforma, destino: destino.pool, slug: 'portal-suporte', soContar, log: (l) => linhas.push(l),
    anexoParaDisco: async (v) => { anexos.push(v); return 'arquivo:novo.png' },
  }).then((r) => ({ ...r, linhas, anexos }))
}

test('a sessão da plataforma não aceita escrita', async () => {
  await assert.rejects(plataforma.query(`INSERT INTO apps VALUES ('x','y')`), /read-only/)
})

test('--contar não grava nada', async () => {
  const r = await rodar(true)
  assert.equal(r.contagens.find((c) => c.model === 'WhatsAppConversation')!.origem, 3)
  assert.equal(await T.conversas.contar(destino.pool), 0)
})

test('copia só o app pedido, na ordem de criação, igual campo a campo, e avisa o model que não conhece', async () => {
  const r = await rodar()
  assert.equal(r.ok, true)
  assert.deepEqual(r.naoMapeados, ['portal-suporte-WaFlow'])
  const convs = await T.conversas.buscar(destino.pool, {}, { ordem: 'seq asc' })
  assert.deepEqual(convs.map((c) => c.id), ['wac_a', 'pk2', 'wac_c'])
  const c = await T.conversas.porId(destino.pool, 'wac_c')
  const { createdAt, updatedAt, ...semApelidos } = c!
  void createdAt; void updatedAt
  assert.deepEqual(semApelidos, { id: 'wac_c', remote_jid: '553', status: 'open', unread_count: 1, resposta_1: 'X', created_at: '2026-01-03T00:00:00.000Z', updated_at: '2026-01-03T00:00:00.000Z' })
  assert.equal('contact_name' in (await T.conversas.porId(destino.pool, 'wac_a'))!, true)
  // Sem carimbo na linha: recebe o do registro, em UTC (o processo pode estar em outro fuso).
  const semCarimbo = await T.conversas.porId(destino.pool, 'pk2')
  assert.equal(semCarimbo!.created_at, '2026-01-02T00:00:00.000Z')
  assert.equal(semCarimbo!.updated_at, '2026-01-02T00:00:00.000Z')
  const msgs = await T.mensagens.buscar(destino.pool, {}, { ordem: 'seq asc' })
  assert.deepEqual(msgs.map((m) => m.media_data), ['arquivo:abc.jpg', 'arquivo:novo.png', undefined])
  const camel = msgs[2]
  assert.equal(camel.conversationId, 'wac_a')
  assert.equal(camel.conversation_id, '')
  assert.equal(r.contagens.find((c) => c.model === 'WhatsAppMessage')!.semConversa, 1)
  assert.deepEqual(r.anexos, ['data:image/png;base64,AAAA'])
})

test('rodar de novo não duplica', async () => {
  const r = await rodar()
  assert.equal(r.ok, true)
  assert.equal(await T.conversas.contar(destino.pool), 3)
  assert.equal(await T.mensagens.contar(destino.pool), 3)
})
