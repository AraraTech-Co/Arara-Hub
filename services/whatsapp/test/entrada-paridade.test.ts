/**
 * Paridade da entrada do webhook (485) e do motor: o handler antigo contra a
 * rota nova (fila falsa) + `processarEntrada`, cenário a cenário.
 * Ver `entrada-_bancada.ts`.
 */
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { bancoDeTeste } from './_pg.js'
import { T } from '../src/db/esquema.js'
import { processarEntrada, type DadosEntrada } from '../src/entrada/processar.js'
import type { Fila } from '../src/fila/fila.js'
import { executarRota } from '../src/nucleo/rota.js'
import { AGORA, avisa, osDois, prepararNovo, ROTA, rodarAntigo, SEGREDO, textoDoCliente, type CenarioEntrada, type Pedido } from './entrada-_bancada.js'
import type { Linha } from './legado/bancada.js'
import { CHAMADORES, PERFIS, SESSOES } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const iso = (ms: number) => new Date(ms).toISOString()
const MIN = 60_000
const DIA = 24 * 60 * MIN

const SEGREDOS = {
  avisa_webhook_secret: SEGREDO,
  whatsapp_token: 'tok-default',
  whatsapp_token_c2: 'tok-c2',
  avisa_webhook_token_c2: 'k-da-c2',
}

const FLUXO = {
  root: 'menu1',
  nodes: [
    { id: 'menu1', type: 'menu', data: { label: 'Início', text: 'Olá {{nome}}! Como podemos ajudar?', semRespostaMin: 10, options: [
      { id: 'fin', label: 'Financeiro' }, { id: 'sup', label: 'Suporte técnico' }, { id: 'doc', label: 'Informar CNPJ' }, { id: 'esp', label: 'Sem destino' },
    ] } },
    { id: 'c_fin', type: 'content', data: { text: 'Boletos ficam no portal. Abrimos {{proxima_abertura}}.' } },
    { id: 'h_fin', type: 'handoff', data: { text: 'Vou chamar o financeiro.' } },
    { id: 'h_sup', type: 'handoff', data: { text: '' } },
    { id: 'q_cnpj', type: 'question', data: { text: 'Qual o CNPJ, {{nome}}?', validacao: 'cnpj', tentativas: 2, guardarEm: 'documento', erro: 'CNPJ inválido.' } },
    { id: 't1', type: 'tag', data: { tagsAplicar: ['VIP'] } },
    { id: 'd1', type: 'delay', data: { seconds: 5 } },
    { id: 'c_fim', type: 'content', data: { text: 'Obrigado, {{nome}}.' } },
    { id: 'c_lembrete', type: 'content', data: { text: 'Ainda está aí?' } },
  ],
  edges: [
    { source: 'menu1', target: 'c_fin', sourceHandle: 'opt:fin' },
    { source: 'c_fin', target: 'h_fin' },
    { source: 'menu1', target: 'h_sup', sourceHandle: 'opt:sup' },
    { source: 'menu1', target: 'q_cnpj', sourceHandle: 'opt:doc' },
    { source: 'q_cnpj', target: 't1' },
    { source: 't1', target: 'd1' },
    { source: 'd1', target: 'c_fim' },
    { source: 'menu1', target: 'c_lembrete', sourceHandle: 'timeout' },
  ],
}

const FLUXOS: Linha[] = [
  { id: 'waf_rasc', name: 'Rascunho', enabled: true, priority: 0, draft: { nodes: [] }, published: null, version: 0, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'waf_no_ar', name: 'No ar', enabled: true, priority: 1, draft: FLUXO, published: FLUXO, version: 3, created_at: '2026-01-02T00:00:00.000Z' },
  { id: 'waf_off', name: 'Desligado', enabled: false, priority: 0, draft: FLUXO, published: { root: 'x', nodes: [{ id: 'x', type: 'handoff', data: { text: 'off' } }] }, version: 1, created_at: '2026-01-03T00:00:00.000Z' },
]

