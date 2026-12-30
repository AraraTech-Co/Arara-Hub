/**
 * Apoio dos testes de paridade das AÇÕES (test/acoes-*.test.ts): semente,
 * Avisa falsa por URL e a comparação dos dois lados.
 *
 * Além do `normalizar` da bancada, troca as chaves de registro `pk_<n>` (as
 * linhas da plataforma criadas sem id: OwnerHistory, ActivityLog, Attachment,
 * CompanyContact) por `pk_#<ordem>`: a camada numera as chaves pela ordem de
 * semeadura, e o lado antigo semeia também as tabelas do WhatsApp, então o
 * número cru difere entre os lados sem que o dado difira.
 *
 * Não é arquivo de teste (não casa `*.test.ts`).
 */
import assert from 'node:assert/strict'
import type { Pool } from 'pg'
import type { FetchInit, FetchResposta } from '../src/nucleo/contexto.js'
import type { Rota } from '../src/nucleo/rota.js'
import { idsDe, normalizar, rodarOsDois, type Cenario, type Lado, type Linha } from './legado/bancada.js'
import { CHAMADORES, SEMENTE_PESSOAS } from './legado/pessoas.js'

export const AGORA = Date.parse('2026-12-15T13:00:00.000Z')
const iso = (msAntes: number) => new Date(AGORA - msAntes).toISOString()
const MIN = 60 * 1000

function semPk(l: Lado): Lado {
  const mapa = new Map<string, string>()
  const trocar = (v: unknown): unknown => {
    if (typeof v === 'string' && /^pk_\d+$/.test(v)) {
      if (!mapa.has(v)) mapa.set(v, 'pk_#' + (mapa.size + 1))
      return mapa.get(v)
    }
    if (Array.isArray(v)) return v.map(trocar)
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) o[k] = trocar(x)
      return o
    }
    return v
  }
  return trocar(l) as Lado
}

/** Roda os dois lados e exige o mesmo resultado; devolve o lado antigo (normalizado). */
export async function conferir(pool: Pool, c: Cenario): Promise<Lado> {
  const { antigo, novo } = await rodarOsDois(c, pool)
  const ids = idsDe(c.semente)
  const a = semPk(normalizar(antigo, ids))
  const n = semPk(normalizar(novo, ids))
  assert.deepEqual(n, a)
  return a
}

/** Avisa falsa: status por trecho de URL (o primeiro que casa) ou por número de destino. */
export type Regra = { url?: string; numero?: string; status?: number; body?: string; lanca?: string }
export function avisa(regras: Regra[] = []): (url: string, init: FetchInit) => FetchResposta {
  return (url, init) => {
    let numero = ''
    try { numero = String((JSON.parse(String(init.body || '{}')) as { number?: unknown }).number || '') } catch { /* sem corpo */ }
    for (const r of regras) {
      if (r.url && url.indexOf(r.url) < 0) continue
      if (r.numero && r.numero !== numero) continue
      if (r.lanca) throw new Error(r.lanca)
      return { status: r.status ?? 200, headers: {}, body: r.body ?? '{}' }
    }
    return { status: 200, headers: {}, body: '{}' }
  }
}

export const SEGREDOS = { whatsapp_token: 'tok-default', whatsapp_token_c2: 'tok-c2' }

