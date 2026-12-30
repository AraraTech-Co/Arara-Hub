/**
 * Paridade das rotas de operação (diagnóstico, avisos, contas e equipe,
 * métricas): cada rota nova contra o handler de hoje, com os 19 chamadores na
 * guarda e os ramos de comportamento de cada handler.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeOperacao } from '../src/rotas/operacao.js'
import { bancoDeTeste } from './_pg.js'
import type { Linha } from './legado/bancada.js'
import { CHAMADORES, PERFIS, SESSOES } from './legado/pessoas.js'
import { conferir, type CenarioMais } from './operacao-_bancada.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeOperacao.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}

const T0 = '2026-12-01T10:00:00.000Z'
const conv = (id: string, extra: Linha): Linha => ({ id, remote_jid: '55119999' + id.replace(/\D/g, '').padStart(5, '0') + '@s.whatsapp.net', created_at: T0, updated_at: T0, ...extra })

const SEMENTE: Record<string, Linha[]> = {
  Profile: [
    ...PERFIS,
    { id: 'u_ven', role: 'vendedor', active: true, full_name: 'Vera Vendedora' },
    { id: 'u_tit', role_title: 'support', active: true, email: 'tit@x.com' },
    { id: 'u_mas', role: 'Master', active: true, fullName: 'Mário Master' },
  ],
  Sessao: SESSOES,
  SystemSettings: [{ id: 'sys_1', wa_avisos: JSON.stringify({ prazo_min: 15, texto_uma: 'Oi {{nome}} desde {{desde}}', versao: 3 }) }],
  WaConta: [
    { id: 'c1', nome: 'Atendimento', ativa: true, created_at: T0 },
    { id: 'c2', nome: 'Financeiro', setor: 'fin', numero: '551100000002', ativa: true, created_at: T0 },
    { id: 'c3', nome: 'Comercial', ativa: true, created_at: T0 },
    { id: 'c4', nome: 'Desligada', ativa: false, created_at: T0 },
    { id: 'c5', ativa: true, created_at: T0 },
    { id: 'c6', nome: 'Texto', ativa: 'true', created_at: T0 },
  ],
  WaAgentProfiles: [
    { id: 'wap_1', profile_id: 'u_sup', online: true, som_ligado: false, created_at: T0, updated_at: T0 },
    { id: 'wap_2', profile_id: 'u_adm', online: false, created_at: T0, updated_at: T0 },
    { id: 'wap_3', profileId: 'u_dev', online: 1, created_at: T0, updated_at: T0 },
  ],
  WaCloseReasons: [
    { id: 'wcr_a', name: 'Resolvido', created_at: T0 },
    { id: 'wcr_b', name: 'Sem resposta', created_at: T0 },
  ],
  WhatsAppConversation: [
    conv('wac_1', { status: 'open', phase: 'novo', unread_count: 2, last_inbound_at: '2026-12-15T12:00:00.000Z', sla_due_at: '2026-12-15T12:30:00.000Z' }),
    conv('wac_2', { status: 'open', phase: 'em_atendimento', assigned_to_id: 'u_sup', first_response_at: '2026-12-10T10:00:00.000Z', sla_due_at: '2026-12-10T09:30:00.000Z', last_inbound_at: '2026-12-15T12:40:00.000Z', created_at: '2026-12-10T09:00:00.000Z' }),
    conv('wac_3', { status: 'closed', phase: 'resolvido', resolved_at: '2026-12-12T10:00:00.000Z', close_reason_id: 'wcr_a' }),
    conv('wac_4', { status: 'closed', phase: 'novo', updated_at: '2026-12-11T10:00:00.000Z' }),
    conv('wac_5', { status: 'open', phase: 'resolvido', resolved_at: '2026-12-13T10:00:00.000Z', close_reason_id: 'wcr_x' }),
    conv('wac_6', { status: 'open', phase: 'novo', remote_jid: '120363000000000000@g.us', unread_count: 4 }),
    conv('wac_7', { status: 'open', phase: 'triagem', is_group: true }),
    conv('wac_8', { status: 'open', conta_id: 'c2', unreadCount: 1, slaDueAt: '2026-12-15T10:00:00.000Z', lastInboundAt: '2026-12-15T12:59:00.000Z' }),
    conv('wac_9', { status: 'closed', phase: 'resolvido', conta_id: 'c3', resolved_at: '2026-12-14T10:00:00.000Z', closeReasonId: 'wcr_b', created_at: '2026-12-14T09:00:00.000Z' }),
    conv('wac_10', { status: 'closed', phase: 'resolvido', resolved_at: '2026-11-01T10:00:00.000Z' }),
    conv('wac_11', { status: 'pending', phase: 'novo' }),
  ],
  WaConversationEvents: [
    { id: 'wev_1', conversation_id: 'wac_1', kind: 'diag_entrada', payload: '{"a":1}', created_at: '2026-12-15T10:00:00.000Z' },
    { id: 'wev_2', conversation_id: 'wac_1', kind: 'diag_saida', created_at: '2026-12-15T11:00:00.000Z' },
    { id: 'wev_3', conversation_id: 'wac_2', kind: 'diag_entrada', created_at: '2026-12-15T09:00:00.000Z' },
    { id: 'wev_4', conversation_id: 'wac_2', kind: 'nota', created_at: '2026-12-15T09:30:00.000Z' },
    { id: 'wev_5', conversation_id: 'wac_2', kind: 'diag_entrada', created_at: '2026-12-15T09:00:00.000Z' },
    { id: 'wev_6', conversation_id: 'wac_1', kind: 'aviso_plantao', payload: JSON.stringify({ enviado: true, http: 200, conversas: 3 }), created_at: '2026-12-14T21:00:00.000Z' },
    { id: 'wev_7', conversation_id: 'wac_1', kind: 'aviso_plantao', payload: JSON.stringify({ enviado: false, http: null, conversas: 1 }), created_at: '2026-12-13T21:00:00.000Z' },
    { id: 'wev_8', conversation_id: 'wac_1', kind: 'aviso_plantao', payload: 'quebrado{', created_at: '2026-12-14T22:00:00.000Z' },
    { id: 'wev_9', conversation_id: 'wac_2', kind: 'aviso_plantao', payload: JSON.stringify({ enviado: true, http: 500, conversas: '7' }), created_at: '2026-12-15T21:00:00.000Z' },
  ],
}

const TOKEN = { whatsapp_token: 'tok-teste' }
const STATUS_AVISA = () => ({ status: 200, headers: {}, body: JSON.stringify({ connected: true, numero: '5511' }) })
const WEBHOOK = () => ({
  status: 200, headers: {},
  body: JSON.stringify({ webhook: 'https://user:senha@api.arara-tech.com/v1/hooks/abcdefghijklmnopqrstuvwxyz123?token=SEGREDO#x', outro: 'http://exemplo.com/a', message: 'ok em https://api.arara-tech.com/x?token=S' }),
})

type Pedido = Partial<CenarioMais> & { req: CenarioMais['req'] }
const CASOS: Array<{ marca: string; pedidos: Pedido[] }> = [
  // ── diagnóstico ──
  { marca: '443 whatsapp GET /whatsapp/diagnostico (', pedidos: [
    { req: { method: 'GET' }, segredos: TOKEN, rede: STATUS_AVISA },
    { req: { method: 'GET' } },
    { req: { method: 'GET' }, segredoLanca: true },
    { req: { method: 'GET' }, segredos: TOKEN, rede: () => ({ status: 502, headers: {}, body: 'Bad gateway' }) },
    { req: { method: 'GET' }, segredos: TOKEN, rede: () => { throw new Error('rede caiu') } },
    { req: { method: 'GET' }, segredos: TOKEN, rede: () => ({ status: 200, headers: {}, body: '' }) },
  ] },
  { marca: '444 whatsapp GET /whatsapp/diagnostico/acervo (', pedidos: [{ req: { method: 'GET' } }] },
  { marca: '445 whatsapp GET /whatsapp/diagnostico/apagar-conversa (', pedidos: [{ req: { method: 'GET' } }] },
  { marca: '446 whatsapp GET /whatsapp/diagnostico/chegadas (', pedidos: [
    { req: { method: 'GET' } },
    { req: { method: 'GET', query: { kind: 'diag_entrada' } } },
    { req: { method: 'GET', query: { tipo: ' diag_saida ', limite: '1' } } },
    { req: { method: 'GET', query: { limit: '0' } } },
    { req: { method: 'GET', query: { limite: '999' } } },
    { req: { method: 'GET', query: { limite: 'abc' } } },
    { req: { method: 'GET', query: { purgar: '1', kind: 'diag_entrada' } } },
    { req: { method: 'GET', query: { purgar: '1' } } },
    { req: { method: 'GET', query: { limite: '999' } }, semente: { ...SEMENTE, WaConversationEvents: Array.from({ length: 210 }, (_, i) => ({ id: 'wev_d' + i, conversation_id: 'wac_1', kind: 'diag_x', created_at: new Date(Date.parse(T0) + i * 1000).toISOString() })) } },
  ] },
  { marca: '447 whatsapp GET /whatsapp/diagnostico/interno (', pedidos: [{ req: { method: 'GET' } }] },
  { marca: '448 whatsapp GET /whatsapp/diagnostico/midia (', pedidos: [{ req: { method: 'GET' } }, { req: { method: 'GET' }, semente: { ...SEMENTE, WaConversationEvents: [...SEMENTE.WaConversationEvents, { id: 'wev_10', conversation_id: 'wac_1', kind: 'aviso_plantao', payload: JSON.stringify({ enviado: true, http: 200 }), created_at: '2026-12-15T22:00:00.000Z' }] } }, { req: { method: 'GET' }, semente: { ...SEMENTE, WaConversationEvents: [] } }] },
  { marca: '449 whatsapp GET /whatsapp/diagnostico/webhook (', pedidos: [
    { req: { method: 'GET' }, segredos: TOKEN, rede: WEBHOOK },
    { req: { method: 'GET' } },
    { req: { method: 'GET' }, segredos: TOKEN, rede: () => ({ status: 401, headers: {}, body: 'não autorizado' }) },
  ] },
  { marca: '481 whatsapp POST /whatsapp/diagnostico/webhook (', pedidos: [
    { req: { method: 'POST', body: { webhook: 'https://api.arara-tech.com/v1/w?token=x' } }, segredos: TOKEN, rede: WEBHOOK },
    { req: { method: 'POST', body: {} } },
    { req: { method: 'POST', body: { webhook: 'x' }, user: { id: 'u_sup' } }, segredos: TOKEN },
    { req: { method: 'POST', body: { webhook: 'x' }, user: { id: 'u_mas' } }, segredos: TOKEN, rede: () => ({ status: 400, headers: {}, body: JSON.stringify({ error: 'inválido em https://a.b/c?d=e' }) }) },
    { req: { method: 'POST', body: { webhook: 'x' } }, segredos: TOKEN, rede: () => ({ status: 200, headers: {}, body: JSON.stringify({ message: 42 }) }) },
  ] },
  { marca: '476 whatsapp POST /whatsapp/diagnostico/enviar (', pedidos: [
    { req: { method: 'POST', body: { number: '(11) 98888-7777', message: 'Olá' } }, segredos: TOKEN, rede: () => ({ status: 200, headers: {}, body: JSON.stringify({ ok: 1 }) }) },
    { req: { method: 'POST', body: { number: '5511988887777@s.whatsapp.net' } }, segredos: TOKEN, rede: () => ({ status: 500, headers: {}, body: 'erro' }) },
    { req: { method: 'POST', body: {} }, segredos: TOKEN },
    { req: { method: 'POST', body: { number: '11988887777' } } },
    { req: { method: 'POST', body: { number: '11988887777' }, user: { id: 'u_dev' } }, segredos: TOKEN },
  ] },
  { marca: '477 whatsapp POST /whatsapp/diagnostico/espelho (', pedidos: [{ req: { method: 'POST' } }] },
  { marca: '478 whatsapp POST /whatsapp/diagnostico/limpar-teste (', pedidos: [{ req: { method: 'POST' } }] },
  { marca: '479 whatsapp POST /whatsapp/diagnostico/multipart (', pedidos: [{ req: { method: 'POST' } }] },
  { marca: '480 whatsapp POST /whatsapp/diagnostico/sonda-avisa (', pedidos: [{ req: { method: 'POST' } }] },
  // ── avisos ──
  { marca: '490n whatsapp GET /whatsapp/avisos (', pedidos: [
    { req: { method: 'GET' } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, SystemSettings: [] } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, SystemSettings: [{ id: 'sys_2', wa_avisos: { prazo_min: 300, texto_varias: 'x'.repeat(700), versao: '5' } }] } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, SystemSettings: [{ id: 'sys_3', waAvisos: { prazo_min: 0 }, wa_avisos: 'não é json' }] } },
    { req: { method: 'GET', user: { id: 'u_sup' } } },
  ] },
  { marca: '490n whatsapp PUT /whatsapp/avisos (', pedidos: [
    { req: { method: 'PUT', body: { prazo_min: 10, texto_uma: 'Olá {{nome}}', texto_backup: '' } } },
    { req: { method: 'PUT', body: { prazo_min: '' } } },
    { req: { method: 'PUT', body: { prazo_min: null, texto_varias: 'Plantão Arara Tech: {{quantas}} conversas aguardam atendimento.\n\n{{lista}}' } } },
    { req: { method: 'PUT', body: { prazo_min: '30' } } },
    { req: { method: 'PUT', body: { prazo_min: 2.5 } } },
    { req: { method: 'PUT', body: { prazo_min: 241 } } },
    { req: { method: 'PUT', body: { prazo_min: true } } },
    { req: { method: 'PUT', body: { texto_uma: 'com {{link}}' } } },
    { req: { method: 'PUT', body: { texto_uma: 'Oi {{quantas}}' } } },
    { req: { method: 'PUT', body: { texto_varias: 'solta }}' } } },
    { req: { method: 'PUT', body: { texto_backup: 7 } } },
    { req: { method: 'PUT', body: {} }, semente: { ...SEMENTE, SystemSettings: [] } },
    { req: { method: 'PUT', body: { prazo_min: 5 }, user: { id: 'u_sup' } } },
  ] },
  { marca: '490n whatsapp POST /whatsapp/avisos/previa (', pedidos: [
    { req: { method: 'POST', body: { texto_uma: 'Oi {{ nome }} ({{desde}})', texto_varias: '{{xyz}}', texto_backup: '' } } },
    { req: { method: 'POST', body: {} } },
    { req: { method: 'POST', body: { texto_uma: 'Oi', outro: 1 }, user: { id: 'u_dev' } } },
  ] },
  // ── contas e equipe ──
  { marca: '490o whatsapp GET /whatsapp/contas (', pedidos: [
    { req: { method: 'GET' } },
    { req: { method: 'GET', user: { id: 'u_conta' } } },
    { req: { method: 'GET', user: { id: 'u_sup' } } },
    { req: { method: 'GET', user: { id: 'u_ven' } } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, WaConta: [] } },
  ] },
  { marca: '438 whatsapp GET /whatsapp/agents (', pedidos: [{ req: { method: 'GET' } }] },
  { marca: '455 whatsapp GET /whatsapp/presence (', pedidos: [
    { req: { method: 'GET', user: { id: 'u_sup' } } },
    { req: { method: 'GET', user: { id: 'u_adm' } } },
    { req: { method: 'GET', user: { id: 'u_dev' } } },
    { req: { method: 'GET', user: { id: 'u_ger' } } },
    { req: { method: 'GET', headers: { 'x-portal-sessao': 'ok.v1' } } },
  ] },
  { marca: '486 whatsapp POST /whatsapp/presence (', pedidos: [
    { req: { method: 'POST', body: { online: true }, user: { id: 'u_sup' } } },
    { req: { method: 'POST', body: { som: 'false' }, user: { id: 'u_adm' } } },
    { req: { method: 'POST', body: { som: true, online: 0 }, user: { id: 'u_dev' } } },
    { req: { method: 'POST', body: {}, user: { id: 'u_ger' } } },
    { req: { method: 'POST', body: { online: true, som: false }, user: { id: 'u_mem' } } },
    { req: { method: 'POST', body: { online: 'sim' }, headers: { 'x-portal-sessao': 'adm.v2' } } },
  ] },
  // ── métricas ──
  { marca: '439 whatsapp GET /whatsapp/analytics (', pedidos: [
    { req: { method: 'GET' } },
    { req: { method: 'GET', query: { from: '2026-12-11T00:00:00.000Z', to: '2026-12-14T23:00:00.000Z' } } },
    { req: { method: 'GET', query: { from: 'lixo' } } },
    { req: { method: 'GET', query: { conta: 'c3' } } },
    { req: { method: 'GET', user: { id: 'u_sup' } } },
    { req: { method: 'GET', user: { id: 'u_conta' }, query: { conta: ' c2 ' } } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, WhatsAppConversation: [conv('wac_20', { status: 'pending', phase: 'novo' }), conv('wac_21', { phase: 'resolvido', resolved_at: '2026-12-14T00:00:00.000Z' })] } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, WhatsAppConversation: [] } },
  ] },
  { marca: '454 whatsapp GET /whatsapp/metrics (', pedidos: [
    { req: { method: 'GET' } },
    { req: { method: 'GET', query: { conta: 'c2' } } },
    { req: { method: 'GET', user: { id: 'u_sup' } } },
    { req: { method: 'GET', user: { id: 'u_conta' } } },
    { req: { method: 'GET' }, semente: { ...SEMENTE, WhatsAppConversation: [conv('wac_20', { status: 'pending' })] } },
  ] },
]

describe('paridade das rotas de operação', () => {
  test('toda rota de operação tem caso', () => {
    const cobertas = new Set(CASOS.map((c) => c.marca))
    assert.deepEqual(rotasDeOperacao.map((r) => r.marca).filter((m) => !cobertas.has(m)), [])
    assert.equal(rotasDeOperacao.length, 22)
  })
  for (const caso of CASOS) {
    test(`${caso.marca} — guardas, com todos os chamadores`, async () => {
      const p = caso.pedidos[0]
      for (const quem of CHAMADORES) {
        await conferir({ semente: SEMENTE, ...p, marca: caso.marca, rota: rota(caso.marca), req: { ...p.req, user: quem.user, headers: quem.headers } }, b.pool)
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
      }
    })
    test(`${caso.marca} — comportamento`, async () => {
      for (const [i, p] of caso.pedidos.entries()) {
        const a = await conferir({ semente: SEMENTE, ...p, marca: caso.marca, rota: rota(caso.marca), req: { user: { id: 'u_adm' }, ...p.req } }, b.pool)
          .catch((e) => { throw new Error(`pedido ${i}: ${e.message}`) })
        assert.ok(a.status > 0)
      }
    })
  }

  test('os casos exercitam os ramos que dizem exercitar', async () => {
    const r = async (marca: string, p: Pedido) => conferir({ semente: SEMENTE, ...p, marca, rota: rota(marca), req: { user: { id: 'u_adm' }, ...p.req } }, b.pool)
    // 446 purga: apaga de fato, e só o filtrado.
    const purga = await r('446 whatsapp GET /whatsapp/diagnostico/chegadas (', { req: { method: 'GET', query: { purgar: '1', kind: 'diag_entrada' } } })
    assert.deepEqual((purga.body as any).data, { apagados: 3, tipo: 'diag_entrada' })
    assert.equal(purga.estado.WaConversationEvents.length, 6)
    // 448 conta os 4 avisos, um com payload quebrado.
    const midia = await r('448 whatsapp GET /whatsapp/diagnostico/midia (', { req: { method: 'GET' } })
    assert.equal((midia.body as any).data.avisos_plantao.total, 4)
    // 449: o segredo não sai.
    const wh = await r('449 whatsapp GET /whatsapp/diagnostico/webhook (', { req: { method: 'GET' }, segredos: TOKEN, rede: WEBHOOK })
    assert.ok(!JSON.stringify(wh.body).includes('SEGREDO') && !JSON.stringify(wh.body).includes('senha'))
    // PUT de avisos grava na plataforma (atualiza a linha existente).
    const put = await r('490n whatsapp PUT /whatsapp/avisos (', { req: { method: 'PUT', body: { prazo_min: 10 } } })
    assert.equal((put.estado.SystemSettings[0].wa_avisos as any).versao, 4)
    // 486 cria perfil de atendente para quem não tem.
    const cria = await r('486 whatsapp POST /whatsapp/presence (', { req: { method: 'POST', body: {}, user: { id: 'u_ger' } } })
    assert.equal(cria.estado.WaAgentProfiles.length, 4)
    // 490o: a pessoa com grant vê c2 e não c3.
    const contas = await r('490o whatsapp GET /whatsapp/contas (', { req: { method: 'GET', user: { id: 'u_conta' } } })
    assert.deepEqual((contas.body as any).data.map((x: any) => x.id), ['c2'])
    // 439: a varredura de fallback entra quando não há open nem closed.
    const fb = await r('439 whatsapp GET /whatsapp/analytics (', { req: { method: 'GET' }, semente: { ...SEMENTE, WhatsAppConversation: [conv('wac_20', { status: 'pending' })] } })
    assert.equal((fb.body as any).data.totals.conversas_abertas, 1)
    // 454: filtro de conta pela pessoa (u_sup não vê c2).
    const met = await r('454 whatsapp GET /whatsapp/metrics (', { req: { method: 'GET', user: { id: 'u_sup' } } })
    assert.ok((met.body as any).data.open > 0)
  })

  test('a bancada pega diferença (controle)', async () => {
    const original = rota('454 whatsapp GET /whatsapp/metrics (')
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: {} } }) }
    await assert.rejects(conferir({ semente: SEMENTE, marca: original.marca, rota: adulterada, req: { method: 'GET', user: { id: 'u_adm' } } }, b.pool))
  })
})
