import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const conv = {
  id: 'wac_1',
  remote_jid: '5511999990000',
  status: 'open',
  phase: 'triagem',
  unread_count: 2,
  is_group: false,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:05:00.000Z',
  resposta_1: 'Financeiro',
  aviso_plantao_em: '',
}

test('volta no formato de hoje, com campo sem coluna e valor fora do tipo preservados', async () => {
  await T.conversas.criar(b.pool, conv)
  const lida = await T.conversas.porId(b.pool, 'wac_1')
  assert.ok(lida)
  assert.equal(lida.remote_jid, '5511999990000')
  assert.equal(lida.unread_count, 2)
  assert.equal(lida.updated_at, '2026-12-01T10:05:00.000Z')
  assert.equal(lida.resposta_1, 'Financeiro')
  // Texto vazio não é data: volta exatamente igual, vindo de extras.
  assert.equal(lida.aviso_plantao_em, '')
  assert.equal(lida.updatedAt, '2026-12-01T10:05:00.000Z')
  // Nunca gravado: a chave não existe, como no JSON de hoje.
  assert.equal('contact_name' in lida, false)
})

test('null explícito volta como null; ausente volta ausente; e o valor seguinte limpa a marca', async () => {
  await T.conversas.criar(b.pool, { id: 'wac_n', contact_name: null })
  let l = await T.conversas.porId(b.pool, 'wac_n')
  assert.equal('contact_name' in l!, true)
  assert.equal(l!.contact_name, null)
  assert.equal('phase' in l!, false)
  await T.conversas.atualizar(b.pool, 'wac_n', { contact_name: 'Ana', phase: null })
  l = await T.conversas.porId(b.pool, 'wac_n')
  assert.equal(l!.contact_name, 'Ana')
  assert.equal(l!.phase, null)
  assert.equal('phase' in l!, true)
  const r = await b.pool.query(`SELECT extras FROM conversas WHERE id = 'wac_n'`)
  assert.deepEqual(r.rows[0].extras, { phase: null })
})

test('data que não é ISO completo volta igual (não vira outra string)', async () => {
  await T.conversas.criar(b.pool, { id: 'wac_2', created_at: '2026-12-01', last_inbound_at: '2026-12-01T10:00:00Z' })
  const lida = await T.conversas.porId(b.pool, 'wac_2')
  assert.equal(lida!.created_at, '2026-12-01')
  assert.equal(lida!.last_inbound_at, '2026-12-01T10:00:00Z')
})

test('atualizar grava só o patch e move a chave entre extras e coluna', async () => {
  await T.conversas.atualizar(b.pool, 'wac_1', { aviso_plantao_em: '2026-12-02T00:00:00.000Z', phase: 'em_atendimento' })
  const lida = await T.conversas.porId(b.pool, 'wac_1')
  assert.equal(lida!.aviso_plantao_em, '2026-12-02T00:00:00.000Z')
  assert.equal(lida!.phase, 'em_atendimento')
  assert.equal(lida!.resposta_1, 'Financeiro')
  assert.equal(lida!.unread_count, 2)
  const r = await b.pool.query(`SELECT extras FROM conversas WHERE id = 'wac_1'`)
  assert.deepEqual(r.rows[0].extras, { resposta_1: 'Financeiro' })
  // E o caminho inverso: valor fora do tipo volta para extras e a coluna zera.
  await T.conversas.atualizar(b.pool, 'wac_1', { unread_count: '7' })
  const de_novo = await T.conversas.porId(b.pool, 'wac_1')
  assert.equal(de_novo!.unread_count, '7')
  await T.conversas.atualizar(b.pool, 'wac_1', { unread_count: 0 })
  assert.equal((await T.conversas.porId(b.pool, 'wac_1'))!.unread_count, 0)
  const r2 = await b.pool.query(`SELECT extras FROM conversas WHERE id = 'wac_1'`)
  assert.deepEqual(r2.rows[0].extras, { resposta_1: 'Financeiro' })
})

test('buscar filtra por coluna e por extras, sem teto, mais nova primeiro', async () => {
  for (let i = 0; i < 620; i++) {
    await T.mensagens.criar(b.pool, {
      id: 'wam_' + String(i).padStart(4, '0'),
      conversation_id: i % 2 ? 'wac_1' : 'wac_2',
      body: 'm' + i,
      timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
      created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
      origem: i % 3 === 0 ? 'robo' : 'cliente',
    })
  }
  const da1 = await T.mensagens.buscar(b.pool, { conversation_id: 'wac_1' })
  assert.equal(da1.length, 310)
  assert.equal(da1[0].id, 'wam_0619')
  const robo = await T.mensagens.buscar(b.pool, { origem: 'robo' })
  assert.equal(robo.length, 207)
  const pag = await T.mensagens.buscar(b.pool, { conversation_id: 'wac_1' }, { limite: 2, offset: 1, ordem: 'timestamp asc' })
  assert.deepEqual(pag.map((m) => m.id), ['wam_0003', 'wam_0005'])
  assert.equal(await T.mensagens.contar(b.pool, { conversation_id: 'wac_2' }), 310)
})

test('mensagem repetida da Avisa é ignorada; as ids geradas aqui não colidem entre si', async () => {
  await T.conversas.criar(b.pool, { id: 'wac_9' })
  const a = await T.mensagens.criar(b.pool, { id: 'wam_a', conversation_id: 'wac_9', message_id: '3EB0ABC' }, { ignorarConflito: true })
  const rep = await T.mensagens.criar(b.pool, { id: 'wam_b', conversation_id: 'wac_9', message_id: '3EB0ABC' }, { ignorarConflito: true })
  assert.ok(a)
  assert.equal(rep, null)
  const c1 = await T.mensagens.criar(b.pool, { id: 'wam_c', conversation_id: 'wac_9', message_id: 'bot_123' })
  const c2 = await T.mensagens.criar(b.pool, { id: 'wam_d', conversation_id: 'wac_9', message_id: 'bot_123' })
  assert.ok(c1 && c2)
})

test('filtro por null casa coluna NULL', async () => {
  const sem = await T.conversas.buscar(b.pool, { contact_name: null, id: 'wac_9' })
  assert.equal(sem.length, 1)
})