export const SEMENTE: Record<string, Linha[]> = {
  ...SEMENTE_PESSOAS,
  Profile: [
    ...SEMENTE_PESSOAS.Profile,
    { id: 'u_fn', role: 'support', active: true, full_name: 'Fulano *Completo', email: 'f@x' },
    { id: 'u_mail', role: 'support', active: true, email: 'so@email' },
    { id: 'u_bk1', role: 'developer', active: true, full_name: 'Bia Backup', phone: '(11) 99999-8888' },
    { id: 'u_bk2', role: 'developer', active: true, name: 'Sem Fone' },
    { id: 'u_bk3', role: 'developer', active: true, name: 'Doze', telefone: '1188887777' },
  ],
  SystemSettings: [{ id: 'ss_1', waRoboPausaMin: 30, waNomeDaConta: 'Arara' }],
  Company: [{ id: 'co_1', name: 'Mercado Central' }],
  Unit: [{ id: 'un_1', name: 'Loja 1', company_id: 'co_1', whatsapp: '5511933332222' }],
  ClientUser: [
    { id: 'cu_1', whatsapp: '5511955554444', unit_id: 'un_1', name: 'Cliente Um', email: 'c@x' },
    { id: 'cu_sem', name: 'Sem Fone' },
  ],
  CompanyContact: [
    { id: 'cc_1', name: 'Maria', whatsapp: '5511999990001', company_id: 'co_1', active: true },
    { id: 'cc_lid', name: 'Pessoa LID', lid: '123456789012345', company_id: 'co_1' },
    { id: 'cc_off', name: 'Inativo', whatsapp: '5511977776666', active: false },
  ],
  Ticket: [
    { id: 'tk_1', title: 'Antigo', ticket_number: 'TCK000041' },
    { id: 'tk_2', title: 'Sem número' },
  ],
  TicketSequence: [{ id: 'tnclaim_TCK000042', key: 'claim:TCK000042', next: 43 }],
  PushInscricao: [{ id: 'pi_1', user_id: 'u_dev', endpoint: 'x' }, { id: 'pi_2', user_id: 'u_adm', endpoint: 'y' }],
  PushPreferencia: [{ id: 'pp_1', user_id: 'u_adm', minha_conversa: false }],
  SupportSchedule: [
    { id: 'ss_ontem', kind: 'plantao', date: '2026-12-14', backup_ids: ['u_bk1'] },
    { id: 'ss_hoje', kind: 'plantao', date: '2026-12-15T00:00:00.000Z', backup_ids: '["u_bk2","u_bk1","u_bk3"]' },
  ],
  WaConta: [{ id: 'c2', nome: 'Vendas', numero: '11912341234', ativa: true }, { id: 'c3', nome: 'Velha', ativa: false }],
  WaCloseReasons: [{ id: 'wcr_1', name: 'Resolvido', created_at: iso(1e9) }],
  WaDepartments: [{ id: 'wad_1', name: 'Financeiro', color: '#00f', created_at: iso(1e9) }],
  WaTags: [{ id: 'wat_1', name: 'VIP', color: '#f00', created_at: iso(1e9) }, { id: 'wat_2', name: 'Outra', created_at: iso(1e9) }],
  WhatsAppConversation: [
    { id: 'wac_1', remote_jid: '5511999990001@s.whatsapp.net', contact_name: 'Maria', status: 'open', phase: 'novo', priority: 'high', unread_count: 2, department_id: 'wad_1', company_id: 'co_1', created_at: iso(5e6), updated_at: iso(3e6) },
    { id: 'wac_2', conta_id: 'c2', remote_jid: '5511988887777@s.whatsapp.net', contact_name: 'Outra Conta', phase: 'em_atendimento', assigned_to_id: 'u_sup', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_grp', remote_jid: '120363000000000001@g.us', is_group: true, contact_name: 'Grupo Loja', phase: 'novo', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_lid', remote_jid: '123456789012345@lid', client_user_id: 'cu_1', phase: 'triagem', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_lid2', remote_jid: '987654321098765@lid', phase: 'novo', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_dono', remote_jid: '551188887777@s.whatsapp.net', phase: 'em_atendimento', assigned_to_id: 'u_adm', assigned_at: iso(4e6), first_response_at: iso(4e6), aguardando_desde: iso(2e6), unread_count: 0, company_name: 'Padaria', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_tk', remote_jid: '5511911112222@s.whatsapp.net', ticket_id: 'tk_1', close_reason_id: 'wcr_1', created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_bkp', remote_jid: '5511922223333@s.whatsapp.net', assigned_to_id: 'u_sup', aviso_backup_em: iso(5 * MIN), created_at: iso(5e6), updated_at: iso(4e6) },
    { id: 'wac_vazia', remote_jid: '', created_at: iso(5e6), updated_at: iso(4e6) },
  ],
  WhatsAppMessage: [
    { id: 'wam_1', conversation_id: 'wac_1', message_id: 'WA1', from_me: false, sender_name: 'Maria', sender_jid: '5511999990001@s.whatsapp.net', body: 'Oi', timestamp: iso(4e6), created_at: iso(4e6) },
    { id: 'wam_2', conversation_id: 'wac_1', message_id: 'WA2', from_me: true, sender_name: 'Ana', body: '*Ana — Suporte Arara*\nOlá', timestamp: iso(5 * MIN), created_at: iso(5 * MIN) },
    { id: 'wam_eco', conversation_id: 'wac_1', message_id: 'WA3', from_me: true, sender_jid: '5511900001111:12@s.whatsapp.net', body: 'eco', timestamp: iso(30 * MIN), created_at: iso(30 * MIN) },
    { id: 'wam_velha', conversation_id: 'wac_1', message_id: 'WA4', from_me: true, body: 'velha', timestamp: iso(60 * MIN), created_at: iso(60 * MIN), reacoes: [{ emoji: '👍', por: 'u_adm' }, { emoji: '❤️', por: 'u_sup' }] },
    { id: 'wam_midia', conversation_id: 'wac_1', message_id: 'WA5', from_me: true, body: '[imagem enviada]', media_type: 'image', media_data: 'data:image/png;base64,AAAA', media_url: 'data:image/png;base64,AAAABBBB', timestamp: iso(2 * MIN), created_at: iso(2 * MIN) },
    { id: 'wam_http', conversation_id: 'wac_1', message_id: 'WA6', from_me: false, body: 'pdf', media_type: 'document', media_url: 'https://cdn.x/arquivo.pdf', timestamp: iso(3e6), created_at: iso(3e6) },
    { id: 'wam_local', conversation_id: 'wac_1', message_id: 'local_1765803000000', from_me: true, body: 'recém', timestamp: iso(20 * 1000), created_at: iso(20 * 1000) },
    { id: 'wam_local2', conversation_id: 'wac_1', message_id: 'local_1765800000000', from_me: true, body: 'sem eco', timestamp: iso(50 * MIN), created_at: iso(50 * MIN) },
    { id: 'wam_in', conversation_id: 'wac_1', message_id: 'in_1', from_me: false, body: 'entrada', timestamp: iso(MIN), created_at: iso(MIN) },
    { id: 'wam_camel', conversation_id: '', conversationId: 'wac_1', messageId: 'WACAMEL', fromMe: false, body: 'camel', created_at: iso(4.5e6) },
    { id: 'wam_num', conversation_id: 'wac_1', message_id: 777, from_me: false, body: 'numérico', sender_jid: '5511999990001@s.whatsapp.net', created_at: iso(4.6e6) },
    { id: 'wam_out', conversation_id: 'wac_1', message_id: 'WAOUT', direction: 'outbound', from_me: false, body: 'saida', created_at: iso(4.9e6) },
    { id: 'wam_c2', conversation_id: 'wac_2', message_id: 'WAC2', from_me: false, body: 'c2', sender_jid: '5511988887777@s.whatsapp.net', timestamp: iso(MIN), created_at: iso(MIN) },
    { id: 'wam_grp', conversation_id: 'wac_grp', message_id: 'WAG', from_me: false, sender_name: 'Zé', sender_jid: '5511977771111@s.whatsapp.net', body: 'no grupo', timestamp: iso(4e6), created_at: iso(4e6) },
    { id: 'wam_grp_lid', conversation_id: 'wac_grp', message_id: 'WAGL', from_me: false, sender_jid: '99999999999999@lid', body: 'lid', created_at: iso(3e6) },
    { id: 'wam_lid', conversation_id: 'wac_lid', message_id: 'WAL', from_me: false, body: 'do lid', created_at: iso(3e6) },
    { id: 'wam_lid2', conversation_id: 'wac_lid2', message_id: 'WAL2', from_me: true, body: 'nosso sem jid', created_at: iso(3e6) },
    { id: 'wam_dono', conversation_id: 'wac_dono', message_id: 'WAD', from_me: false, sender_name: 'Cliente', body: 'oi', created_at: iso(4e6), timestamp: iso(4e6) },
    { id: 'wam_localarq', conversation_id: 'wac_1', message_id: '', from_me: true, media_type: 'image', body: '[imagem enviada]', created_at: iso(10 * MIN) },
    { id: 'wam_vazia', conversation_id: 'wac_vazia', message_id: 'WAV', from_me: true, body: 'x', created_at: iso(10 * MIN) },
    { id: 'wam_semconv', conversation_id: '', message_id: 'WAX', body: 'órfã', created_at: iso(MIN) },
  ],
  WaConversationEvents: [
    { id: 'wae_reab', conversation_id: 'wac_1', type: 'reopened', created_at: iso(4.2e6) },
    { id: 'wae_outra', conversation_id: 'wac_2', type: 'reopened', created_at: iso(MIN) },
  ],
  WaConversationTags: [
    { id: 'wct_1', conversation_id: 'wac_1', tag_id: 'wat_1', created_at: iso(1e6) },
    { id: 'wct_camel', conversationId: 'wac_grp', tagId: 'wat_2', created_at: iso(1e6) },
    { id: 'wct_2', conversation_id: 'wac_2', tag_id: 'wat_1', created_at: iso(1e6) },
  ],
}