function semente(cfg: Record<string, unknown> = {}, extra: Record<string, Linha[]> = {}): Record<string, Linha[]> {
  return {
    Profile: [...PERFIS, { id: 'u_plant', role: 'support', active: true, name: 'Paulo Plantão', phone: '11977776666' }],
    Sessao: SESSOES,
    SystemSettings: [{ id: 'ss1', waMenuEnabled: true, ...cfg }],
    WaConta: [{ id: 'c2', nome: 'Conta 2', numero: '5511988887777', ativa: true }, { id: 'c3', nome: 'Inativa', numero: '5511900001111', ativa: false }],
    ClientUser: [{ id: 'cu1', name: 'Cliente Um', whatsapp: '11999990001', unit_id: 'un1', active: true }],
    Unit: [{ id: 'un1', name: 'Loja Centro', company_id: 'co1' }],
    Company: [{ id: 'co1', name: 'Mercado Central' }],
    CompanyContact: [{ id: 'cc1', name: 'Contato Legado', whatsapp: '5511999990007', company_id: 'co1', active: true }],
    PushInscricao: [{ id: 'pi1', user_id: 'u_adm' }, { id: 'pi2', user_id: 'u_sup' }],
    WaFlows: FLUXOS,
    ...extra,
  }
}

async function conferir(c: CenarioEntrada) {
  const r = await osDois({ segredos: SEGREDOS, ...c }, b.pool)
  assert.deepEqual(r.nn, r.na)
  return r
}

const urls = (r: { novo: { saidas: Array<{ url: string }> } }) => r.novo.saidas.map((s) => s.url.replace('https://www.avisaapi.com.br/api', ''))

