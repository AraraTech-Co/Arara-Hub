/**
 * Paridade da manutenção: 490m (varredura do plantão), 517 (arquivamento) e
 * 490f (unir duplicatas), contra o handler de hoje.
 *
 * 490m e 517 só aceitam o agendador. No lado antigo o token do processo fica
 * em `globalThis.__araraAgendadorToken` do vm (não enumerável, como no boot da
 * API) e vai em `ctx.agendadorInterno`; no novo, a prova é
 * `ctx.agendadorInterno === true`.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeManutencao, tarefaArquivar, tarefaVarrerPlantao } from '../src/rotas/manutencao.js'
import { contextoInterno } from '../src/nucleo/interno.js'
import { executarEnvelope } from '../src/http/executar.js'
import { Registro } from '../src/nucleo/rota.js'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'
import { limparBanco, type Linha } from './legado/bancada.js'
import { Camada, MODELS_PLATAFORMA } from './legado/camada.js'
import { CHAMADORES, PERFIS, SESSOES } from './legado/pessoas.js'
import { conferir, rodarLados, type CenarioMais } from './operacao-_bancada.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeManutencao.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}
const VARRER = '490m whatsapp POST /whatsapp/plantao/varrer ('
const ARQUIVAR = '517 whatsapp POST /whatsapp/manutencao/arquivar ('
const UNIR = '490f whatsapp POST /whatsapp/manutencao/unir-duplicatas ('

// ── 490m ────────────────────────────────────────────────────────────────────
// 15/12/2026 é terça: plantão padrão das 18h às 22h em São Paulo (21h–01h UTC).
const DENTRO = Date.parse('2026-12-15T22:30:00.000Z') // 19:30 em SP, janela aberta às 18:00 (21:00Z)
const FORA = Date.parse('2026-12-15T13:00:00.000Z') // 10:00 em SP
const SABADO = Date.parse('2026-12-19T11:30:00.000Z') // 08:30 em SP, sábado (08h–22h)
const JANELA = String(Date.parse('2026-12-15T21:00:00.000Z'))

const PESSOAS: Linha[] = [
  ...PERFIS,
  { id: 'u_plant', role: 'support', active: true, full_name: 'Paula Plantão', phone: '(11) 98888-7777' },
  { id: 'u_fixo', role: 'support', active: true, name: 'Fábio Fixo', telefone: '1133334444' },
  { id: 'u_semtel', role: 'support', active: true, name: 'Sem Telefone' },
  { id: 'u_ddi', role: 'support', active: true, name: 'Dora DDI', phone: '351912345678' },
]

const esp = (id: string, extra: Linha): Linha => ({
  id, status: 'open', phase: 'novo', remote_jid: '55119' + id.replace(/\D/g, '').padStart(8, '0') + '@s.whatsapp.net',
  created_at: '2026-12-15T20:00:00.000Z', updated_at: '2026-12-15T20:00:00.000Z', ...extra,
})

const FILA: Linha[] = [
  esp('wac_1', { contact_name: 'Maria', aguardando_desde: '2026-12-15T21:10:00.000Z' }),
  esp('wac_2', { aguardando_desde: '2026-12-15T21:05:00.000Z' }),
  esp('wac_3', { contactName: 'João', aguardando_desde: '2026-12-15T19:00:00.000Z' }),
  esp('wac_4', { contact_name: 'Pausada', aguardando_desde: '2026-12-15T21:00:00.000Z', robo_pausado_ate: '2026-12-15T23:00:00.000Z' }),
  esp('wac_5', { contact_name: 'Com dono', aguardando_desde: '2026-12-15T21:00:00.000Z', assigned_to_id: 'u_sup', first_response_at: '2026-12-15T21:01:00.000Z' }),
  esp('wac_6', { contact_name: 'Dono sem resposta', aguardando_desde: '2026-12-15T21:20:00.000Z', assigned_to_id: 'u_sup' }),
  esp('wac_7', { contact_name: 'Grupo', aguardando_desde: '2026-12-15T21:00:00.000Z', is_group: true }),
  esp('wac_8', { contact_name: 'Sem espera' }),
  esp('wac_9', { contact_name: 'Avisada há 2 min', aguardando_desde: '2026-12-15T21:00:00.000Z', aviso_plantao_n: 1, aviso_plantao_janela: JANELA, aviso_plantao_em: '2026-12-15T22:28:00.000Z' }),
  esp('wac_10', { contact_name: 'Avisada há 6 min', aguardando_desde: '2026-12-15T21:02:00.000Z', aviso_plantao_n: 2, aviso_plantao_janela: JANELA, aviso_plantao_em: '2026-12-15T22:24:00.000Z' }),
  esp('wac_11', { contact_name: 'Quatro avisos', aguardando_desde: '2026-12-15T21:00:00.000Z', aviso_plantao_n: 4, aviso_plantao_janela: JANELA, aviso_plantao_em: '2026-12-15T22:00:00.000Z' }),
  esp('wac_12', { contact_name: 'Janela de ontem', aguardando_desde: '2026-12-15T21:03:00.000Z', aviso_plantao_n: 4, aviso_plantao_janela: '1', aviso_plantao_em: '2026-12-14T22:00:00.000Z' }),
  esp('wac_13', { contact_name: 'Encerrada', status: 'closed', aguardando_desde: '2026-12-15T21:00:00.000Z' }),
  esp('wac_14', { contact_name: 'Da conta 2', conta_id: 'c2', aguardando_desde: '2026-12-15T18:00:00.000Z' }),
]

const ESCALA_HOJE: Linha[] = [
  { id: 'sch_w', week_start: '2026-12-14', week_end: '2026-12-20', n1_assigned: 'u_fixo', n2_assigned: 'u_fixo', backup_assigned: 'u_plant' },
  { id: 'sch_d', date: '2026-12-15', kind: 'diario', agent_ids: ['u_semtel', 'u_fixo'] },
  { id: 'sch_p', date: '2026-12-15T00:00:00.000Z', kind: 'plantao', agent_ids: JSON.stringify(['u_semtel', 'u_plant', 'u_fixo']) },
  { id: 'sch_war', date: '2026-12-15', type: 'WarRoom', kind: 'plantao', agent_ids: ['u_ddi'] },
  { id: 'sch_ontem', date: '2026-12-14', kind: 'plantao', agent_ids: ['u_ddi'] },
]

const BASE_490M: Record<string, Linha[]> = {
  Profile: PESSOAS,
  Sessao: SESSOES,
  SystemSettings: [{ id: 'sys_1', wa_avisos: { prazo_min: null } }],
  SupportSchedule: ESCALA_HOJE,
  WhatsAppConversation: FILA,
}
const TOKENS = { whatsapp_token: 'tok-default', whatsapp_token_c2: 'tok-c2' }

/** A Avisa recusa o número com o 9 e aceita o "sem 9" (sem estado: cada lado da bancada vê o mesmo). */
const recusaPrimeiro = () => (_url: string, init: { body?: string }) =>
  ({ status: JSON.parse(String(init.body)).number === '5511988887777' ? 500 : 200, headers: {}, body: '{}' })

