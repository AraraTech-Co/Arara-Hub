/**
 * Paridade das ações sobre a conversa (sem Avisa): 459, 465, 468, 472, 469,
 * 490y, 466, 467, 470, 429 e 490c, contra o handler de hoje.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeAcoes } from '../src/rotas/acoes.js'
import { bancoDeTeste } from './_pg.js'
import { com, conferir, guardasEComportamento, SEGREDOS, SEMENTE, type Caso } from './acoes-_apoio.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeAcoes.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}

const SESSAO = { user: null, headers: { 'x-portal-sessao': 'ok.v1' } }
const CONVS = SEMENTE.WhatsAppConversation
const comConversas = (...extra: Array<Record<string, unknown>>) => com({ WhatsAppConversation: [...CONVS, ...(extra as any[])] })

const CASOS: Caso[] = [
  {
    rota: rota('459 whatsapp PATCH /whatsapp/:id ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: { phase: 'em_atendimento', priority: 'Média', contact_name: '  Nome Manual  ', departmentId: 'wad_1' }, status: 200 },
      { nome: 'resolver sem motivo', params: { id: 'wac_1' }, body: { phase: 'resolvido' }, status: 400 },
      { nome: 'resolver com motivo na conversa', params: { id: 'wac_tk' }, body: { phase: 'resolvido' }, status: 200 },
      { nome: 'resolver com motivo no corpo', params: { id: 'wac_1' }, body: { phase: 'resolvido', closeReasonId: 'wcr_1' }, status: 200 },
      { nome: 'resolver com close_reason_id', params: { id: 'wac_1' }, body: { phase: 'resolvido', close_reason_id: 'wcr_1' }, status: 200 },
      { nome: 'prioridade inválida', params: { id: 'wac_1' }, body: { priority: 'altíssima' }, status: 400 },
      { nome: 'prioridade vazia é ignorada', params: { id: 'wac_1' }, body: { priority: '', contact_name: '' }, status: 200 },
      { nome: 'prioridade nula é ignorada', params: { id: 'wac_1' }, body: { priority: null, contact_name: null }, status: 200 },
      { nome: 'vínculos snake', params: { id: 'wac_grp' }, body: { client_user_id: 'cu_1', unit_id: 'un_1', company_id: 'co_1', close_reason_id: 'wcr_1' }, status: 200 },
      { nome: 'vínculos camel', params: { id: 'wac_lid' }, body: { clientUserId: 'cu_1', unitId: 'un_1', companyId: 'co_1', closeReasonId: 'wcr_1', departmentId: null }, status: 200 },
      { nome: 'nome cortado em 120', params: { id: 'wac_1' }, body: { contact_name: 'x'.repeat(200) }, status: 200 },
      { nome: 'conversa com chamado e responsável', params: { id: 'wac_dono' }, body: { priority: 'muito alta' }, status: 200 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: {}, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { priority: 'baixa' }, status: 200 },
  },
  {
    rota: rota('465 whatsapp POST /whatsapp/:id/assign ('),
    pedidos: [
      { params: { id: 'wac_1' }, status: 200 },
      { nome: 'já de outro', params: { id: 'wac_dono' }, user: { id: 'u_sup' }, status: 409 },
      { nome: 'já é meu', params: { id: 'wac_dono' }, status: 200 },
      { nome: 'sem fase', params: { id: 'wac_tk' }, status: 200 },
      { nome: 'triagem fica triagem', params: { id: 'wac_lid' }, status: 200 },
      { nome: 'só sessão (sem JWT)', params: { id: 'wac_1' }, ...SESSAO, status: 401 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, status: 409 },
  },
  {
    rota: rota('468 whatsapp POST /whatsapp/:id/reassign ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: { agentId: 'u_dev' }, status: 200 },
      { nome: 'sem agente', params: { id: 'wac_1' }, body: {}, status: 400 },
      { nome: 'para mim mesmo', params: { id: 'wac_1' }, body: { agentId: 'u_adm' }, status: 200 },
      { nome: 'para quem desligou o push', params: { id: 'wac_dono' }, user: { id: 'u_sup' }, body: { agent_id: 'u_adm' }, status: 200 },
      { nome: 'sem inscrição de push; conversa sem nome', params: { id: 'wac_lid' }, body: { agentId: 'u_sup' }, status: 200 },
      { nome: 'por sessão: o JWT vazio conta como outra pessoa', params: { id: 'wac_1' }, ...SESSAO, body: { agentId: 'u_sup' }, status: 200 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: { agentId: 'u_dev' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { agentId: 'u_dev' }, status: 200 },
  },
  {
    rota: rota('472 whatsapp POST /whatsapp/:id/unassign ('),
    pedidos: [
      { params: { id: 'wac_dono' }, status: 200 },
      { nome: 'sem espera anterior', params: { id: 'wac_1' }, status: 200 },
      { nome: 'por sessão', params: { id: 'wac_1' }, ...SESSAO, status: 200 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, status: 200 },
  },
  {
    rota: rota('469 whatsapp POST /whatsapp/:id/resolve ('),
    pedidos: [
      { params: { id: 'wac_dono' }, body: { closeReasonId: 'wcr_1' }, status: 200 },
      { nome: 'sem motivo', params: { id: 'wac_1' }, body: {}, status: 400 },
      { nome: 'close_reason_id', params: { id: 'wac_1' }, body: { close_reason_id: 'wcr_x' }, status: 200 },
      { nome: 'sem fase', params: { id: 'wac_tk' }, body: { closeReasonId: 'wcr_1' }, status: 200 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: { closeReasonId: 'wcr_1' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { closeReasonId: 'wcr_1' }, status: 200 },
  },
  {
    rota: rota('490y whatsapp POST /whatsapp/:id/nao-lida ('),
    pedidos: [
      { params: { id: 'wac_1' }, status: 200 },
      { nome: 'zero vira um', params: { id: 'wac_dono' }, status: 200 },
      { nome: 'sem o campo vira um', params: { id: 'wac_tk' }, status: 200 },
      { nome: 'camelCase', params: { id: 'wac_camel' }, semente: comConversas({ id: 'wac_camel', remote_jid: '5511900000000@s.whatsapp.net', unreadCount: 4 }), status: 200 },
      { nome: 'texto', params: { id: 'wac_txt' }, semente: comConversas({ id: 'wac_txt', remote_jid: '5511900000000@s.whatsapp.net', unread_count: 'abc' }), status: 200 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, status: 200 },
  },
  {
    rota: rota('466 whatsapp POST /whatsapp/:id/identify ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: {}, status: 200 },
      { nome: 'pelo LID do contato', params: { id: 'wac_lid' }, body: {}, status: 200 },
      { nome: 'pelo ClientUser (unidade → empresa)', params: { id: 'wac_cu' }, semente: comConversas({ id: 'wac_cu', remote_jid: '5511955554444@s.whatsapp.net', created_at: '2026-12-01T00:00:00.000Z' }), body: {}, status: 200 },
      { nome: 'não identificado', params: { id: 'wac_dono' }, body: {}, status: 200 },
      { nome: 'sem número', params: { id: 'wac_vazia' }, body: {}, status: 200 },
      { nome: 'escolha manual', params: { id: 'wac_1' }, body: { clientUserId: 'cu_1' }, status: 200 },
      { nome: 'escolha manual sem telefone no cliente', params: { id: 'wac_dono' }, body: { client_user_id: 'cu_sem' }, status: 200 },
      { nome: 'cliente que não existe', params: { id: 'wac_1' }, body: { client_user_id: 'cu_x' }, status: 404 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: {}, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: {}, status: 200 },
  },
  {
    rota: rota('467 whatsapp POST /whatsapp/:id/notes ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: { body: '  uma nota  ' }, status: 201 },
      { nome: 'vazia', params: { id: 'wac_1' }, body: { body: '   ' }, status: 400 },
      { nome: 'só sessão', params: { id: 'wac_1' }, ...SESSAO, body: { body: 'x' }, status: 401 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: { body: 'x' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { body: 'c2' }, status: 201 },
  },
  {
    rota: rota('470 whatsapp POST /whatsapp/:id/tags ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: { tagId: 'wat_2' }, status: 200 },
      { nome: 'já ligada', params: { id: 'wac_1' }, body: { tagId: 'wat_1' }, status: 200 },
      { nome: 'ligada em camelCase (varredura)', params: { id: 'wac_grp' }, body: { tag_id: 'wat_2' }, status: 200 },
      { nome: 'conversa com outra etiqueta em camelCase', params: { id: 'wac_grp' }, body: { tagId: 'wat_1' }, status: 200 },
      { nome: 'id numérico', params: { id: 'wac_lid' }, body: { tagId: 5 }, status: 200 },
      { nome: 'sem etiqueta', params: { id: 'wac_1' }, body: {}, status: 400 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: { tagId: 'wat_1' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { tagId: 'wat_2' }, status: 200 },
  },
  {
    rota: rota('429 whatsapp DELETE /whatsapp/:id/tags ('),
    pedidos: [
      { params: { id: 'wac_1' }, query: { tagId: 'wat_1' }, status: 200 },
      { nome: 'camelCase', params: { id: 'wac_grp' }, query: { tag_id: 'wat_2' }, status: 200 },
      { nome: 'repetida', params: { id: 'wac_1' }, query: { tagId: 'wat_1' }, semente: com({ WaConversationTags: [...SEMENTE.WaConversationTags, { id: 'wct_dup', conversation_id: 'wac_1', tag_id: 'wat_1', created_at: '2026-12-01T00:00:00.000Z' }].map((l, i) => (i === 0 ? { ...l, tag_id: 'wat_2' } : l)) }), status: 200 },
      { nome: 'nada a apagar', params: { id: 'wac_1' }, query: { tagId: 'wat_x' }, status: 200 },
      { nome: 'sem etiqueta', params: { id: 'wac_1' }, query: {}, status: 400 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, query: { tagId: 'wat_1' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, query: { tagId: 'wat_1' }, status: 200 },
  },
  {
    rota: rota('490c whatsapp POST /whatsapp/:id/contato ('),
    pedidos: [
      { params: { id: 'wac_1' }, body: { nome: '  Maria Nova  ' }, status: 200 },
      { nome: 'LID sem cadastro: cria com o LID', params: { id: 'wac_lid2' }, body: { name: 'Pessoa Lid' }, status: 201 },
      { nome: 'LID com cadastro', params: { id: 'wac_lid' }, body: { nome: 'Achada' }, status: 200 },
      { nome: 'telefone e empresa informados', params: { id: 'wac_dono' }, body: { nome: 'Novo', telefone: '(11) 91234-5678', empresa_id: 'co_1' }, status: 201 },
      { nome: 'contato já ligado', params: { id: 'wac_cc' }, semente: comConversas({ id: 'wac_cc', remote_jid: '5511900000000@s.whatsapp.net', company_contact_id: 'cc_off', created_at: '2026-12-01T00:00:00.000Z' }), body: { nome: 'Religado', whatsapp: '11977776666' }, status: 200 },
      { nome: 'inativo não é reaproveitado', params: { id: 'wac_dono' }, body: { nome: 'X', phone: '11977776666' }, status: 201 },
      { nome: 'sem nome', params: { id: 'wac_1' }, body: { nome: '  ' }, status: 400 },
      { nome: 'telefone curto', params: { id: 'wac_1' }, body: { nome: 'x', telefone: '1234' }, status: 400 },
      { nome: 'empresa inexistente', params: { id: 'wac_1' }, body: { nome: 'x', company_id: 'co_x' }, status: 400 },
      { nome: 'por sessão', params: { id: 'wac_lid2' }, ...SESSAO, body: { nome: 'Sessão' }, status: 201 },
      { nome: 'nível user', params: { id: 'wac_1' }, user: { id: 'u_usr' }, body: { nome: 'x' }, status: 403 },
      { nome: 'sem ninguém', params: { id: 'wac_1' }, user: null, body: { nome: 'x' }, status: 403 },
      { nome: 'inexistente', params: { id: 'nao_existe' }, body: { nome: 'x' }, status: 404 },
    ],
    conta: { params: { id: 'wac_2' }, body: { nome: 'C2' }, status: 201 },
  },
]

describe('paridade das ações sobre a conversa', () => {
  for (const caso of CASOS) guardasEComportamento(test, () => b.pool, caso)

  test('a bancada pega diferença (controle: rota adulterada tem de reprovar)', async () => {
    const original = rota('490y whatsapp POST /whatsapp/:id/nao-lida (')
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: { ok: true, unread_count: 2 } } }) }
    // Resposta igual, mas sem gravar: o estado final denuncia.
    await assert.rejects(conferir(b.pool, { marca: original.marca, rota: adulterada, semente: SEMENTE, segredos: SEGREDOS, req: { method: 'POST', params: { id: 'wac_1' }, user: { id: 'u_adm' } } }))
  })
})