describe('paridade da entrada (485)', () => {
  test('cliente novo, texto simples: cria a conversa e o fluxo manda o menu', async () => {
    const r = await conferir({ semente: semente(), pedidos: [textoDoCliente('5511999990010', 'Bom dia')] })
    assert.equal(r.novo.estado.WhatsAppConversation.length, 1)
    assert.deepEqual(urls(r), ['/actions/sendMessage'])
    assert.equal(r.novo.body[0] && (r.novo.body as any)[0].status, 201)
    assert.deepEqual(r.novo.respostasDaRota, [{ status: 200, body: { success: true, data: { enfileirada: true } } }])
  })

  test('cliente identificado (ClientUser pelo telefone), menu desligado: sem resposta do robô', async () => {
    const r = await conferir({ semente: semente({ waMenuEnabled: false }), pedidos: [textoDoCliente('5511999990001', 'Preciso de ajuda')] })
    const conv = r.novo.estado.WhatsAppConversation[0]
    assert.equal(conv.client_user_id, 'cu1')
    assert.equal(conv.company_id, 'co1')
    assert.equal(r.novo.saidas.length, 0)
  })

  test('contato legado (CompanyContact) e nome do suporte não batizam a conversa', async () => {
    await conferir({ semente: semente({ waMenuEnabled: false }), pedidos: [textoDoCliente('5511999990007', 'oi', { PushName: 'Arara Tech Suporte' })] })
  })

  test('mídia: baixa do mmg, decifra (HKDF + AES-CBC) e grava o data-URI', async () => {
    const plano = Buffer.from('conteudo-da-imagem-png-falsa-0123456789')
    const mediaKey = Buffer.alloc(32, 7)
    const sub = webcrypto.subtle
    const k = await sub.importKey('raw', mediaKey, 'HKDF', false, ['deriveBits'])
    const exp = Buffer.from(await sub.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: Buffer.from('WhatsApp Image Keys') }, k, 112 * 8))
    const aes = await sub.importKey('raw', exp.subarray(16, 48), { name: 'AES-CBC' }, false, ['encrypt'])
    const cif = Buffer.from(await sub.encrypt({ name: 'AES-CBC', iv: exp.subarray(0, 16) }, aes, plano))
    const blob = Buffer.concat([cif, Buffer.alloc(10, 1)]).toString('base64')
    const rede = (url: string) => (url.startsWith('https://mmg.whatsapp.net')
      ? { status: 200, headers: {}, body: blob }
      : { status: 200, headers: {}, body: '{}' })
    const img = { mediaKey: mediaKey.toString('base64'), directPath: '/v/t62/abc', mimetype: 'image/png; codecs=x', fileLength: plano.length }
    const r = await conferir({
      semente: semente({ waMenuEnabled: false }), rede,
      pedidos: [
        avisa({ Chat: '5511999990011@s.whatsapp.net', Sender: '5511999990011@s.whatsapp.net', PushName: 'Ana', ID: 'IMG1', IsFromMe: false }, { imageMessage: img }),
        // Temporária, com legenda e referência por URL; e uma grande demais (só o rótulo).
        avisa({ Chat: '5511999990011@s.whatsapp.net', Sender: '5511999990011@s.whatsapp.net', PushName: 'Ana', ID: 'IMG2', IsFromMe: false },
          { ephemeralMessage: { message: { imageMessage: { ...img, directPath: undefined, URL: 'https://mmg.whatsapp.net/u/xyz', caption: 'olha isso' } } } }),
        avisa({ Chat: '5511999990011@s.whatsapp.net', Sender: '5511999990011@s.whatsapp.net', PushName: 'Ana', ID: 'DOC1', IsFromMe: false },
          { documentMessage: { ...img, fileLength: 13 * 1024 * 1024 } }),
      ],
    })
    const msgs = r.novo.estado.WhatsAppMessage
    assert.equal(msgs[0].media_data, 'data:image/png;base64,' + plano.toString('base64'))
    assert.equal(msgs[0].body, '[imagem recebida]')
    assert.equal(msgs[1].body, 'olha isso')
    assert.equal(msgs[2].media_data, null)
    assert.equal(r.novo.saidas.filter((s) => s.url.startsWith('https://mmg')).length, 2)
  })

  test('reação do cliente: o emoji vai para a mensagem alvo (pelo message_id e pelo messageId)', async () => {
    const r = await conferir({
      semente: semente({}, {
        WhatsAppConversation: [{ id: 'wac_r', remote_jid: '5511999990012', status: 'open', phase: 'em_atendimento', created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) }],
        WhatsAppMessage: [
          { id: 'wam_r1', conversation_id: 'wac_r', message_id: 'ALVO1', from_me: true, body: 'oi', reacoes: [{ emoji: '😀', por: 'cliente:Ana', nome: 'Ana', em: 'x' }], created_at: iso(AGORA - DIA) },
          { id: 'wam_r2', conversation_id: 'wac_r', messageId: 'ALVO2', from_me: true, body: 'tchau', created_at: iso(AGORA - DIA) },
        ],
      }),
      pedidos: [
        avisa({ Chat: '5511999990012@s.whatsapp.net', PushName: 'Ana', ID: 'R1', IsFromMe: false }, { reactionMessage: { key: { ID: 'ALVO1' }, text: '👍' } }),
        avisa({ Chat: '5511999990012@s.whatsapp.net', PushName: 'Ana', ID: 'R2', IsFromMe: false }, { ephemeralMessage: { message: { reactionMessage: { key: { id: 'ALVO2' }, text: '❤️' } } } }),
        avisa({ Chat: '5511999990012@s.whatsapp.net', PushName: 'Bia', ID: 'R3', IsFromMe: false }, { reactionMessage: { key: { ID: 'NAO_EXISTE' }, text: '👍' } }),
      ],
    })
    assert.equal(r.novo.estado.WhatsAppMessage[0].reacoes.length, 1)
    assert.equal(r.novo.estado.WhatsAppMessage[0].reacoes[0].emoji, '👍')
    assert.equal(r.novo.estado.WhatsAppMessage[1].reacoes[0].emoji, '❤️')
  })

  test('eco da própria conta (`local_`): casa com a linha do envio, nome da conta, dispositivo assume', async () => {
    const r = await conferir({
      semente: semente({ waOperadorPadraoId: 'u_sup', waDispositivos: { 3: 'u_adm' } }, {
        WhatsAppConversation: [{ id: 'wac_e', remote_jid: '5511999990004', status: 'open', phase: 'novo', unread_count: 2, created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) }],
        WhatsAppMessage: [{ id: 'wam_l1', conversation_id: 'wac_e', message_id: 'local_abc', from_me: true, body: 'Olá, já verifico', sender_name: 'Ana Admin', timestamp: iso(AGORA - 2 * MIN), created_at: iso(AGORA - 2 * MIN) }],
      }),
      pedidos: [
        avisa({ Chat: '5511999990004@s.whatsapp.net', Sender: '5511900000000:3@s.whatsapp.net', RecipientAlt: '5511999990004@s.whatsapp.net', PushName: 'ARARA TI - Suporte', ID: 'ECO1', IsFromMe: true },
          { conversation: 'Olá, já verifico' }),
        // Eco de texto sem linha casável: grava nova, pelo celular (dispositivo 0, operador padrão).
        avisa({ Chat: '5511999990004@s.whatsapp.net', Sender: '5511900000000@s.whatsapp.net', PushName: 'ARARA TI - Suporte', ID: 'ECO2', IsFromMe: true },
          { extendedTextMessage: { text: 'Outra resposta' } }),
      ],
    })
    const m = r.novo.estado.WhatsAppMessage
    assert.equal(m[0].message_id, 'ECO1')
    assert.equal(m.length, 2)
    assert.equal(r.novo.estado.WhatsAppConversation[0].assigned_to_id, 'u_adm')
    assert.equal(r.novo.estado.SystemSettings[0].waNomeDaConta, 'ARARA TI - Suporte')
  })

  test('grupo: desligado é ignorado; ligado grava com quem falou e busca o nome na Avisa', async () => {
    const grupo = (id: string, extra: Record<string, unknown> = {}) => avisa({ Chat: '120363000000000001@g.us', IsGroup: true, Sender: '5511999990013@s.whatsapp.net', PushName: 'Fulano', ID: id, IsFromMe: false, ...extra }, { conversation: 'bom dia grupo' })
    const desligado = await conferir({ semente: semente(), pedidos: [grupo('G0')] })
    assert.deepEqual((desligado.novo.body as any)[0].body, { success: true, data: { ignorado: 'grupo' } })
    const rede = (url: string) => (url.endsWith('/group/info')
      ? { status: 200, headers: {}, body: JSON.stringify({ data: { participants: [{ Name: 'Pessoa' }], GroupName: { Name: 'Grupo Lojas' } } }) }
      : { status: 200, headers: {}, body: '{}' })
    const r = await conferir({ semente: semente({ waGruposEnabled: 'true' }), rede, pedidos: [grupo('G1'), grupo('G2', { GroupName: 'Novo Nome' })] })
    assert.equal(r.novo.estado.WhatsAppConversation[0].contact_name, 'Novo Nome')
    assert.ok(urls(r).includes('/group/info'))
    // Sem nome na resposta: tenta a lista, e guarda o carimbo.
    await conferir({ semente: semente({ waGruposEnabled: true }), pedidos: [grupo('G3')] })
  })

  test('conversa fechada há ≤ 7 dias reabre (fila, sem dono); > 7 dias abre outra', async () => {
    const fechada = (id: string, tel: string, dias: number): Linha => ({
      id, remote_jid: tel, status: 'closed', phase: 'resolvido', assigned_to_id: 'u_sup', close_reason_id: 'wcr_1', menu_node: 'menu1',
      resolved_at: iso(AGORA - dias * DIA), created_at: iso(AGORA - 20 * DIA), updated_at: iso(AGORA - dias * DIA),
    })
    const r = await conferir({
      semente: semente({}, { WhatsAppConversation: [fechada('wac_f2', '5511999990003', 2), fechada('wac_f10', '5511999990014', 10)] }),
      pedidos: [textoDoCliente('5511999990003', 'voltei'), textoDoCliente('5511999990014', 'voltei de novo')],
    })
    const convs = r.novo.estado.WhatsAppConversation
    assert.equal(convs.length, 3)
    assert.equal(convs.find((c) => c.id === 'wac_f2')!.status, 'open')
    assert.equal(convs.find((c) => c.id === 'wac_f10')!.status, 'closed')
    // Mensagem NOSSA numa fechada recente: reabre com o dono.
    await conferir({
      semente: semente({}, { WhatsAppConversation: [fechada('wac_f3', '5511999990015', 1)] }),
      pedidos: [avisa({ Chat: '5511999990015@s.whatsapp.net', Sender: '5511900000000@s.whatsapp.net', ID: 'N1', IsFromMe: true }, { conversation: 'pelo celular' })],
    })
  })

  test('duas conversas do mesmo cliente (telefone e LID) são unidas, com as quatro coleções', async () => {
    const r = await conferir({
      semente: semente({ waMenuEnabled: false }, {
        WhatsAppConversation: [
          { id: 'wac_tel', remote_jid: '5511999990002', status: 'open', phase: 'novo', unread_count: 1, created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) },
          { id: 'wac_lid', remote_jid: '123456789012345@lid', remote_lid: '123456789012345', status: 'open', phase: 'novo', created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) },
        ],
        WhatsAppMessage: [
          { id: 'wam_b1', conversation_id: 'wac_lid', message_id: 'X1', body: 'oi pelo lid', from_me: false, created_at: iso(AGORA - DIA) },
          { id: 'wam_b2', conversation_id: 'wac_lid', message_id: 'X2', body: 'grafia antiga', from_me: true, created_at: iso(AGORA - DIA) },
        ],
        WaConversationEvents: [{ id: 'wae_b1', conversation_id: 'wac_lid', type: 'note', created_at: iso(AGORA - DIA) }],
        WaInternalNotes: [{ id: 'wan_b1', conversation_id: 'wac_lid', author_id: 'u_sup', body: 'nota', created_at: iso(AGORA - DIA) }],
        WaConversationTags: [{ id: 'wct_b1', conversation_id: 'wac_lid', tag_id: 'wat_1', created_at: iso(AGORA - DIA) }],
      }),
      pedidos: [avisa({ Chat: '123456789012345@lid', Sender: '123456789012345@lid', SenderAlt: '5511999990002@s.whatsapp.net', PushName: 'Rui', ID: 'U1', IsFromMe: false }, { conversation: 'agora com telefone' })],
    })
    const e = r.novo.estado
    assert.deepEqual(e.WhatsAppConversation.map((c) => c.id), ['wac_tel'])
    assert.equal(e.WhatsAppConversation[0].remote_lid, '123456789012345')
    assert.ok(e.WhatsAppMessage.every((m) => m.conversation_id === 'wac_tel'))
    assert.equal(e.WaInternalNotes[0].conversation_id, 'wac_tel')
  })

  test('só LID, com o telefone cadastrado no contato: a conversa é a do telefone', async () => {
    await conferir({
      semente: semente({ waMenuEnabled: false }, { CompanyContact: [{ id: 'cc_lid', name: 'Com LID', lid: '999888777666555', whatsapp: '11999990016', active: true }] }),
      pedidos: [avisa({ Chat: '999888777666555@lid', Sender: '999888777666555@lid', PushName: 'Lia', ID: 'L1', IsFromMe: false }, { conversation: 'só lid' })],
    })
  })

  test('fluxo: menu, resposta inválida, pergunta com validação, etiqueta, espera e fim', async () => {
    const tel = '5511999990020'
    const r = await conferir({
      semente: semente(),
      pedidos: [
        textoDoCliente(tel, 'Oi'),
        textoDoCliente(tel, 'quero pizza'),
        textoDoCliente(tel, '3'),
        textoDoCliente(tel, '123'),
        textoDoCliente(tel, '11.222.333/0001-81'),
        textoDoCliente(tel, 'obrigado'),
      ],
    })
    assert.deepEqual(r.novo.esperas, [3000])
    assert.equal(r.novo.estado.WhatsAppConversation[0].documento, '11222333000181')
    assert.ok(r.novo.saidas.length >= 5)
  })

  test('fluxo: opção com conteúdo e handoff, sem rodízio (fila, push da fila)', async () => {
    const tel = '5511999990021'
    const r = await conferir({ semente: semente(), pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, 'financeiro'), textoDoCliente(tel, 'alô?')] })
    assert.ok(r.novo.estado.PushNaFila.length > 0)
    assert.equal(r.novo.estado.WhatsAppConversation[0].phase, 'novo')
  })

  test('fluxo: handoff com rodízio (atendente online recebe, notificação e push)', async () => {
    const tel = '5511999990022'
    const r = await conferir({
      semente: semente({ waAutoAssignEnabled: true }, {
        WaAgentProfiles: [
          { id: 'wag_1', profile_id: 'u_sup', online: true, max_concurrent: 5 },
          { id: 'wag_2', profile_id: 'u_dev', online: false },
          { id: 'wag_3', profile_id: 'u_adm', online: 'true', max_concurrent: 1 },
        ],
        WhatsAppConversation: [{ id: 'wac_cheia', remote_jid: '5511999990099', status: 'open', phase: 'em_atendimento', assigned_to_id: 'u_adm', assigned_at: iso(AGORA - DIA), created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) }],
      }),
      pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, '2'), textoDoCliente(tel, 'mais uma')],
    })
    assert.equal(r.novo.notificacoes.length, 1)
    assert.equal(r.novo.estado.WhatsAppConversation.find((c) => c.remote_jid === tel)!.assigned_to_id, 'u_sup')
    // Só quem está no teto online: ninguém recebe, fica na fila.
    const r2 = await conferir({
      semente: semente({ waAutoAssignEnabled: true }, {
        WaAgentProfiles: [{ id: 'wag_3', profile_id: 'u_adm', online: true, max_concurrent: 1 }],
        WhatsAppConversation: [{ id: 'wac_cheia', remote_jid: '5511999990099', status: 'open', phase: 'em_atendimento', assigned_to_id: 'u_adm', assigned_at: iso(AGORA - DIA), created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) }],
      }),
      pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, '2')],
    })
    assert.equal(r2.novo.estado.WhatsAppConversation.find((c) => c.remote_jid === tel)!.assigned_to_id ?? null, null)
  })

  test('fluxo: opção sem destino e pergunta que esgota as tentativas vão para uma pessoa', async () => {
    const tel = '5511999990023'
    await conferir({ semente: semente(), pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, '4')] })
    const tel2 = '5511999990024'
    await conferir({ semente: semente({ waTextoHandoff: 'Texto do painel.' }), pedidos: [textoDoCliente(tel2, 'Oi'), textoDoCliente(tel2, 'Informar CNPJ'), textoDoCliente(tel2, 'x'), textoDoCliente(tel2, 'y')] })
  })

  test('fluxo: lista clicável (sucesso e falha) e envio que falha', async () => {
    const tel = '5511999990025'
    const rede = (url: string) => (url.endsWith('/actions/sendList') ? { status: 200, headers: {}, body: '{"id":"L1"}' } : { status: 500, headers: {}, body: 'erro' })
    const r = await conferir({ semente: semente({ waListaClicavel: true }), rede, pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, 'nada a ver')] })
    assert.ok(urls(r).includes('/actions/sendList'))
    const r2 = await conferir({ semente: semente({ waListaClicavel: true }), rede: () => ({ status: 500, headers: {}, body: 'fora' }), pedidos: [textoDoCliente(tel, 'Oi')] })
    assert.ok(r2.novo.estado.WaConversationEvents.length >= 2)
  })

  test('aviso ao plantão: handoff dentro da janela chama o plantonista', async () => {
    const tel = '5511999990026'
    const noite = Date.parse('2026-12-15T22:30:00.000Z') // 19h30 em São Paulo, terça
    const r = await conferir({
      agora: noite,
      semente: semente({}, {
        SupportSchedule: [{ id: 'sch_1', date: '2026-12-15', kind: 'plantao', agent_ids: ['u_semtel', 'u_plant'] }, { id: 'sch_2', week_start: '2026-12-14', week_end: '2026-12-20', n1_assigned: 'u_sup' }],
        WhatsAppConversation: [{ id: 'wac_esp', remote_jid: '5511999990098', contact_name: 'Esperando', status: 'open', phase: 'novo', aguardando_desde: iso(noite - 30 * MIN), created_at: iso(noite - DIA), updated_at: iso(noite - DIA) }],
      }),
      pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, '2')],
    })
    assert.ok(r.novo.saidas.some((s) => (s.body as any)?.number === '5511977776666'))
    assert.ok(r.novo.estado.WaConversationEvents.some((e) => e.kind === 'aviso_plantao'))
  })

  test('IA ligada: responde e carimba; teto de 3; sem chave registra e segue o menu', async () => {
    const ia = { waIaEnabled: true, wa_ia: { modelo: 'z-ai/glm-5.2:free', nivel: 'equilibrada', versao: 4, promptMontado: 'Você é o atendimento.' } }
    const rede = (url: string) => (url.includes('openrouter.ai')
      ? { status: 200, headers: {}, body: JSON.stringify({ choices: [{ message: { content: 'Olá! Sou a IA.' } }] }) }
      : { status: 200, headers: {}, body: '{}' })
    const r = await conferir({ semente: semente(ia), segredos: { ...SEGREDOS, ia_api_key: 'sk-ia' }, rede, pedidos: [textoDoCliente('5511999990027', 'Oi IA')] })
    assert.ok(urls(r).some((u) => u.includes('openrouter')))
    await conferir({
      semente: semente({ ...ia, wa_ia: JSON.stringify(ia.wa_ia) }, {
        WhatsAppConversation: [{ id: 'wac_ia', remote_jid: '5511999990028', status: 'open', phase: 'triagem', created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA) }],
        WaConversationEvents: [1, 2, 3].map((n) => ({ id: 'iar_' + n, conversation_id: n === 3 ? undefined : 'wac_ia', conversationId: n === 3 ? 'wac_ia' : undefined, kind: 'ia_resposta', created_at: iso(AGORA - n * MIN) })),
      }),
      segredos: { ...SEGREDOS, ia_api_key: 'sk-ia' }, rede,
      pedidos: [textoDoCliente('5511999990028', 'de novo')],
    })
    await conferir({ semente: semente(ia), pedidos: [textoDoCliente('5511999990029', 'Oi sem chave')] })
    // Provedor recusa: segue para o menu.
    await conferir({ semente: semente(ia), segredos: { ...SEGREDOS, ia_api_key: 'sk-ia' }, rede: () => ({ status: 429, headers: {}, body: '{}' }), pedidos: [textoDoCliente('5511999990030', 'Oi')] })
  })

  test('conta diferente da default: pelo `?k=` e pelo nosso número; `k` desconhecido e segredo errado recusam', async () => {
    const msg = (extra: Record<string, unknown>, query: Record<string, unknown> = {}) =>
      avisa({ Chat: '5511999990031@s.whatsapp.net', Sender: '5511999990031@s.whatsapp.net', PushName: 'Caio', ID: 'K' + JSON.stringify(query) + JSON.stringify(extra), IsFromMe: false, ...extra }, { conversation: 'oi conta 2' }, query)
    const r = await conferir({ semente: semente(), pedidos: [msg({}, { k: 'k-da-c2' })] })
    assert.equal(r.novo.estado.WhatsAppConversation[0].conta_id, 'c2')
    assert.equal((r.novo.saidas[0] as any).auth, 'Bearer tok-c2')
    const r2 = await conferir({ semente: semente(), pedidos: [msg({ RecipientAlt: '551188887777@s.whatsapp.net' })] })
    assert.equal(r2.novo.estado.WhatsAppConversation[0].conta_id, 'c2')
    const r3 = await conferir({ semente: semente(), pedidos: [msg({}, { k: 'nao-existe' }), msg({}, { K: 'k-da-c2' })] })
    assert.equal((r3.novo.body as any)[0].status, 403)
    const errado: Pedido = { ...(msg({}) as any), query: { token: 'errado' } }
    const r4 = await conferir({ semente: semente(), pedidos: [errado, { body: { jsonData: '{}', token: SEGREDO } }] })
    assert.deepEqual((r4.novo.body as any).map((x: any) => x.status), [403, 200])
    await conferir({ semente: semente(), segredos: {}, pedidos: [msg({})] })
  })

  test('respostas que o antigo dava sem gravar: broadcast, sem texto, phone required, `__tarefa` de fora', async () => {
    const r = await conferir({
      semente: semente(),
      pedidos: [
        avisa({ Chat: 'status@broadcast', ID: 'B1' }, { conversation: 'x' }),
        avisa({ Chat: '', ID: 'B2' }, { conversation: 'x' }),
        avisa({ Chat: '5511999990032@s.whatsapp.net', ID: 'B3' }, { protocolMessage: { type: 0 } }),
        avisa({ Chat: 'abc@s.whatsapp.net', ID: 'B4' }, { conversation: 'sem número' }),
        { body: { message: 'sem telefone' } },
        { body: { __tarefa: 'sem-resposta' } },
        { body: { phone: '5511999990033', message: 'formato simples', name: 'Zé', message_id: 'S1' } },
        { body: { remote_jid: '5511999990033', body: '' } },
      ],
    })
    assert.deepEqual((r.novo.body as any).map((x: any) => x.status), [200, 200, 200, 400, 400, 400, 201, 200])
  })

  test('payload repetido: o novo descarta (mudança nº 1) — estado igual ao do antigo depois da PRIMEIRA', async () => {
    const p = textoDoCliente('5511999990034', 'Oi, repetido')
    const r = await osDois({ segredos: SEGREDOS, semente: semente(), pedidos: [p], pedidosNovo: [p, p] }, b.pool)
    const { body: bn, ...restoNovo } = r.nn as any
    const { body: ba, ...restoAntigo } = r.na as any
    assert.deepEqual(restoNovo, restoAntigo)
    assert.deepEqual(bn[0], ba[0])
    assert.deepEqual(bn[1], { status: 200, body: { success: true, data: { enfileirada: false, repetida: true } } })
    assert.deepEqual(r.novo.enfileirados.length, 1)
    // O antigo, com a mesma mensagem duas vezes, gravava duas linhas: é a mudança.
    const dupla = await rodarAntigo({ segredos: SEGREDOS, semente: semente(), pedidos: [p, p] })
    assert.equal(dupla.estado.WhatsAppMessage.filter((m) => m.from_me === false).length, 2)
  })

  test('reentrega do worker (a mesma entrada processada duas vezes) não refaz nada', async () => {
    const tel = '5511999990035'
    const c: CenarioEntrada = { segredos: SEGREDOS, semente: semente(), pedidos: [textoDoCliente(tel, 'Oi'), textoDoCliente(tel, '3')] }
    const n = await prepararNovo(b.pool, c)
    for (const p of c.pedidos) {
      if ('tarefa' in p) continue
      await executarRota(ROTA, { ...n.base(), query: p.query ?? {}, body: structuredClone(p.body), fila: n.fila as unknown as Fila })
    }
    const ctxW = () => ({ ...n.base(), user: { type: 'agendador' }, agendadorInterno: true })
    for (const t of n.fila.trabalhos) await processarEntrada(ctxW(), t.dados as DadosEntrada, { dormir: n.dormir })
    const foto = async () => ({
      conversas: await T.conversas.buscar(b.pool, {}, { ordem: 'seq asc' }),
      mensagens: await T.mensagens.buscar(b.pool, {}, { ordem: 'seq asc' }),
      eventos: await T.eventos.buscar(b.pool, {}, { ordem: 'seq asc' }),
      fila: n.camada.linhas('PushNaFila'),
    })
    const antes = await foto()
    const saidasAntes = n.saidas.length
    assert.ok(saidasAntes >= 2)
    for (const t of n.fila.trabalhos) {
      const r = await processarEntrada(ctxW(), t.dados as DadosEntrada, { dormir: n.dormir })
      assert.deepEqual(r.body, { success: true, data: { repetida: true } })
    }
    assert.deepEqual(await foto(), antes)
    assert.equal(n.saidas.length, saidasAntes)
    // A chave de partição é a conta + o número; a id única, a conta + a id da Avisa.
    assert.deepEqual(n.fila.trabalhos.map((t) => t.conversa), ['default|' + tel, 'default|' + tel])
    assert.ok(n.fila.ids.every((id) => /^default\|MSG\d+$/.test(String(id))))
  })

  test('guardas: nenhuma — os 19 chamadores recebem o mesmo (o webhook não olha quem chama)', async () => {
    for (const quem of CHAMADORES) {
      const p = textoDoCliente('5511999990050', 'Oi') as { body: unknown; query?: Record<string, unknown> }
      const c: CenarioEntrada = { segredos: SEGREDOS, semente: semente(), pedidos: [p] }
      const antigo = await rodarAntigo(c)
      const n = await prepararNovo(b.pool, c)
      const r = await executarRota(ROTA, { ...n.base(), user: quem.user ?? null, headers: quem.headers ?? {}, query: p.query ?? {}, body: structuredClone(p.body), fila: n.fila as unknown as Fila })
      assert.deepEqual(r, { status: 200, body: { success: true, data: { enfileirada: true } } }, quem.nome)
      assert.equal(antigo.body && (antigo.body as any)[0].status, 201, quem.nome)
    }
  })

  test('sem-resposta: segue a saída do card cujo prazo venceu; o resto fica', async () => {
    const conv = (id: string, tel: string, desdeMin: number, extra: Record<string, unknown> = {}): Linha => ({
      id, remote_jid: tel, contact_name: 'Cli ' + id, status: 'open', phase: 'triagem', menu_node: 'menu1',
      fluxo_esperando_desde: iso(AGORA - desdeMin * MIN), created_at: iso(AGORA - DIA), updated_at: iso(AGORA - DIA), ...extra,
    })
    const r = await conferir({
      semente: semente({}, {
        WhatsAppConversation: [
          conv('wac_v', '5511999990040', 30),
          conv('wac_p', '5511999990041', 5),
          conv('wac_d', '5511999990042', 30, { assigned_to_id: 'u_sup' }),
          conv('wac_x', '5511999990043', 30, { menu_node: 'nao_existe' }),
          conv('wac_i', '5511999990044', 30, { fluxo_esperando_desde: 'ontem' }),
        ],
      }),
      pedidos: [{ tarefa: 'sem-resposta' }],
    })
    const corpo = (r.novo.body as any)[0].body
    assert.equal(corpo.data.seguidas, 1)
    assert.equal(r.novo.estado.WhatsAppConversation.find((c) => c.id === 'wac_v')!.menu_node, null)
    // Menu desligado: nada segue.
    await conferir({ semente: semente({ waMenuEnabled: false }, { WhatsAppConversation: [conv('wac_v', '5511999990040', 30)] }), pedidos: [{ tarefa: 'sem-resposta' }] })
  })
})
