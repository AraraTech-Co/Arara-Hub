/**
 * Paridade do caminho que monta a conversa para a tela: `loadDeps` /
 * `loadDepsDaConversa` + `serializeConv` + `serializeMsg` (e os nomes das
 * menções), o antigo sobre a camada em memória e o novo sobre o Postgres,
 * com a mesma semente e o mesmo relógio. Compara o JSON que a tela recebe.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { T } from '../src/db/esquema.js'
import { carregarDeps, carregarDepsDaConversa } from '../src/conversas/deps.js'
import { carregarNomes, comNomes, nomesDasMencoes } from '../src/conversas/mensagens.js'
import { serializarConversa, serializarMensagem } from '../src/conversas/serializar.js'
import { bancoDeTeste } from './_pg.js'
import { AGORA_ISO, antigo, json, ladoAntigo, ladoNovo } from './conversas-_apoio.js'
import { IDS_CONVERSAS, SEMENTE } from './conversas-_semente.js'

const M432 = '432 whatsapp GET /whatsapp ('
const M433 = '433 whatsapp GET /whatsapp/:id ('
const M434 = '434 whatsapp GET /whatsapp/:id/messages ('
const M459 = '459 whatsapp PATCH /whatsapp/:id ('
const M464 = '464 whatsapp POST /whatsapp ('

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

/** A lista (432): loadDeps + nomes das menções + serializeConv, para todas as conversas. */
async function lista432(semente = SEMENTE) {
  const A = ladoAntigo(semente)
  const c = antigo(M432)
  const m = c.model(A.ctx)
  const rowsA = await m.Conv.findMany({})
  const depsA = await c.loadDeps(m, null, rowsA)
  if (c._temMencao(c._todasMsgs)) await c._carregarNomes(A.ctx, c._todasMsgs)
  else c._nomesPorJid = {}
  const velho: unknown[] = []
  for (const r of rowsA) velho.push(await c.serializeConv(r, depsA))

  const N = await ladoNovo(b.pool, semente)
  const rowsN = await T.conversas.buscar(b.pool)
  const depsN = await carregarDeps(N.ctx, rowsN, { bordaJanela: true })
  const nomes = await nomesDasMencoes(N.ctx, Object.values(depsN.lastByConv).map((x) => String(x.body || '')))
  const novo = rowsN.map((r) =>
    serializarConversa(r, depsN, { formato: 'lista', mensagem: { formato: 'lista', comNomes: (t) => comNomes(t, nomes), agora: AGORA_ISO } }),
  )
  return { velho: json(velho), novo: json(novo), depsA, depsN }
}