type Pedido = Partial<CenarioMais>
const C490M: Pedido[] = [
  { agora: DENTRO, segredos: TOKENS },
  { agora: DENTRO, segredos: TOKENS, rede: recusaPrimeiro() },
  { agora: DENTRO, segredos: TOKENS, rede: () => { throw new Error('rede caiu') } },
  { agora: DENTRO, segredos: TOKENS, rede: () => ({ status: 503, headers: {}, body: '' }) },
  { agora: DENTRO },
  { agora: FORA, segredos: TOKENS },
  { agora: SABADO, segredos: TOKENS, semente: { ...BASE_490M, SupportSchedule: [ESCALA_HOJE[0]] } },
  // uma só na fila: texto_uma com o link da conversa, e texto configurado
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', wa_avisos: JSON.stringify({ texto_uma: 'Atenção: {{nome}} desde {{desde}}', texto_varias: '{{x}}' }) }], WhatsAppConversation: [FILA[0]] } },
  // texto configurado com variável que não resolve: cai no padrão
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', wa_avisos: { texto_varias: 'Fila: {{quantas}} {{nada}}' } }] } },
  // prazo de 30 min do card: quem espera desde antes da janela conta a partir da abertura
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', wa_avisos: { prazo_min: 30 } }] } },
  // prazo de 120: ninguém vencido, todos dentro do prazo do card
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', wa_avisos: { prazo_min: 120 } }] } },
  // ninguém na fila
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, WhatsAppConversation: [FILA[3], FILA[7]] } },
  // escala sem ninguém com telefone
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SupportSchedule: [{ id: 'x', date: '2026-12-15', agent_ids: 'u_semtel' }] } },
  // sem escala nenhuma
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SupportSchedule: [] } },
  // horário e fuso configurados (waHorario em texto), plantão só às terças 10h–11h em Lisboa
  { agora: Date.parse('2026-12-15T10:30:00.000Z'), segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', waHorario: JSON.stringify({ fuso: 'Europe/Lisbon', plantao: { '2': [['10:00', '11:00'], ['xx', '12:00']] } }) }] } },
  // fuso inválido: o relógio cai em UTC-3
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', wa_horario: { timezone: 'Lua/Base', plantao: { '2': [['18:00', '22:00']] } } }] } },
  // configuração ilegível
  { agora: DENTRO, segredos: TOKENS, semente: { ...BASE_490M, SystemSettings: [{ id: 's', waHorario: '{quebrado' }] } },
  // a mais antiga é da conta c2 e não há token próprio: cai no token único
  { agora: DENTRO, segredos: { whatsapp_token: 'tok-default' } },
  // a Avisa só aceita o token da conta da conversa mais antiga (c2): o token escolhido muda o desfecho
  { agora: DENTRO, segredos: TOKENS, rede: (_u, init) => ({ status: init.headers?.Authorization === 'Bearer tok-c2' ? 200 : 401, headers: {}, body: '' }) },
  // telefone de 12 dígitos (sem o 9) e de fora do Brasil
  { agora: DENTRO, segredos: TOKENS, rede: () => ({ status: 404, headers: {}, body: '' }), semente: { ...BASE_490M, SupportSchedule: [{ id: 'x', date: '2026-12-15', kind: 'plantao', agent_ids: ['u_fixo', 'u_ddi'] }] } },
]

