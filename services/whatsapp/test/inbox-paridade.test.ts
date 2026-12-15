/**
 * Paridade das rotas de leitura da caixa de entrada (432-437, 452, 457, 490d,
 * 490h): cada rota nova contra o handler de hoje, com os 19 chamadores na
 * guarda e os ramos de comportamento de cada handler.
 *
 * Os efeitos em segundo plano (nome do grupo em 432, lida na Avisa em 434)
 * são esperados antes de a bancada ler o estado: a rota de teste é embrulhada
 * para aguardar `SegundoPlano.esperar()`.
 *
 * Única diferença aceita aqui, e só onde está escrita: `previa_indisponivel`
 * da lista (mudança nº 3) — ver `ajustarPrevia`.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { SegundoPlano, criarRotasDaInbox } from '../src/rotas/inbox.js'
import type { Rota } from '../src/nucleo/rota.js'
import type { FetchInit, FetchResposta } from '../src/nucleo/contexto.js'
import { bancoDeTeste } from './_pg.js'
import { SEMENTE as SEMENTE_BASE } from './conversas-_semente.js'
import { idsDe, normalizar, rodarOsDois, type Cenario, type Lado, type Linha } from './legado/bancada.js'
import { CHAMADORES } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await sp.esperar(); await b.fechar() })

const sp = new SegundoPlano()
const ROTAS = criarRotasDaInbox({ segundoPlano: sp })

/** A rota nova, esperando o segundo plano antes de a bancada ler o estado. */
function rotaDaInbox(marca: string, rotas: Rota[] = ROTAS, espera: SegundoPlano = sp): Rota {
  const r = rotas.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return { ...r, async executar(ctx) { const x = await r.executar(ctx); await espera.esperar(); return x } }
}

// ── Semente ────────────────────────────────────────────────────────────────