describe('paridade de serializeConv/loadDeps (a lista, 432)', () => {
  test('todas as conversas saem iguais', async () => {
    const { velho, novo } = await lista432()
    assert.equal(velho.length, IDS_CONVERSAS.length)
    assert.deepEqual(novo, velho)
  })

  test('os casos de borda aparecem de fato na saída (o teste não passa vazio)', async () => {
    const { novo } = await lista432()
    const por = Object.fromEntries((novo as any[]).map((x) => [x.id, x]))
    // Empate de carimbo: a gravação mais nova vence; anexo vira media_type sem conteúdo.
    assert.equal(por.wac_1.last_message.id, 'wam_3')
    // Menções: por quem falou, pelo LID do contato, nossa (nome da conta), pelos 11 finais; desconhecida fica.
    assert.equal(por.wac_1.last_message.body, 'olá @Maria Camel, @Pessoa LID, @Arara Suporte, @Contato Curto e @99999999 e @1234567')
    // Carimbo sem milissegundos (fica em extras) ganha de um ISO completo mais cedo, como texto.
    assert.equal(por.wac_2.last_message.id, 'wam_4')
    assert.equal(por.wac_2.is_group, true)
    assert.deepEqual(por.wac_2.tags, [{ id: 'wat_2', name: 'Sem cor', color: null }])
    assert.equal(por.wac_3.previa_indisponivel, true)
    assert.equal(por.wac_5.previa_indisponivel, false)
    assert.equal(por.wac_6.previa_indisponivel, false)
    assert.equal(por.wac_6.last_message.id, 'wam_10')
    assert.equal(por.wac_4.last_message.body, 'menciona @Zé')
    assert.deepEqual(por.wac_1.tags.map((t: any) => t.id), ['wat_2', 'wat_1'])
    assert.equal(por.wac_1.assigned_to.name, 'Fulano Completo')
    assert.equal(por.wac_2.assigned_to.name, 'so@email')
    assert.equal(por.wac_1.ticket.ticket_number, 'SUP-1')
    assert.equal(por.wac_2.company.name, 'Padaria Sol')
  })

  test('a borda da janela é a mesma', async () => {
    const { depsA, depsN } = await lista432()
    assert.equal(depsN.bordaJanela, depsA.bordaJanela)
    assert.equal(depsN.bordaJanela, '2026-06-01T00:00:00.000Z')
  })

  test('sem menção em nenhuma prévia, nenhuma leitura de nomes e corpo intacto', async () => {
    const semente = { ...SEMENTE, WhatsAppMessage: SEMENTE.WhatsAppMessage.map((x) => ({ ...x, body: String(x.body || '').replace(/@/g, '#') })) }
    const { velho, novo } = await lista432(semente)
    assert.deepEqual(novo, velho)
  })

  test('mais de 150 chamados citados: leitura inteira, e o remendo quando ela vem cortada em 500', async () => {
    const convs = Array.from({ length: 160 }, (_, i) => ({ id: `wac_t${i}`, remote_jid: `55119${String(i).padStart(8, '0')}`, ticket_id: `tk_n${i}`, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T00:00:00.000Z' }))
    const tickets = Array.from({ length: 700 }, (_, i) => ({ id: `tk_n${i}`, title: `T${i}` }))
    const semente = { ...SEMENTE, WhatsAppConversation: convs, Ticket: tickets, WhatsAppMessage: [] }
    const { velho, novo } = await lista432(semente)
    assert.deepEqual(novo, velho)
    // Os 160 citados foram gravados primeiro: ficam FORA da janela de 500 (a mais nova primeiro) e só 60 voltam pelo remendo.
    const comChamado = (novo as any[]).filter((x) => x.ticket).length
    assert.equal(comChamado, 60)
  })
})

describe('paridade de loadDepsDaConversa + serializeConv (433 e 459)', () => {
  for (const [marca, ultima] of [[M433, 'nenhuma'], [M459, 'gravacao']] as const) {
    test(`${marca} — cada conversa sai igual`, async () => {
      for (const id of [...IDS_CONVERSAS, 'wac_nao_existe']) {
        const A = ladoAntigo(SEMENTE)
        const c = antigo(marca)
        const m = c.model(A.ctx)
        const convA = await m.Conv.findById(id)
        const N = await ladoNovo(b.pool, SEMENTE)
        const convN = await T.conversas.porId(b.pool, id)
        assert.equal(!!convN, !!convA, id)
        if (!convA) continue
        const velho = await c.serializeConv(convA, await c.loadDepsDaConversa(m, convA))
        const novo = serializarConversa(convN!, await carregarDepsDaConversa(N.ctx, convN!, { ultima }), {
          formato: 'basico',
          mensagem: { formato: 'basico', agora: AGORA_ISO },
        })
        assert.deepEqual(json(novo), json(velho), id)
      }
    })
  }

  test('459 escolhe a ÚLTIMA GRAVADA, não a de maior carimbo (diferente da lista)', async () => {
    const N = await ladoNovo(b.pool, SEMENTE)
    const conv = await T.conversas.porId(b.pool, 'wac_2')
    const deps = await carregarDepsDaConversa(N.ctx, conv!, { ultima: 'gravacao' })
    assert.equal(deps.lastByConv.wac_2.id, 'wam_9')
    // Tags pelos dois nomes de campo, ordenadas por criação (433/459 `_juntarPorRecencia`).
    const d1 = await carregarDepsDaConversa(N.ctx, (await T.conversas.porId(b.pool, 'wac_1'))!, { ultima: 'nenhuma' })
    assert.deepEqual(d1.convTags.map((x) => x.id), ['wct_2', 'wct_1'])
  })
})

describe('paridade de serializeMsg nas variantes completas (434 com nomes, 464 sem)', () => {
  test('434: cada mensagem da conversa, com os nomes carregados das mensagens dela', async () => {
    for (const conv of ['wac_1', 'wac_2', 'wac_4']) {
      const A = ladoAntigo(SEMENTE)
      const c = antigo(M434)
      const todasA = await A.ctx.models.WhatsAppMessage.findMany({ conversation_id: conv })
      if (c._temMencao(todasA)) await c._carregarNomes(A.ctx, todasA)
      else c._nomesPorJid = {}
      const velho = todasA.map(c.serializeMsg)

      const N = await ladoNovo(b.pool, SEMENTE)
      const todasN = await T.mensagens.buscar(b.pool, { conversation_id: conv })
      const nomes = await carregarNomes(N.ctx, todasN)
      const novo = todasN.map((x) => serializarMensagem(x, { formato: 'completo', comNomes: (t) => comNomes(t, nomes), agora: AGORA_ISO }))
      assert.deepEqual(json(novo), json(velho), conv)
    }
  })

  test('434: o anexo sai como referência pela existência; vazio e ausente saem null', async () => {
    const N = await ladoNovo(b.pool, SEMENTE)
    const todas = await T.mensagens.buscar(b.pool, {}, { ordem: 'seq asc' })
    const por = Object.fromEntries(todas.map((x) => [x.id, serializarMensagem(x, { formato: 'completo', agora: AGORA_ISO })]))
    assert.equal(por.wam_2!.media_ref, 'wam_2')
    assert.equal(por.wam_5!.media_ref, null)
    assert.equal(por.wam_1!.media_ref, null)
    void N
  })

  test('464: serializeMsg(saved) sem nomes, mensagem a mensagem', async () => {
    const A = ladoAntigo(SEMENTE)
    const c = antigo(M464)
    const velho = (await A.ctx.models.WhatsAppMessage.findMany({})).map((x: unknown) => c.serializeMsg(x))
    await ladoNovo(b.pool, SEMENTE)
    const novo = (await T.mensagens.buscar(b.pool)).map((x) => serializarMensagem(x, { formato: 'completo', agora: AGORA_ISO }))
    assert.deepEqual(json(novo), json(velho))
    assert.equal(c.serializeMsg(null), null)
    assert.equal(serializarMensagem(null, { formato: 'completo', agora: AGORA_ISO }), null)
  })

  test('mensagem sem carimbo nenhum usa o instante da requisição nas três variantes', () => {
    for (const [marca, formato] of [[M433, 'basico'], [M432, 'lista'], [M464, 'completo']] as const) {
      const c = antigo(marca)
      if (marca === M432) c._nomesPorJid = {}
      const m = { id: 'x', body: null, fromMe: 1, senderName: 'S', mediaType: 'audio' }
      assert.deepEqual(json(serializarMensagem(m, { formato, comNomes: formato === 'lista' ? (t) => comNomes(t, {}) : undefined, agora: AGORA_ISO })), json(c.serializeMsg(m)), marca)
    }
  })
})