// ── 517 ─────────────────────────────────────────────────────────────────────
const DIAS = (n: number) => new Date(Date.parse('2026-12-15T13:00:00.000Z') - n * 86400000).toISOString()
const arq = (id: string, extra: Linha): Linha => ({ id, remote_jid: id + '@s.whatsapp.net', created_at: DIAS(30), ...extra })
const BASE_517: Record<string, Linha[]> = {
  Profile: PERFIS,
  Sessao: SESSOES,
  WhatsAppConversation: [
    arq('wac_1', { status: 'closed', phase: 'resolvido', resolved_at: DIAS(10), updated_at: DIAS(1) }),
    arq('wac_2', { status: 'closed', phase: 'novo', updated_at: DIAS(9) }),
    arq('wac_3', { status: 'closed', phase: 'arquivada', updated_at: DIAS(20) }),
    arq('wac_4', { status: 'open', phase: 'resolvido', resolved_at: DIAS(15) }),
    arq('wac_5', { status: 'closed', phase: 'resolvido', resolved_at: DIAS(3) }),
    arq('wac_6', { status: 'closed', phase: 'resolvido', resolved_at: 'ontem' }),
    arq('wac_7', { status: 'closed', resolvedAt: DIAS(8) }),
    arq('wac_8', { status: 'closed', phase: 'resolvido', resolved_at: DIAS(10) }),
    arq('wac_9', { phase: 'resolvido', resolved_at: DIAS(40) }),
    arq('wac_10', { status: 'closed', phase: 'em_atendimento', updated_at: DIAS(7) }),
  ],
}
const MUITAS: Linha[] = Array.from({ length: 105 }, (_, i) => arq('wac_m' + i, { status: 'closed', phase: i % 3 ? 'resolvido' : 'novo', resolved_at: i % 7 ? DIAS(8 + (i % 11)) : undefined, updated_at: DIAS(9 + (i % 5)) }))

