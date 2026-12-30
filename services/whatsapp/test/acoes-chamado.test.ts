/**
 * Paridade de 471 POST /whatsapp/:id/ticket: o chamado criado na plataforma
 * (Ticket, TicketSequence, OwnerHistory, ActivityLog, Attachment, contagem
 * de anexos), o aviso ao cliente pela Avisa, o evento na conversa e o
 * `ticket_id` gravado na conversa — tudo comparado com o handler de hoje.
 *
 * O sorteio do código usa a mesma fonte dos dois lados (a bancada dá ao
 * handler antigo `randomBytes(n) = "rr…"`).
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { fonteAleatoria } from '../src/rotas/acoes-chamado.js'
import { rotasDeAcoes } from '../src/rotas/acoes.js'
import { bancoDeTeste } from './_pg.js'
import { avisa, com, guardasEComportamento, SEMENTE, type Caso } from './acoes-_apoio.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
const hexOriginal = fonteAleatoria.hex
before(async () => {
  b = await bancoDeTeste()
  fonteAleatoria.hex = (n: number) => 'r'.repeat(n * 2)
})
after(async () => {
  fonteAleatoria.hex = hexOriginal
  await b.fechar()
})

const rota = rotasDeAcoes.find((x) => x.marca === '471 whatsapp POST /whatsapp/:id/ticket (')
if (!rota) throw new Error('rota 471 não registrada')

const SESSAO = { user: null, headers: { 'x-portal-sessao': 'ok.v1' } }
const CORPO = { title: '  Impressora  ', description: ' não imprime ', category: 'hardware', priority: 'high' }
const MSGS = SEMENTE.WhatsAppMessage
const EVS = SEMENTE.WaConversationEvents

const CASO: Caso = {
  rota,
  pedidos: [
    { params: { id: 'wac_1' }, body: CORPO, status: 201 },
    { nome: 'já tem chamado', params: { id: 'wac_tk' }, body: CORPO, status: 409 },
    { nome: 'sem título', params: { id: 'wac_1' }, body: { description: 'x' }, status: 400 },
    { nome: 'sem descrição', params: { id: 'wac_1' }, body: { title: 'x', description: '  ' }, status: 400 },
    { nome: 'inexistente', params: { id: 'nao_existe' }, body: CORPO, status: 404 },
    { nome: 'grupo: solicitante é o grupo — quem falou; não avisa', params: { id: 'wac_grp' }, body: { title: 'g', description: 'g' }, status: 201 },
    { nome: 'sem número', params: { id: 'wac_vazia' }, body: CORPO, status: 201 },
    { nome: 'LID: número longo demais não é avisado como telefone', params: { id: 'wac_lid' }, body: CORPO, status: 201 },
    { nome: 'com responsável: histórico de dono; 12 dígitos', params: { id: 'wac_dono' }, body: CORPO, status: 201 },
    { nome: 'responsável e sessão (changed_by da sessão)', params: { id: 'wac_dono' }, body: CORPO, ...SESSAO, status: 201 },
    { nome: 'sem responsável e por sessão: sem histórico de dono', params: { id: 'wac_lid2' }, body: CORPO, ...SESSAO, status: 201 },
    { nome: 'sem token', params: { id: 'wac_1' }, body: CORPO, segredos: {}, status: 201 },
    { nome: 'aviso recusado nas duas formas', params: { id: 'wac_1' }, body: CORPO, rede: avisa([{ status: 400 }]), status: 201 },
    { nome: 'primeira forma recusada', params: { id: 'wac_1' }, body: CORPO, rede: avisa([{ numero: '5511999990001', status: 500 }]), status: 201 },
    { nome: 'exceção de rede', params: { id: 'wac_1' }, body: CORPO, rede: avisa([{ lanca: 'caiu ' + 'x'.repeat(300) }]), status: 201 },
    { nome: 'redirecionamento conta como recusa', params: { id: 'wac_1' }, body: CORPO, rede: avisa([{ status: 302 }]), status: 201 },
    { nome: 'status estranho', params: { id: 'wac_1' }, body: CORPO, rede: avisa([{ status: 100 }]), status: 201 },
    { nome: 'sem sequência gravada', params: { id: 'wac_1' }, body: { title: 'a', description: 'b' }, semente: com({ TicketSequence: [], Ticket: [{ id: 'tk_1', ticket_number: 'TCK000099' }, { id: 'tk_x', ticketNumber: 'TCK000100' }, { id: 'tk_y', ticket_number: 'OUTRO7' }] }), status: 201 },
    {
      nome: 'reabertura em camelCase e por kind; direção in/outbound',
      params: { id: 'wac_1' },
      body: CORPO,
      semente: com({
        WaConversationEvents: [...EVS, { id: 'wae_r2', conversationId: 'wac_1', kind: 'reopened', created_at: '2026-12-15T12:25:00.000Z' }],
        WhatsAppMessage: [
          ...MSGS,
          { id: 'wam_o2', conversation_id: 'wac_1', message_id: 'O2', direction: 'outbound', body: 'saiu', created_at: '2026-12-15T12:20:00.000Z' },
          { id: 'wam_i2', conversation_id: 'wac_1', message_id: 'I2', dir: 'IN', senderName: 'Camelo', body: 'entrou', created_at: '2026-12-15T12:27:00.000Z' },
          { id: 'wam_wcid', conversation_id: '', whatsapp_conversation_id: 'wac_1', message_id: 'W3', body: 'campo antigo', media_url: 'http://cdn.x/a.jpeg+zip', created_at: '2026-12-15T12:40:00.000Z' },
          { id: 'wam_txt', conversation_id: 'wac_1', message_id: 'T4', body: 'url ruim', media_url: 'ftp://x', created_at: '2026-12-15T12:45:00.000Z' },
        ],
      }),
      status: 201,
    },
    { nome: 'sem mensagens de entrada: início é agora', params: { id: 'wac_lid2' }, body: CORPO, status: 201 },
  ],
  conta: { params: { id: 'wac_2' }, body: CORPO, status: 201 },
}

describe('paridade de 471 (chamado a partir da conversa)', () => {
  guardasEComportamento(test, () => b.pool, CASO)

  test('o código de acompanhamento sai da fonte criptográfica (sem ela, a abertura falha)', async () => {
    const salvo = fonteAleatoria.hex
    fonteAleatoria.hex = () => 'ff'.repeat(12) // todo byte acima do teto: nunca sai código
    try {
      const { conferir, SEGREDOS } = await import('./acoes-_apoio.js')
      // Do lado antigo, `randomBytes` continua "rr…" (código 222222); aqui não sai
      // código nenhum e a rota responde 500 sem gravar: os lados TÊM de diferir.
      await assert.rejects(conferir(b.pool, { marca: rota.marca, rota, semente: SEMENTE, segredos: SEGREDOS, req: { method: 'POST', params: { id: 'wac_1' }, body: CORPO, user: { id: 'u_adm' } } }))
    } finally {
      fonteAleatoria.hex = salvo
    }
  })
})
