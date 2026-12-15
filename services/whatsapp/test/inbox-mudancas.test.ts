/**
 * As diferenças ACEITAS das rotas de leitura da inbox, cada uma com o caso
 * concreto, e o que não é paridade (cache da lista, segundo plano):
 *
 *   - mudança nº 3 (sem teto de 500), com volume acima do teto: 432, 434,
 *     435, 437, 452 e 490h devolvem tudo; o antigo cortava;
 *   - 432 `previa_indisponivel`: `false` para a conversa sem mensagem mais
 *     velha que a mensagem mais antiga do banco (o antigo dizia `true`);
 *   - o cache de 60 s de equipe e empresas da lista (como 432 tinha);
 *   - `SegundoPlano`: começa na hora, engole erro, `esperar()` espera.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { Contexto } from '../src/nucleo/contexto.js'
import { executarRota, type Rota } from '../src/nucleo/rota.js'
import { SegundoPlano, criarRotasDaInbox, rotasDaInbox, segundoPlanoDaInbox } from '../src/rotas/inbox.js'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'
import { limparBanco, rodarOsDois, type Cenario, type Linha } from './legado/bancada.js'
import { Camada, MODELS_PLATAFORMA } from './legado/camada.js'
import { SEMENTE_PESSOAS } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await sp.esperar(); await segundoPlanoDaInbox.esperar(); await b.fechar() })

const sp = new SegundoPlano()
const ROTAS = criarRotasDaInbox({ segundoPlano: sp })

function rota(marca: string, rotas: Rota[] = ROTAS): Rota {
  const r = rotas.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return { ...r, async executar(ctx) { const x = await r.executar(ctx); await sp.esperar(); return x } }
}

const ADMIN = { id: 'u_adm' }
const ts = (i: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + i * 60000).toISOString()
const pad = (i: number) => String(i).padStart(4, '0')

function cen(marca: string, semente: Record<string, Linha[]>, req: Cenario['req']): Cenario {
  return { marca, rota: rota(marca), semente: { ...SEMENTE_PESSOAS, ...semente }, req: { method: 'GET', user: ADMIN, ...req } }
}

describe('inbox — mudança nº 3: sem teto de 500 (volume acima do teto)', () => {
  test('434: 1100 mensagens — o novo devolve as 1100, `via: filtro`, `truncado: false`; o antigo, as 1000 mais novas e `truncado: true`', async () => {
    const msgs: Linha[] = []
    for (let i = 0; i < 1100; i++) msgs.push({ id: 'wam_v' + pad(i), conversation_id: 'wac_v', body: 'm' + i, from_me: i % 2 === 0, timestamp: ts(i) })
    const semente = {
      WhatsAppConversation: [{ id: 'wac_v', remote_jid: '5511900009999', status: 'open', unread_count: 0, created_at: ts(0), updated_at: ts(1100) }],
      WhatsAppMessage: msgs,
    }
    const { antigo, novo } = await rodarOsDois(cen('434 whatsapp GET /whatsapp/:id/messages (', semente, { params: { id: 'wac_v' } }), b.pool)
    const a = antigo.body as any
    const n = novo.body as any
    assert.equal(a.data.length, 1000)
    assert.equal(a.historico.via, 'filtro+paginas')
    assert.equal(a.historico.truncado, true)
    assert.equal(n.data.length, 1100)
    assert.deepEqual(n.historico, { total: 1100, desde: ts(0), conversa_desde: ts(0), lacuna: false, via: 'filtro', lidas: 1100, truncado: false })
    // O que o antigo devolvia é exatamente o fim do que o novo devolve.
    assert.deepEqual(n.data.slice(100), a.data)
  })

  test('434: 700 mensagens — o antigo já paginava (2 x 500): mesmas mensagens; só `via` muda', async () => {
    const msgs: Linha[] = []
    for (let i = 0; i < 700; i++) msgs.push({ id: 'wam_w' + pad(i), conversation_id: 'wac_w', body: 'm' + i, timestamp: ts(i) })
    const semente = {
      WhatsAppConversation: [{ id: 'wac_w', remote_jid: '5511900009998', status: 'open', created_at: ts(0), updated_at: ts(700) }],
      WhatsAppMessage: msgs,
    }
    const { antigo, novo } = await rodarOsDois(cen('434 whatsapp GET /whatsapp/:id/messages (', semente, { params: { id: 'wac_w' } }), b.pool)
    const a = antigo.body as any
    const n = novo.body as any
    assert.deepEqual(n.data, a.data)
    assert.equal(n.data.length, 700)
    assert.deepEqual({ ...a.historico, via: 'filtro' }, n.historico)
    assert.equal(a.historico.via, 'filtro+paginas')
  })

  test('432: 700 conversas abertas — o novo lista as 700; o antigo, as 500 gravadas por último', async () => {
    const convs: Linha[] = []
    for (let i = 0; i < 700; i++) convs.push({ id: 'wac_l' + pad(i), remote_jid: '55119' + pad(i) + '0000', contact_name: 'C' + i, status: 'open', created_at: ts(i), updated_at: ts(i) })
    const msgs: Linha[] = [{ id: 'wam_l', conversation_id: 'wac_l0000', body: 'primeira', timestamp: ts(0) }]
    const { antigo, novo } = await rodarOsDois(cen('432 whatsapp GET /whatsapp (', { WhatsAppConversation: convs, WhatsAppMessage: msgs }, {}), b.pool)
    const a = (antigo.body as any).data as any[]
    const n = (novo.body as any).data as any[]
    assert.equal(a.length, 500)
    assert.equal(n.length, 700)
    assert.deepEqual(n.slice(0, 500), a)
    assert.equal(n[699].id, 'wac_l0000')
    assert.equal(n[699].last_message.body, 'primeira')
  })

  test('435, 437, 452 e 490h: 700 linhas — o novo devolve todas; o antigo, 500', async () => {
    const conv = [{ id: 'wac_x', remote_jid: '5511900001234', status: 'open', created_at: ts(0), updated_at: ts(0) }]
    const notas: Linha[] = []
    const ligacoes: Linha[] = []
    const tags: Linha[] = []
    const grupos: Linha[] = []
    const msgs: Linha[] = []
    for (let i = 0; i < 700; i++) {
      // Sem `conversation_id` (só o apelido): o antigo caía na varredura de 500.
      notas.push({ id: 'wan_' + pad(i), conversationId: 'wac_x', author_id: 'u_adm', body: 'n' + i, created_at: ts(i) })
      tags.push({ id: 'wat_' + pad(i), name: 'T' + i, created_at: ts(i) })
      ligacoes.push({ id: 'wct_' + pad(i), conversationId: 'wac_x', tagId: 'wat_' + pad(i), created_at: ts(i) })
      grupos.push({ id: 'wag_' + pad(i), name: 'G' + i, created_at: ts(i), updated_at: ts(i) })
      msgs.push({ id: 'wam_d' + pad(i), conversation_id: 'wac_x', from_me: true, sender_device: String(i % 3), body: 'd' + i, timestamp: ts(i) })
    }
    const casos: Array<[string, Record<string, Linha[]>, Cenario['req'], (d: any) => number]> = [
      ['435 whatsapp GET /whatsapp/:id/notes (', { WhatsAppConversation: conv, WaInternalNotes: notas }, { params: { id: 'wac_x' } }, (d) => d.length],
      ['437 whatsapp GET /whatsapp/:id/tags (', { WhatsAppConversation: conv, WaTags: tags, WaConversationTags: ligacoes }, { params: { id: 'wac_x' } }, (d) => d.length],
      ['452 whatsapp GET /whatsapp/groups (', { WhatsAppGroup: grupos }, {}, (d) => d.length],
      ['490h whatsapp GET /whatsapp/dispositivos (', { WhatsAppMessage: msgs }, {}, (d) => d.reduce((s: number, x: any) => s + x.mensagens, 0)],
    ]
    for (const [marca, semente, req, medir] of casos) {
      const { antigo, novo } = await rodarOsDois(cen(marca, semente, req), b.pool)
      assert.equal(medir((antigo.body as any).data), 500, marca + ' (antigo)')
      assert.equal(medir((novo.body as any).data), 700, marca + ' (novo)')
    }
  })
})

describe('inbox — 432 `previa_indisponivel` (mudança nº 3)', () => {
  test('conversa sem mensagem e mais velha que a mensagem mais antiga: o antigo dizia `true`, o novo diz `false`; o resto é igual', async () => {
    const semente = {
      WhatsAppConversation: [
        { id: 'wac_velha', remote_jid: '5511900000001', status: 'open', created_at: '2025-01-01T00:00:00.000Z', updated_at: '2025-01-01T00:00:00.000Z' },
        { id: 'wac_nova', remote_jid: '5511900000002', status: 'open', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' },
        { id: 'wac_msg', remote_jid: '5511900000003', status: 'open', created_at: '2024-01-01T00:00:00.000Z', updated_at: '2024-01-01T00:00:00.000Z' },
      ],
      WhatsAppMessage: [{ id: 'wam_1', conversation_id: 'wac_msg', body: 'x', timestamp: '2026-06-01T00:00:00.000Z' }],
    }
    const { antigo, novo } = await rodarOsDois(cen('432 whatsapp GET /whatsapp (', semente, {}), b.pool)
    const porId = (l: any) => Object.fromEntries(((l.body as any).data as any[]).map((c) => [c.id, c.previa_indisponivel]))
    assert.deepEqual(porId(antigo), { wac_velha: true, wac_nova: false, wac_msg: false })
    assert.deepEqual(porId(novo), { wac_velha: false, wac_nova: false, wac_msg: false })
    const sem = (l: any) => ((l.body as any).data as any[]).map((c) => ({ ...c, previa_indisponivel: null }))
    assert.deepEqual(sem(novo), sem(antigo))
  })
})

// ── Fora da paridade: cache e segundo plano ─────────────────────────────────

function contexto(camada: Camada, agora: number, user: unknown): Contexto {
  return {
    method: 'GET', params: {}, query: {}, body: null, rawBody: null, files: null, filesTruncated: false, headers: {}, user,
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    db: b.pool,
    plat: { models: camada.models(MODELS_PLATAFORMA), secrets: { get: async () => null }, notify: async (n) => n },
    rede: { fetch: async () => ({ status: 200, headers: {}, body: '{}' }) },
    relogio: { agora: () => agora },
    log: { info() {}, warn() {}, error() {} },
  }
}

describe('inbox — o cache de 60 s da lista (432) nas rotas registradas', () => {
  test('a segunda consulta em menos de 60 s não relê equipe e empresas; depois de 60 s relê', async () => {
    await limparBanco(b.pool)
    await T.conversas.criar(b.pool, { id: 'wac_1', remote_jid: '5511900000001', status: 'open', assigned_to_id: 'u_adm', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' })
    const camada = new Camada(Date.parse('2026-12-15T13:00:00.000Z'))
    camada.semear('Profile', SEMENTE_PESSOAS.Profile)
    const lista = rotasDaInbox.find((r) => r.marca.startsWith('432 '))!
    const leituras = () => camada.chamadas.filter((c) => c.op === 'findMany' && (c.model === 'Profile' || c.model === 'Company')).length
    const t0 = Date.parse('2026-12-15T13:00:00.000Z')
    const r1 = await executarRota(lista, contexto(camada, t0, ADMIN))
    assert.equal(r1.status, 200)
    assert.equal(leituras(), 2)
    // Nome mudou na plataforma: dentro dos 60 s a lista ainda mostra o de antes.
    await camada.api('Profile').update('u_adm', { name: 'Ana Nova' })
    const r2 = await executarRota(lista, contexto(camada, t0 + 59_000, ADMIN))
    assert.equal(leituras(), 2)
    assert.equal((r2.body as any).data[0].assigned_to.name, 'Ana Admin')
    const r3 = await executarRota(lista, contexto(camada, t0 + 61_000, ADMIN))
    assert.equal(leituras(), 4)
    assert.equal((r3.body as any).data[0].assigned_to.name, 'Ana Nova')
    // Sem cache (a rota de teste), cada consulta relê.
    const semCache = criarRotasDaInbox({ segundoPlano: sp }).find((r) => r.marca.startsWith('432 '))!
    await executarRota(semCache, contexto(camada, t0, ADMIN))
    await executarRota(semCache, contexto(camada, t0, ADMIN))
    assert.equal(leituras(), 8)
  })
})

describe('inbox — ramos que a guarda ou a bancada não alcançam', () => {
  const t0 = Date.parse('2026-12-15T13:00:00.000Z')
  function comSaidas(camada: Camada, user: unknown, db?: unknown) {
    const saidas: string[] = []
    const ctx = contexto(camada, t0, user)
    ctx.rede = { fetch: async (url) => { saidas.push(url); return { status: 200, headers: {}, body: JSON.stringify({ Name: 'Nome' }) } } }
    ctx.plat.secrets = { get: async () => 'tok' }
    if (db) ctx.db = db as Contexto['db']
    return { ctx, saidas }
  }

  test('434 sem as guardas: chave de serviço (sem pessoa) lê sem zerar o não lido nem chamar a Avisa', async () => {
    // Atrás de PADRAO a chave nem chega aqui (401); o ramo continua como lá.
    await limparBanco(b.pool)
    await T.conversas.criar(b.pool, { id: 'wac_k', remote_jid: '5511900000001', status: 'open', unread_count: 3, created_at: '2026-12-15T12:00:00.000Z', updated_at: '2026-12-15T12:00:00.000Z' })
    await T.mensagens.criar(b.pool, { id: 'wam_k', conversation_id: 'wac_k', body: 'oi', from_me: false, message_id: 'K1', timestamp: '2026-12-15T12:00:00.000Z' })
    const camada = new Camada(t0)
    camada.semear('Profile', SEMENTE_PESSOAS.Profile)
    const r434 = ROTAS.find((r) => r.marca.startsWith('434 '))!
    const chave = comSaidas(camada, { type: 'apiKey', keyId: 'k1' })
    chave.ctx.params = { id: 'wac_k' }
    const r1 = await r434.executar(chave.ctx)
    await sp.esperar()
    assert.equal((r1.body as any).nao_lidas, 0)
    assert.equal((await T.conversas.porId(b.pool, 'wac_k'))!.unread_count, 3)
    assert.deepEqual(chave.saidas, [])
    const pessoa = comSaidas(camada, ADMIN)
    pessoa.ctx.params = { id: 'wac_k' }
    const r2 = await r434.executar(pessoa.ctx)
    await sp.esperar()
    assert.equal((r2.body as any).nao_lidas, 3)
    assert.equal((await T.conversas.porId(b.pool, 'wac_k'))!.unread_count, 0)
    assert.deepEqual(pessoa.saidas, ['https://www.avisaapi.com.br/api/actions/markreadMessage'])
  })

  test('432: carimbo que não grava (conversa sumiu, banco recusou) não dispara a busca do nome', async () => {
    await limparBanco(b.pool)
    await T.conversas.criar(b.pool, { id: 'wac_g', remote_jid: '120363000000000011@g.us', status: 'open', created_at: '2026-12-15T12:00:00.000Z', updated_at: '2026-12-15T12:00:00.000Z' })
    const camada = new Camada(t0)
    camada.semear('Profile', SEMENTE_PESSOAS.Profile)
    const r432 = ROTAS.find((r) => r.marca.startsWith('432 '))!
    const recusa = { query: (sql: string, p?: unknown[]) => (/^UPDATE "conversas"/.test(sql) ? Promise.reject(new Error('recusado')) : b.pool.query(sql, p)) }
    const a = comSaidas(camada, ADMIN, recusa)
    const r = await r432.executar(a.ctx)
    await sp.esperar()
    assert.equal(r.status, 200)
    assert.deepEqual((r.body as any).data.map((c: any) => c.id), ['wac_g'])
    assert.deepEqual(a.saidas, [])
    assert.equal((await T.conversas.porId(b.pool, 'wac_g'))!.nome_tentado_em, undefined)
    // Controle: com o banco aceitando, o mesmo pedido dispara a busca e grava o nome.
    const c = comSaidas(camada, ADMIN)
    await r432.executar(c.ctx)
    await sp.esperar()
    assert.deepEqual(c.saidas, ['https://www.avisaapi.com.br/api/group/info'])
    assert.equal((await T.conversas.porId(b.pool, 'wac_g'))!.contact_name, 'Nome')
  })
})

describe('inbox — SegundoPlano', () => {
  test('começa na hora, engole erro (inclusive síncrono) e `esperar` espera tudo, até o que nasce no meio', async () => {
    const s = new SegundoPlano()
    const ordem: string[] = []
    s.disparar(async () => { ordem.push('início'); await new Promise((r) => setTimeout(r, 20)); ordem.push('fim') })
    assert.deepEqual(ordem, ['início'])
    s.disparar(async () => { throw new Error('falhou') })
    s.disparar(() => { throw new Error('síncrono') })
    s.disparar(async () => { await new Promise((r) => setTimeout(r, 5)); s.disparar(async () => { await new Promise((r) => setTimeout(r, 30)); ordem.push('neto') }) })
    await s.esperar()
    assert.deepEqual(ordem, ['início', 'fim', 'neto'])
  })
})