// ── 490f ────────────────────────────────────────────────────────────────────
const d = (id: string, rj: string, extra: Linha): Linha => ({ id, remote_jid: rj, created_at: '2026-09-01T10:00:00.000Z', updated_at: '2026-09-01T10:00:00.000Z', ...extra })
const BASE_490F: Record<string, Linha[]> = {
  Profile: PERFIS,
  Sessao: SESSOES,
  WhatsAppConversation: [
    d('wac_a1', '5511988887777@s.whatsapp.net', { status: 'closed', phase: 'resolvido', contact_name: 'Ana Cliente', company_id: 'co_1', ticket_id: 'tk_1', updated_at: '2026-09-10T10:00:00.000Z' }),
    d('wac_a2', '5511988887777@s.whatsapp.net', { status: 'open', phase: 'novo', contact_name: 'Arara Tech Suporte', updated_at: '2026-09-05T10:00:00.000Z' }),
    d('wac_a3', '5511988887777@s.whatsapp.net', { status: 'closed', phase: 'novo', assigned_to_id: 'u_sup', unit_id: 'un_1', updated_at: '2026-09-12T10:00:00.000Z' }),
    d('wac_l1', '123456789012345@lid', { status: 'closed', contactName: 'Lid Um', remote_lid: '123456789012345@lid', updated_at: '2026-09-02T10:00:00.000Z' }),
    d('wac_l2', '123456789012345@lid', { status: 'closed', updated_at: '2026-09-03T10:00:00.000Z' }),
    d('wac_t1', '5511977776666@s.whatsapp.net', { status: 'open', phase: 'novo', contact_name: 'arara tech', updated_at: '2026-09-03T10:00:00.000Z' }),
    d('wac_t2', '5511977776666@s.whatsapp.net', { status: 'open', contact_name: 'ARARA TECH - suporte', assigned_to_id: 'u_adm', updated_at: '2026-09-03T10:00:00.000Z' }),
    d('wac_s', '5511966665555@s.whatsapp.net', { status: 'open' }),
    d('wac_v', '', { status: 'open' }),
    d('wac_g', 'grupo@g.us', { status: 'open' }),
  ],
  WhatsAppMessage: [
    { id: 'wam_1', conversation_id: 'wac_a2', message_id: 'm1', body: 'oi', created_at: '2026-09-05T10:00:00.000Z' },
    { id: 'wam_2', conversation_id: 'wac_a3', message_id: 'm2', body: 'olá', created_at: '2026-09-12T10:00:00.000Z' },
    { id: 'wam_3', conversation_id: 'wac_outra', conversationId: 'wac_a3', message_id: 'm3', body: 'camel', created_at: '2026-09-12T10:01:00.000Z' },
    { id: 'wam_4', conversation_id: 'wac_l1', conversationId: 'wac_l1', message_id: 'm4', created_at: '2026-09-02T10:00:00.000Z' },
    { id: 'wam_5', conversation_id: 'wac_t1', message_id: 'm5', created_at: '2026-09-03T10:00:00.000Z' },
  ],
  WaConversationEvents: [
    { id: 'wev_1', conversation_id: 'wac_a2', kind: 'assumiu', created_at: '2026-09-05T10:00:00.000Z' },
    { id: 'wev_2', conversation_id: 'wac_l1', kind: 'nota', created_at: '2026-09-02T10:00:00.000Z' },
  ],
  WaConversationTags: [{ id: 'wct_1', conversation_id: 'wac_a3', tag_id: 'wat_1', created_at: '2026-09-12T10:00:00.000Z' }],
  WaInternalNotes: [{ id: 'win_1', conversation_id: 'wac_a2', author_id: 'u_sup', body: 'nota', created_at: '2026-09-05T10:00:00.000Z' }],
}

const CASOS: Array<{ marca: string; pedidos: Pedido[] }> = [
  { marca: VARRER, pedidos: C490M },
  { marca: ARQUIVAR, pedidos: [
    { segredos: {} },
    { semente: { ...BASE_517, WhatsAppConversation: [...BASE_517.WhatsAppConversation, ...MUITAS] } },
    { semente: { ...BASE_517, WhatsAppConversation: [] } },
  ] },
  { marca: UNIR, pedidos: [
    { req: { method: 'POST', body: {} } },
    { req: { method: 'POST', body: { simular: false } } },
    { req: { method: 'POST', body: { simular: 'false' } } },
    { req: { method: 'POST', body: { simular: 'nao' } } },
    { req: { method: 'POST', body: { simular: false }, user: { id: 'u_sup' } } },
    { req: { method: 'POST', body: { simular: false }, user: { id: 'u_ger' } } },
    { req: { method: 'POST', body: { simular: false } }, semente: { ...BASE_490F, WhatsAppConversation: BASE_490F.WhatsAppConversation.filter((c) => c.id === 'wac_s') } },
  ] },
]
const SEMENTE_DE: Record<string, Record<string, Linha[]>> = { [VARRER]: BASE_490M, [ARQUIVAR]: BASE_517, [UNIR]: BASE_490F }
const AGENDADOR: Record<string, boolean> = { [VARRER]: true, [ARQUIVAR]: true, [UNIR]: false }