/** A semente com linhas trocadas ou acrescentadas num model. */
export function com(extra: Record<string, Linha[]>): Record<string, Linha[]> {
  return { ...SEMENTE, ...extra }
}

export type Pedido = Cenario['req'] & { rede?: Cenario['rede']; segredos?: Record<string, string>; semente?: Record<string, Linha[]>; agora?: number; status: number; nome?: string }

export type Caso = { rota: Rota; pedidos: Pedido[]; conta?: Pedido }

/** Os 19 chamadores com o primeiro pedido, e os pedidos de comportamento com status esperado. */
export function guardasEComportamento(test: (n: string, f: () => Promise<void>) => unknown, pool: () => Pool, caso: Caso): void {
  const { rota } = caso
  const cen = (p: Pedido, user: unknown, headers?: Record<string, string>): Cenario => ({
    marca: rota.marca, rota, semente: p.semente ?? SEMENTE, agora: p.agora,
    req: { method: rota.metodo, params: p.params, query: p.query, body: p.body, user, headers },
    rede: p.rede ?? avisa(), segredos: p.segredos ?? SEGREDOS,
  })
  test(`${rota.marca} — guardas, com todos os chamadores`, async () => {
    const vistos = new Set<number>()
    for (const quem of CHAMADORES) {
      const a = await conferir(pool(), cen(caso.pedidos[0], quem.user, quem.headers)).catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
      vistos.add(a.status)
    }
    // A guarda tem de ter barrado alguém E deixado alguém passar.
    assert.ok([...vistos].some((s) => s === 401 || s === 403), 'nenhum chamador barrado: ' + [...vistos])
    assert.ok(vistos.has(caso.pedidos[0].status), 'ninguém chegou ao status esperado: ' + [...vistos])
  })
  if (caso.conta) {
    const p = caso.conta
    test(`${rota.marca} — conversa de outra conta`, async () => {
      for (const [user, esperado] of [[{ id: 'u_sup' }, 403], [{ id: 'u_conta' }, p.status], [{ id: 'u_adm' }, p.status]] as const) {
        const a = await conferir(pool(), cen(p, user))
        assert.equal(a.status, esperado, `user ${user.id}`)
      }
    })
  }
  test(`${rota.marca} — comportamento`, async () => {
    for (const p of caso.pedidos) {
      const a = await conferir(pool(), cen(p, 'user' in p ? p.user : { id: 'u_adm' }, p.headers)).catch((e) => { throw new Error(`pedido "${p.nome ?? JSON.stringify(p.body ?? p.params)}": ${e.message}`) })
      assert.equal(a.status, p.status, `pedido "${p.nome ?? JSON.stringify(p.body ?? p.params)}": ${JSON.stringify(a.body)}`)
    }
  })
}