const CONVERSAS_EXTRA: Linha[] = [
  // Grupos abertos sem nome (432 busca o nome em segundo plano, no máximo 3).
  { id: 'wac_g1', remote_jid: '120363000000000011@g.us', status: 'open', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T09:00:00.000Z' },
  { id: 'wac_g2', remote_jid: '120363000000000012@g.us', status: 'open', nome_tentado_em: '2026-12-15T12:50:00.000Z', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T08:00:00.000Z' },
  { id: 'wac_g3', remote_jid: '120363000000000013@g.us', status: 'open', nome_manual: true, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T07:00:00.000Z' },
  { id: 'wac_g4', remoteJid: '120363000000000014@g.us', status: 'open', nome_tentado_em: '2026-09-01T00:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T06:00:00.000Z' },
  { id: 'wac_g5', remote_jid: '120363000000000015@g.us', is_group: true, status: 'open', nome_tentado_em: '2026-12-15T10:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T05:00:00.000Z' },
  { id: 'wac_g6', remote_jid: '120363000000000016@g.us', status: 'open', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T03:00:00.000Z' },
  // Encerrada e arquivada: só aparece com `?arquivadas=1`.
  { id: 'wac_arq', remote_jid: '5511900001111@s.whatsapp.net', contact_name: 'Arquivada', status: 'closed', phase: 'arquivada', created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-02T00:00:00.000Z' },
  // Conversa de outra conta (c3), sem grant para ninguém além do admin.
  { id: 'wac_c3', remote_jid: '5511900002222@s.whatsapp.net', contact_name: 'Conta 3', status: 'open', conta_id: 'c3', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T04:00:00.000Z' },
  // Mensagens só com `conversationId` (434 cai na varredura).
  { id: 'wac_camel', remote_jid: '5511900003333', status: 'open', unread_count: 1, created_at: '2026-12-15T09:00:00.000Z', updated_at: '2026-12-15T09:30:00.000Z' },
  // Cliente gravado na conversa, telefone que não identifica (433).
  { id: 'wac_cli', remote_jid: '5511900004444@s.whatsapp.net', client_user_id: 'cu_2', unit_id: 'un_1', status: 'open', created_at: '2026-12-15T09:00:00.000Z', updated_at: '2026-12-15T09:10:00.000Z' },
  // Empresa gravada (co_2) diferente da que o telefone identifica (co_1): a gravada vence (433).
  { id: 'wac_emp', remote_jid: '5511999990001@s.whatsapp.net', company_id: 'co_2', status: 'open', created_at: '2026-12-15T08:00:00.000Z', updated_at: '2026-12-15T08:05:00.000Z' },
  // Primeira mensagem 2 h depois da conversa (lacuna) e 25 min depois (sem lacuna) — 434.
  { id: 'wac_lac', remote_jid: '5511900005555', status: 'open', created_at: '2026-12-15T05:00:00.000Z', updated_at: '2026-12-15T07:00:00.000Z' },
  { id: 'wac_lac2', remote_jid: '5511900006666', status: 'open', created_at: '2026-12-15T06:45:00.000Z', updated_at: '2026-12-15T07:10:00.000Z' },
]

const MENSAGENS_EXTRA: Linha[] = [
  { id: 'wam_c1', conversation_id: '', conversationId: 'wac_camel', body: 'só camel', from_me: false, message_id: 'CAM1', sender_jid: '5511900003333@s.whatsapp.net', timestamp: '2026-12-15T09:20:00.000Z' },
  { id: 'wam_c2', conversation_id: '', whatsapp_conversation_id: 'wac_camel', body: 'campo antigo', timestamp: '2026-12-15T09:21:00.000Z' },
  { id: 'wam_c3', conversation_id: '', conversationId: 'wac_camel', body: 'vazio + camel @5511999990001', message_id: 'in_x', timestamp: '2026-12-15T09:19:00.000Z' },
  { id: 'wam_lac', conversation_id: 'wac_lac', body: 'duas horas depois', timestamp: '2026-12-15T07:00:00.000Z' },
  { id: 'wam_lac2', conversation_id: 'wac_lac2', body: 'vinte e cinco minutos depois', timestamp: '2026-12-15T07:10:00.000Z' },
  // Dispositivos (490h).
  { id: 'wam_d1', conversation_id: 'wac_1', from_me: true, sender_device: '3', body: 'pelo web 3', timestamp: '2026-12-15T08:00:00.000Z' },
  { id: 'wam_d2', conversation_id: 'wac_1', fromMe: true, senderDevice: 0, body: 'pelo celular', timestamp: '2026-12-15T08:10:00.000Z' },
  { id: 'wam_d3', conversation_id: 'wac_1', from_me: true, sender_device: '3', body: 'de novo pelo 3, texto bem comprido para cortar em sessenta caracteres', timestamp: '2026-12-15T08:20:00.000Z' },
  { id: 'wam_d4', conversation_id: 'wac_1', from_me: false, sender_device: '9', body: 'deles', timestamp: '2026-12-15T08:30:00.000Z' },
  { id: 'wam_d5', conversation_id: 'wac_1', from_me: true, sender_device: '12', body: 'empate', timestamp: '2026-12-15T08:20:00.000Z' },
  { id: 'wam_d6', conversation_id: 'wac_1', from_me: true, sender_device: '12', body: 'empate 2', timestamp: '2026-12-15T08:20:00.000Z' },
  // Anexo numa conversa da conta c2 (490d).
  { id: 'wam_m2', conversation_id: 'wac_2', body: 'foto do grupo', media_data: 'data:image/jpeg;base64,ZZZZ', mediaType: 'image', timestamp: '2026-12-15T11:40:00.000Z' },
  { id: 'wam_m3', conversation_id: 'wac_1', body: 'só camel no anexo', mediaData: 'data:text/plain;base64,QQ==', timestamp: '2026-12-15T07:00:00.000Z' },
]

const SEMENTE: Record<string, Linha[]> = {
  ...SEMENTE_BASE,
  SystemSettings: [{ id: 'ss_1', waNomeDaConta: 'Arara Suporte', waDispositivos: { '3': 'u_sup', '7': 'u_adm' } }],
  WhatsAppConversation: [...SEMENTE_BASE.WhatsAppConversation, ...CONVERSAS_EXTRA],
  WhatsAppMessage: [...SEMENTE_BASE.WhatsAppMessage, ...MENSAGENS_EXTRA],
  WaConversationTags: [
    ...SEMENTE_BASE.WaConversationTags,
    { id: 'wct_9', conversationId: 'wac_camel', tagId: 'wat_1', created_at: '2026-12-05T00:00:00.000Z' },
  ],
  WaInternalNotes: [
    { id: 'wan_2', conversation_id: 'wac_1', author_id: 'u_fn', body: 'segunda', created_at: '2026-12-15T10:00:00.000Z' },
    { id: 'wan_1', conversation_id: 'wac_1', authorId: 'u_mail', body: 'primeira', created_at: '2026-12-15T09:00:00.000Z' },
    { id: 'wan_3', conversation_id: 'wac_1', author_id: 'u_sumiu', body: 'autor sem perfil', created_at: '2026-12-15T11:00:00.000Z' },
    { id: 'wan_4', conversationId: 'wac_camel', author_id: 'u_adm', body: 'só camel', created_at: '2026-12-15T09:00:00.000Z' },
    { id: 'wan_5', conversation_id: 'wac_2', author_id: 'u_adm', body: 'outra conta', created_at: '2026-12-15T09:00:00.000Z' },
  ],
  WhatsAppGroup: [
    { id: 'wag_1', jid: '120363000000000011@g.us', name: 'Grupo Um', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-02T00:00:00.000Z' },
    { id: 'wag_2', jid: '120363000000000012@g.us', participants: ['a', 'b'], created_at: '2026-12-03T00:00:00.000Z' },
  ],
}

const SEGREDOS = { whatsapp_token: 'tok-geral', whatsapp_token_c3: 'tok-c3' }

/** A Avisa falsa: `group/info` dá nome ao g1; `group/list` traz o g6; o resto é vazio. */
function avisa(url: string, init: FetchInit): FetchResposta {
  if (url.endsWith('/group/info')) {
    const corpo = JSON.parse(String(init.body || '{}'))
    // Grupo da conta c3: só o token DELA acha o nome (prova o token por conta).
    if (corpo.groupId === '120363000000000017@g.us') {
      const comToken = init.headers?.Authorization === 'Bearer tok-c3'
      return { status: 200, headers: {}, body: JSON.stringify(comToken ? { Name: 'Grupo da C3' } : {}) }
    }
    if (corpo.groupId === '120363000000000011@g.us') return { status: 200, headers: {}, body: JSON.stringify({ data: { Name: 'Grupo Achado' } }) }
    return { status: 200, headers: {}, body: '{}' }
  }
  if (url.endsWith('/group/list')) {
    return { status: 200, headers: {}, body: JSON.stringify([{ JID: '120363000000000016@g.us', Name: 'Da Lista' }]) }
  }
  return { status: 200, headers: {}, body: '{"ok":true}' }
}

// ── Comparação ─────────────────────────────────────────────────────────────

/**
 * Mudança nº 3 em 432: com a leitura inteira, `previa_indisponivel` é
 * `false`. O antigo dava `true` para conversa SEM mensagem nenhuma cujo
 * `updated_at` é anterior à mensagem mais antiga do banco (a heurística da
 * borda confundia "vazia" com "fora da janela"). O ajuste só vale para
 * conversa sem `last_message`; qualquer outra diferença reprova.
 */
function ajustarPrevia(lado: Lado): { lado: Lado; ajustadas: string[] } {
  const ajustadas: string[] = []
  const body = lado.body as { data?: unknown } | null
  if (body && Array.isArray(body.data)) {
    for (const c of body.data as Array<Record<string, unknown>>) {
      if (c && c.previa_indisponivel === true && c.last_message === null) {
        c.previa_indisponivel = false
        ajustadas.push(String(c.id))
      }
    }
  }
  return { lado, ajustadas }
}

type Opcoes = { previaAjustavel?: string[] }

async function conferir(c: Cenario, op: Opcoes = {}): Promise<Lado> {
  const { antigo, novo } = await rodarOsDois(c, b.pool)
  const ids = idsDe(c.semente)
  const a = normalizar(antigo, ids)
  if (c.marca.startsWith('432 ')) {
    const { ajustadas } = ajustarPrevia(a)
    assert.deepEqual(ajustadas.sort(), (op.previaAjustavel ?? []).slice().sort(), 'conversas com previa_indisponivel ajustada')
  }
  assert.deepEqual(normalizar(novo, ids), a)
  return antigo
}

type Pedido = Cenario['req']

const ADMIN = { id: 'u_adm' }
const SUPORTE = { id: 'u_sup' }
const CONTA = { id: 'u_conta' }
const CHAVE = { type: 'apiKey', keyId: 'k1' }

const CASOS: Array<{ marca: string; pedidos: Array<Pedido & { previa?: string[] }> }> = [
  { marca: '432 whatsapp GET /whatsapp (', pedidos: [
    { user: ADMIN, previa: ['wac_3'] },
    { user: SUPORTE, previa: ['wac_3'] },
    { user: CONTA, previa: ['wac_3'] },
    { user: CHAVE },
    { user: ADMIN, query: { arquivadas: '1' }, previa: ['wac_3'] },
    { user: ADMIN, query: { arquivadas: 1 }, previa: ['wac_3'] },
    { user: ADMIN, query: { conta: 'c2' } },
    { user: ADMIN, query: { conta: ' default ' }, previa: ['wac_3'] },
    { user: CONTA, query: { conta: 'c3' } },
    { headers: { 'x-portal-sessao': 'ok.v1' }, query: { conta: 'c2' } },
  ] },
  { marca: '433 whatsapp GET /whatsapp/:id (', pedidos: [
    { user: ADMIN, params: { id: 'wac_1' } },
    { user: ADMIN, params: { id: 'wac_2' } },
    { user: SUPORTE, params: { id: 'wac_2' } },
    { user: CONTA, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'wac_4' } },
    { user: ADMIN, params: { id: 'wac_5' } },
    { user: ADMIN, params: { id: 'wac_cli' } },
    { user: ADMIN, params: { id: 'wac_emp' } },
    { user: ADMIN, params: { id: 'wac_3' } },
    { user: ADMIN, params: { id: 'nao_existe' } },
    { user: CHAVE, params: { id: 'wac_c3' } },
  ] },
  { marca: '434 whatsapp GET /whatsapp/:id/messages (', pedidos: [
    { user: SUPORTE, params: { id: 'wac_1' } },
    { user: CHAVE, params: { id: 'wac_1' } },
    { headers: { 'x-portal-sessao': 'adm.v2' }, params: { id: 'wac_2' } },
    { user: SUPORTE, params: { id: 'wac_2' } },
    { user: CONTA, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'wac_camel' } },
    { user: ADMIN, params: { id: 'wac_5' } },
    { user: ADMIN, params: { id: 'wac_6' } },
    { user: ADMIN, params: { id: 'wac_lac' } },
    { user: ADMIN, params: { id: 'wac_lac2' } },
    { user: ADMIN, params: { id: 'wac_4' } },
    { user: ADMIN, params: { id: 'wac_c3' } },
    { user: ADMIN, params: { id: 'nao_existe' } },
  ] },
  { marca: '435 whatsapp GET /whatsapp/:id/notes (', pedidos: [
    { user: ADMIN, params: { id: 'wac_1' } },
    { user: ADMIN, params: { id: 'wac_camel' } },
    { user: ADMIN, params: { id: 'wac_5' } },
    { user: SUPORTE, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'nao_existe' } },
  ] },
  { marca: '437 whatsapp GET /whatsapp/:id/tags (', pedidos: [
    { user: ADMIN, params: { id: 'wac_1' } },
    { user: ADMIN, params: { id: 'wac_2' } },
    { user: SUPORTE, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'wac_camel' } },
    { user: ADMIN, params: { id: 'wac_5' } },
    { user: ADMIN, params: { id: 'nao_existe' } },
  ] },
  { marca: '436 whatsapp GET /whatsapp/:id/stream (', pedidos: [
    { user: ADMIN, params: { id: 'wac_1' } },
    { user: SUPORTE, params: { id: 'wac_2' } },
    { user: CONTA, params: { id: 'wac_2' } },
    { user: ADMIN, params: { id: 'nao_existe' } },
  ] },
  { marca: '457 whatsapp GET /whatsapp/stream (', pedidos: [{ user: ADMIN }] },
  { marca: '452 whatsapp GET /whatsapp/groups (', pedidos: [{ user: ADMIN }] },
  { marca: '490d whatsapp GET /whatsapp/midia/:id (', pedidos: [
    { user: SUPORTE, params: { id: 'wam_2' } },
    { user: SUPORTE, params: { id: 'wam_m3' } },
    { user: SUPORTE, params: { id: 'wam_1' } },
    { user: SUPORTE, params: { id: 'wam_5' } },
    { user: SUPORTE, params: { id: 'wam_m2' } },
    { user: CONTA, params: { id: 'wam_m2' } },
    { user: ADMIN, params: { id: 'wam_m2' } },
    { user: SUPORTE, params: { id: 'wam_7' } },
    { user: SUPORTE, params: { id: 'nao_existe' } },
    { user: CHAVE, params: { id: 'wam_2' } },
    { user: { id: 'u_usr' }, params: { id: 'wam_2' } },
  ] },
  { marca: '490h whatsapp GET /whatsapp/dispositivos (', pedidos: [
    { user: ADMIN },
    { user: SUPORTE },
    { user: CHAVE },
    { headers: { 'x-portal-sessao': 'adm.v2' } },
  ] },
]

function cenario(marca: string, p: Pedido, semente = SEMENTE): Cenario {
  return { marca, rota: rotaDaInbox(marca), semente, req: { method: 'GET', ...p }, rede: avisa, segredos: SEGREDOS }
}

describe('paridade da inbox (leitura)', () => {
  for (const caso of CASOS) {
    test(`${caso.marca} — guardas, com todos os chamadores`, async () => {
      const { previa: _p, user: _u, headers: _h, ...resto } = caso.pedidos[0]
      for (const quem of CHAMADORES) {
        // A prévia ajustável depende de quem vê o quê: na guarda, aceita a de wac_3 se ela aparecer.
        const { antigo, novo } = await rodarOsDois(cenario(caso.marca, { ...resto, user: quem.user, headers: quem.headers }), b.pool)
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
        const ids = idsDe(SEMENTE)
        const a = normalizar(antigo, ids)
        if (caso.marca.startsWith('432 ')) {
          const { ajustadas } = ajustarPrevia(a)
          assert.ok(ajustadas.every((x) => x === 'wac_3'), `chamador "${quem.nome}": ajuste inesperado ${ajustadas}`)
        }
        assert.deepEqual(normalizar(novo, ids), a, `chamador "${quem.nome}"`)
      }
    })
    test(`${caso.marca} — comportamento`, async () => {
      for (const p of caso.pedidos) {
        const { previa, ...pedido } = p
        await conferir(cenario(caso.marca, pedido), { previaAjustavel: previa })
          .catch((e) => { throw new Error(`pedido ${JSON.stringify(pedido)}: ${e.message}`) })
      }
    })
  }

  test('432 — nome de grupo: carimbo antes de responder, busca em segundo plano, no máximo 3', async () => {
    const marca = '432 whatsapp GET /whatsapp ('
    const antigo = await conferir(cenario(marca, { user: ADMIN }), { previaAjustavel: ['wac_3'] })
    const conv = (id: string) => antigo.estado.WhatsAppConversation.find((c) => c.id === id) as Record<string, unknown>
    // Na ordem de leitura (mais nova gravação primeiro): g6 (nunca tentou), g5
    // (tentou há 3 h), g4 (tentou antes de 17/09). O teto de 3 deixa g1 e wac_2
    // para a próxima; g2 (tentou há 10 min) e g3 (nome manual) não entram.
    assert.equal(conv('wac_g6').contact_name, 'Da Lista') // achado só pela /group/list
    assert.equal(conv('wac_g6').nome_tentado_em, '2026-12-15T13:00:00.000Z')
    assert.equal(conv('wac_g6').updated_at, '2026-12-15T03:00:00.000Z') // updated_at preservado
    assert.equal(conv('wac_g5').nome_tentado_em, '2026-12-15T13:00:00.000Z')
    assert.equal(conv('wac_g5').contact_name, undefined)
    assert.equal(conv('wac_g4').nome_tentado_em, '2026-12-15T13:00:00.000Z')
    assert.equal(conv('wac_g2').nome_tentado_em, '2026-12-15T12:50:00.000Z')
    assert.equal(conv('wac_g3').nome_tentado_em, undefined)
    assert.equal(conv('wac_g1').nome_tentado_em, undefined)
    assert.equal(conv('wac_2').nome_tentado_em, undefined)
    assert.equal(antigo.saidas.filter((s) => s.url.endsWith('/group/info')).length, 3)
    // A resposta saiu com o nome de antes (o achado aparece na consulta seguinte).
    const g6 = ((antigo.body as any).data as any[]).find((c) => c.id === 'wac_g6')
    assert.equal(g6.contact_name, null)
  })

  test('432 — o grupo achado pela /group/info, com a conta da conversa', async () => {
    const marca = '432 whatsapp GET /whatsapp ('
    const semente = { ...SEMENTE, WhatsAppConversation: SEMENTE.WhatsAppConversation.filter((c) => !['wac_g6', 'wac_g5', 'wac_g4'].includes(String(c.id))) }
    const antigo = await conferir(cenario(marca, { user: ADMIN }, semente), { previaAjustavel: ['wac_3'] })
    const g1 = antigo.estado.WhatsAppConversation.find((c) => c.id === 'wac_g1') as Record<string, unknown>
    assert.equal(g1.contact_name, 'Grupo Achado')
    const w2 = antigo.estado.WhatsAppConversation.find((c) => c.id === 'wac_2') as Record<string, unknown>
    assert.equal(w2.nome_tentado_em, '2026-12-15T13:00:00.000Z')
  })

  test('432 — o nome do grupo é perguntado com o token da conta do grupo', async () => {
    const marca = '432 whatsapp GET /whatsapp ('
    const gc3 = { id: 'wac_gc3', remote_jid: '120363000000000017@g.us', status: 'open', conta_id: 'c3', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-15T02:00:00.000Z' }
    const semente = { ...SEMENTE, WhatsAppConversation: [...SEMENTE.WhatsAppConversation.filter((c) => !['wac_g6', 'wac_g5', 'wac_g4'].includes(String(c.id))), gc3] }
    const antigo = await conferir(cenario(marca, { user: ADMIN }, semente), { previaAjustavel: ['wac_3'] })
    const g = antigo.estado.WhatsAppConversation.find((c) => c.id === 'wac_gc3') as Record<string, unknown>
    assert.equal(g.contact_name, 'Grupo da C3')
  })

  test('434 — lida na Avisa: 30 mais recentes por instante (ISO, segundos, ms), até 5 remetentes, sem local_/in_ e sem as nossas', async () => {
    const marca = '434 whatsapp GET /whatsapp/:id/messages ('
    const msgs: Linha[] = []
    const base = Date.parse('2026-12-10T00:00:00.000Z')
    for (let i = 0; i < 45; i++) {
      const t = base + i * 60000
      // Carimbo em três formatos, gravados fora de ordem.
      const timestamp = i % 3 === 0 ? new Date(t).toISOString() : i % 3 === 1 ? Math.floor(t / 1000) : t
      const quem = '55119000000' + String(i % 7).padStart(2, '0')
      msgs.push({
        id: 'wam_r' + String(44 - i).padStart(2, '0'), conversation_id: 'wac_r', body: 'r' + i, timestamp,
        from_me: i % 11 === 0, message_id: i % 13 === 0 ? 'local_' + i : i % 17 === 0 ? 'in_' + i : 'MID' + i,
        sender_jid: i % 5 === 0 ? '' : quem + '@s.whatsapp.net',
      })
    }
    msgs.reverse()
    // Sem `timestamp`: vale o `created_at` (a cópia preenche o campo ausente com o carimbo do registro).
    msgs.push({ id: 'wam_rx', conversation_id: 'wac_r', body: 'sem carimbo', message_id: 'SEMC', created_at: '2026-12-10T02:00:00.000Z' })
    const semente = {
      ...SEMENTE,
      WhatsAppConversation: [{ id: 'wac_r', remote_jid: '120363000000000099@g.us', status: 'open', unread_count: 45, created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-10T01:00:00.000Z' }],
      WhatsAppMessage: msgs,
    }
    const antigo = await conferir(cenario(marca, { user: SUPORTE, params: { id: 'wac_r' } }, semente))
    assert.equal(antigo.saidas.length, 5)
    const ids = antigo.saidas.flatMap((s) => (s.body as any).id)
    assert.ok(ids.length <= 30 && ids.length > 20)
  })

  test('490h — mapa de dispositivos gravado como texto JSON, e texto inválido', async () => {
    const marca = '490h whatsapp GET /whatsapp/dispositivos ('
    for (const waDispositivos of ['{"3":"u_dev","5":"u_fn"}', 'não é json', null]) {
      const semente = { ...SEMENTE, SystemSettings: [{ id: 'ss_1', waDispositivos }] }
      await conferir(cenario(marca, { user: ADMIN }, semente))
    }
    await conferir(cenario(marca, { user: ADMIN }, { ...SEMENTE, SystemSettings: [] }))
  })

  test('434 — zera o não lido e marca lida na Avisa só para pessoa', async () => {
    const marca = '434 whatsapp GET /whatsapp/:id/messages ('
    const comPessoa = await conferir(cenario(marca, { user: SUPORTE, params: { id: 'wac_1' } }))
    assert.equal((comPessoa.body as any).nao_lidas, 2)
    assert.equal(comPessoa.estado.WhatsAppConversation.find((c) => c.id === 'wac_1')!.unread_count, 0)
    assert.deepEqual(comPessoa.saidas.map((s) => s.url), ['https://www.avisaapi.com.br/api/actions/markreadMessage'])
    const semPessoa = await conferir(cenario(marca, { user: CHAVE, params: { id: 'wac_1' } }))
    assert.equal(semPessoa.estado.WhatsAppConversation.find((c) => c.id === 'wac_1')!.unread_count, 2)
    assert.equal(semPessoa.saidas.length, 0)
    const camel = await conferir(cenario(marca, { user: ADMIN, params: { id: 'wac_camel' } }))
    assert.equal((camel.body as any).historico.via, 'varredura')
    assert.equal((camel.body as any).data.length, 3)
  })

  test('a bancada pega diferença (controle: a rota nova adulterada tem de reprovar)', async () => {
    const original = rotaDaInbox('433 whatsapp GET /whatsapp/:id (')
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: {} } }) }
    await assert.rejects(conferir({ ...cenario(original.marca, { user: ADMIN, params: { id: 'wac_1' } }), rota: adulterada }))
    const semGuarda = { ...original, guardas: [] }
    await assert.rejects(conferir({ ...cenario(original.marca, { user: { id: 'u_usr' }, params: { id: 'wac_1' } }), rota: semGuarda }))
  })
})