function cenario(marca: string, p: Pedido, extra: Partial<CenarioMais> = {}): CenarioMais {
  return {
    semente: SEMENTE_DE[marca],
    ...(AGENDADOR[marca] ? { agendador: 'certo' as const } : {}),
    ...p,
    ...extra,
    marca,
    rota: rota(marca),
    req: { method: 'POST', user: { id: 'u_adm' }, ...(p.req ?? {}), ...(extra.req ?? {}) },
  }
}

describe('paridade da manutenção', () => {
  for (const caso of CASOS) {
    test(`${caso.marca} — guardas, com todos os chamadores`, async () => {
      for (const quem of CHAMADORES) {
        // 490m e 517: chamada de fora (sem a prova do agendador) recebe 401 sem corpo, seja quem for.
        const agendador = AGENDADOR[caso.marca] ? ('ausente' as const) : undefined
        const a = await conferir(cenario(caso.marca, { ...caso.pedidos[0], agendador }, { req: { user: quem.user, headers: quem.headers } }), b.pool)
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
        if (AGENDADOR[caso.marca]) assert.deepEqual([a.status, a.body], [401, undefined])
      }
    })
    test(`${caso.marca} — comportamento`, async () => {
      for (const [i, p] of caso.pedidos.entries()) {
        await conferir(cenario(caso.marca, p), b.pool).catch((e) => { throw new Error(`pedido ${i}: ${e.message}`) })
      }
    })
  }

  test('490m e 517: token errado, cabeçalho ou campo "true" em texto não passam', async () => {
    for (const marca of [VARRER, ARQUIVAR]) {
      const a = await conferir(cenario(marca, { agora: DENTRO, segredos: TOKENS, agendador: 'errado', ctxNovo: { agendadorInterno: 'x'.repeat(64) as unknown as boolean } }), b.pool)
      assert.deepEqual([a.status, a.body], [401, undefined])
      const h = await conferir(cenario(marca, { agora: DENTRO, segredos: TOKENS, agendador: 'ausente', req: { headers: { 'x-agendador': 'true' } }, ctxNovo: { agendadorInterno: 'true' as unknown as boolean } }), b.pool)
      assert.deepEqual([h.status, h.body], [401, undefined])
    }
  })

  test('490m: os casos exercitam os ramos (aviso, lembrete, ritmo, prazo, escala)', async () => {
    const r = (p: Pedido) => conferir(cenario(VARRER, p), b.pool)
    const a = await r(C490M[0])
    const data = (a.body as any).data
    // esperando: 3, 14 (antes da janela), 2, 1, 6, 10 (lembrete), 12 (janela velha) — não 4, 5, 7, 8, 9, 11, 13
    assert.deepEqual(data, { varreu: true, avisou: true, para: 'u_plant', conversas: 7 })
    assert.equal(a.saidas.length, 1)
    assert.equal((a.saidas[0].body as any).number, '5511988887777')
    assert.match((a.saidas[0].body as any).message, /7 conversas aguardam[\s\S]*• João \(desde 16:00\)[\s\S]*• e mais 4/)
    const c10 = a.estado.WhatsAppConversation.find((c) => c.id === 'wac_10')!
    assert.equal(c10.aviso_plantao_n, 3)
    const c12 = a.estado.WhatsAppConversation.find((c) => c.id === 'wac_12')!
    assert.deepEqual([c12.aviso_plantao_n, c12.aviso_plantao_janela], [1, JANELA])
    const ev = a.estado.WaConversationEvents.at(-1)!
    assert.deepEqual(JSON.parse(String(ev.payload)), { origem: 'agendador', para: 'u_plant', enviado: true, http: 200, conversas: 7, lembretes: 1, recibo: 'a Avisa não confirma entrega' })
    // a mais antiga (wac_14) é da conta c2: token próprio
    // recusa do primeiro número: tenta o "sem 9"
    const b2 = await r(C490M[1])
    assert.deepEqual(b2.saidas.map((s) => (s.body as any).number), ['5511988887777', '551188887777'])
    // sem token: não sai nada, mas o contador anda
    const s = await r(C490M[4])
    assert.deepEqual([s.saidas.length, (s.body as any).data.avisou], [0, false])
    assert.equal(s.estado.WhatsAppConversation.find((c) => c.id === 'wac_1')!.aviso_plantao_n, 1)
    assert.equal((await r(C490M[5])).body && ((await r(C490M[5])).body as any).data.motivo, 'fora da janela de plantão')
    assert.equal(((await r(C490M[10])).body as any).data.motivo.startsWith('ninguém com prazo vencido ('), true)
    assert.equal(((await r(C490M[11])).body as any).data.motivo, 'ninguém novo na fila')
    assert.equal(((await r(C490M[12])).body as any).data.motivo, 'sem plantonista com telefone')
    assert.equal(((await r(C490M[14])).body as any).data.varreu, true)
    const um = await r(C490M[7])
    assert.match((um.saidas[0].body as any).message, /^Atenção: Maria desde 18:10\n\nhttps:\/\/suporte\.arara-tech\.com\/inbox\?c=wac_1$/)
  })

  test('517: os casos exercitam os ramos (teto de 100, restantes, desempate)', async () => {
    const a = await conferir(cenario(ARQUIVAR, {}), b.pool)
    assert.deepEqual((a.body as any).data, { arquivadas: 4, falhas: 0, restantes: 0, falhas_de_leitura: 0 })
    const arquivadas = a.estado.WhatsAppConversation.filter((c) => c.phase === 'arquivada').map((c) => c.id).sort()
    assert.deepEqual(arquivadas, ['wac_1', 'wac_2', 'wac_3', 'wac_7', 'wac_8'].sort())
    const m = await conferir(cenario(ARQUIVAR, CASOS[1].pedidos[1]), b.pool)
    assert.equal((m.body as any).data.arquivadas, 100)
    assert.ok((m.body as any).data.restantes > 0)
  })

  test('490f: os casos exercitam os ramos (move, herda, apaga, nome próprio)', async () => {
    const a = await conferir(cenario(UNIR, { req: { method: 'POST', body: { simular: false } } }), b.pool)
    const plano = (a.body as any).data.plano
    assert.equal(plano.length, 3)
    const tel = plano.find((p: any) => p.alvo === 'wac_a2')
    assert.deepEqual(tel.movidas, { mensagens: 2, eventos: 0, etiquetas: 1, notas: 0 })
    const lid = plano.find((p: any) => p.alvo === 'wac_l2')
    assert.deepEqual(lid.movidas, { mensagens: 2, eventos: 1, etiquetas: 0, notas: 0 })
    assert.ok(!a.estado.WhatsAppConversation.some((c) => c.id === 'wac_a1' || c.id === 'wac_a3'))
    const alvo = a.estado.WhatsAppConversation.find((c) => c.id === 'wac_a2')!
    assert.deepEqual([alvo.contact_name, alvo.company_id, alvo.assigned_to_id, alvo.phase], ['Ana Cliente', 'co_1', 'u_sup', 'em_atendimento'])
    assert.ok(a.estado.WhatsAppMessage.every((m) => m.conversation_id !== 'wac_a3' && m.conversationId !== 'wac_a3'))
    const sim = await conferir(cenario(UNIR, { req: { method: 'POST', body: {} } }), b.pool)
    assert.equal((sim.body as any).data.simulado, true)
    assert.equal(sim.estado.WhatsAppConversation.length, 10)
  })

  test('490f: mensagem/etiqueta que o alvo já tem — mesma resposta; a cópia repetida sai (mudança 1)', async () => {
    const semente = {
      ...BASE_490F,
      WhatsAppConversation: BASE_490F.WhatsAppConversation.filter((c) => ['wac_a1', 'wac_a2'].includes(String(c.id))),
      WhatsAppMessage: [
        { id: 'wam_x1', conversation_id: 'wac_a2', message_id: 'AVISA1', body: 'oi', created_at: '2026-09-05T10:00:00.000Z' },
        { id: 'wam_x2', conversation_id: 'wac_a1', message_id: 'AVISA1', body: 'oi', created_at: '2026-09-05T10:00:00.000Z' },
        { id: 'wam_x3', conversation_id: 'wac_a1', message_id: 'AVISA2', body: 'tchau', created_at: '2026-09-05T10:01:00.000Z' },
      ],
      WaConversationTags: [
        { id: 'wct_x1', conversation_id: 'wac_a2', tag_id: 'wat_1', created_at: '2026-09-05T10:00:00.000Z' },
        { id: 'wct_x2', conversation_id: 'wac_a1', tag_id: 'wat_1', created_at: '2026-09-05T10:00:00.000Z' },
      ],
    }
    const c = cenario(UNIR, { semente, req: { method: 'POST', body: { simular: false } } })
    const { antigo, novo } = await rodarLados(c, b.pool)
    // Resposta, saídas e notificações iguais; as movidas contam a cópia, como hoje.
    assert.deepEqual([novo.status, novo.body, novo.saidas, novo.notificacoes], [antigo.status, antigo.body, antigo.saidas, antigo.notificacoes])
    assert.deepEqual((novo.body as any).data.plano[0].movidas, { mensagens: 2, eventos: 0, etiquetas: 1, notas: 0 })
    assert.equal((novo.body as any).data.plano[0].nao_apagadas, undefined)
    // Estado: o antigo menos as cópias repetidas (wam_x2, wct_x2), e nada mais.
    const sem = (l: Linha[], id: string) => l.filter((x) => x.id !== id)
    assert.deepEqual(novo.estado.WhatsAppMessage, sem(antigo.estado.WhatsAppMessage, 'wam_x2'))
    assert.deepEqual(novo.estado.WaConversationTags, sem(antigo.estado.WaConversationTags, 'wct_x2'))
    assert.equal(antigo.estado.WhatsAppMessage.length, 3)
    assert.deepEqual({ ...novo.estado, WhatsAppMessage: [], WaConversationTags: [] }, { ...antigo.estado, WhatsAppMessage: [], WaConversationTags: [] })
    const msgs = await T.mensagens.buscar(b.pool, {}, { ordem: 'seq asc' })
    assert.deepEqual(msgs.map((m) => [m.id, m.conversation_id]), [['wam_x1', 'wac_a2'], ['wam_x3', 'wac_a2']])
    const tags = await T.conversaTags.buscar(b.pool, {}, { ordem: 'seq asc' })
    assert.deepEqual(tags.map((t) => [t.id, t.conversation_id]), [['wct_x1', 'wac_a2']])
    assert.deepEqual((await T.conversas.buscar(b.pool)).map((x) => x.id), ['wac_a2'])
  })

  test('490f: sobra que não prova o vazio de TODOS os vínculos não é apagada (só o lado novo: a falha é do banco)', async () => {
    // O antigo não tem como falhar uma gravação na camada em memória; aqui um
    // gatilho recusa mover o evento da sobra. Mensagens movem (completo), o
    // evento não: a sobra fica e entra em `nao_apagadas`.
    await b.pool.query(`CREATE OR REPLACE FUNCTION trava_evento() RETURNS trigger AS $$ BEGIN IF OLD.id = 'wev_trava' THEN RAISE EXCEPTION 'travado'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
    try {
      await limparBanco(b.pool)
      await b.pool.query(`CREATE TRIGGER trava_evento BEFORE UPDATE ON eventos FOR EACH ROW EXECUTE FUNCTION trava_evento()`)
      for (const c of BASE_490F.WhatsAppConversation.filter((x) => ['wac_a1', 'wac_a2'].includes(String(x.id)))) await T.conversas.criar(b.pool, c)
      await T.mensagens.criar(b.pool, { id: 'wam_t', conversation_id: 'wac_a1', message_id: 'mt', created_at: '2026-09-05T10:00:00.000Z' })
      await T.eventos.criar(b.pool, { id: 'wev_trava', conversation_id: 'wac_a1', kind: 'x', created_at: '2026-09-05T10:00:00.000Z' })
      const camada = new Camada(DENTRO)
      camada.semear('Profile', PERFIS)
      const ctx: any = {
        method: 'POST', params: {}, query: {}, body: { simular: false }, rawBody: null, files: null, filesTruncated: false, headers: {},
        user: { id: 'u_adm' }, app: { id: 'a', slug: 'portal-suporte', name: 'P' }, db: b.pool,
        plat: { models: camada.models(MODELS_PLATAFORMA), secrets: { get: async () => null }, notify: async (n: unknown) => n },
        rede: { fetch: async () => ({ status: 200, headers: {}, body: '{}' }) }, relogio: { agora: () => DENTRO }, log: { info() {}, warn() {}, error() {} },
      }
      const r: any = await rota(UNIR).executar(ctx)
      assert.deepEqual(r.body.data.plano[0].nao_apagadas, ['wac_a1'])
      assert.deepEqual(r.body.data.plano[0].movidas, { mensagens: 1, eventos: 0, etiquetas: 0, notas: 0 })
      assert.deepEqual((await T.conversas.buscar(b.pool, {}, { ordem: 'seq asc' })).map((x) => x.id), ['wac_a1', 'wac_a2'])
    } finally {
      await b.pool.query('DROP TRIGGER IF EXISTS trava_evento ON eventos')
    }
  })

  test('as tarefas do agendador chamam 490m e 517 pelo contexto interno; o envelope HTTP nunca passa', async () => {
    await limparBanco(b.pool)
    const camada = new Camada(DENTRO)
    camada.semear('Profile', PESSOAS)
    camada.semear('SupportSchedule', ESCALA_HOJE)
    camada.semear('SystemSettings', [])
    for (const l of FILA.slice(0, 3)) await T.conversas.criar(b.pool, l)
    await T.conversas.criar(b.pool, { id: 'wac_velha', status: 'closed', phase: 'resolvido', resolved_at: '2026-11-01T00:00:00.000Z' })
    const enviadas: string[] = []
    const base = {
      pool: b.pool,
      app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
      plataforma: async () => ({ models: camada.models(MODELS_PLATAFORMA), secrets: { get: async (n: string) => (n === 'whatsapp_token' ? 'tok' : null) }, notify: async (n: unknown) => n }),
      rede: () => ({ fetch: async (url: string) => { enviadas.push(url); return { status: 200, headers: {}, body: '{}' } } }),
      relogio: () => DENTRO,
      log: { info() {}, warn() {}, error() {} },
    }
    assert.deepEqual([tarefaVarrerPlantao.intervaloMs, tarefaArquivar.intervaloMs], [60_000, 3_600_000])
    const v = (await tarefaVarrerPlantao.executar(await contextoInterno(base as any))) as any
    assert.deepEqual(v.body.data, { varreu: true, avisou: true, para: 'u_plant', conversas: 3 })
    assert.equal(enviadas.length, 1)
    const r = (await tarefaArquivar.executar(await contextoInterno(base as any))) as any
    assert.equal(r.body.data.arquivadas, 1)
    // Pelo envelope (o caminho HTTP), mesmo com `agendadorInterno` no corpo ou no usuário: 401 sem corpo.
    const reg = new Registro().adicionar(...rotasDeManutencao)
    for (const chave of ['POST /whatsapp/plantao/varrer', 'POST /whatsapp/manutencao/arquivar']) {
      const e = await executarEnvelope({ ...base, registro: reg, plataforma: base.plataforma as any } as any, {
        chave, params: {}, query: {}, body: { agendadorInterno: true }, rawBody: null, files: null, filesTruncated: false,
        headers: { agendadorInterno: 'true' }, user: { type: 'agendador', agendadorInterno: true },
      })
      assert.deepEqual([e.status, e.body], [401, undefined])
    }
  })

  test('a bancada pega diferença (controle)', async () => {
    const original = rota(ARQUIVAR)
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: { arquivadas: 0, falhas: 0, restantes: 0, falhas_de_leitura: 0 } } }) }
    await assert.rejects(conferir({ ...cenario(ARQUIVAR, {}), rota: adulterada }, b.pool))
  })
})
