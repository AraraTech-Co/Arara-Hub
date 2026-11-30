// Prévia guardada na conversa, fatia 1: gravar (scripts/wa-previa-gravar.py,
// 30/11/2026). Desenho: docs/portal-suporte/2026-11-30-desenho-previa-na-conversa.md
//
// O que este teste fixa, com os handlers carregados do literal gerado:
//  - o bloco de scripts/wa-previa/previa.js está igual em cada rota que grava;
//  - os auxiliares: o que vai na prévia, "só avança", ajuste só na mensagem
//    da prévia, e nada lança;
//  - cada ponto de gravação: entrada (mensagem, eco, robô em texto e em
//    lista, união de duplicatas), envio, conversa nova, editar, apagar e a
//    união manual;
//  - a rota 518, que preenche as conversas que já existem.
//
// Roda com: node wa-previa-gravar.test.js
const fs = require('fs')
const path = require('path')
const { carregarHandler, carregarContexto, carregarHandlerEContexto, reply, ok, fim, ARQ } = require('./_carregar.js')
const { camadaFindMany } = require('./_camada.js')

const BLOCO = fs.readFileSync(path.resolve(__dirname, '../wa-previa/previa.js'), 'utf8')
const RE_ENTRADA = /\{\s*\n((?:(?!handler:)[\s\S]){0,900}?)handler: compileController\("((?:[^"\\]|\\.)*)"\)/g
function literal(chave) {
  const s = fs.readFileSync(ARQ, 'utf8')
  const [metodo, caminho] = chave.split(' ')
  const achados = []
  let m
  RE_ENTRADA.lastIndex = 0
  while ((m = RE_ENTRADA.exec(s))) {
    const met = /method:\s*"([^"]+)"/.exec(m[1])
    const cam = /path:\s*"([^"]+)"/.exec(m[1])
    if (met && cam && met[1] === metodo && cam[1] === caminho) achados.push(JSON.parse('"' + m[2] + '"'))
  }
  return achados.length === 1 ? achados[0] : null
}

const TOKEN = 'token-do-agendador'
const SEGREDO = 'segredo-da-rota'
const FONE = '5519999990001@s.whatsapp.net'
const ts = (min) => new Date(Date.parse('2026-11-30T12:00:00Z') + min * 60000).toISOString()
const folga = () => new Promise((r) => setTimeout(r, 25))
async function rodar(h, ctx) {
  try { return await h(ctx) } catch (e) { return { status: 'exceção: ' + e.message } }
}

/** Conversas num armazém que imita a camada (findById, update que mescla). */
function armazem(convs) {
  const a = { convs, updates: [] }
  a.api = {
    findById: async (id) => { const c = convs.find((x) => x.id === id); return c ? JSON.parse(JSON.stringify(c)) : null },
    findMany: async (f) => camadaFindMany(convs, f),
    create: async (c) => { convs.push({ ...c }); return c },
    update: async (id, p) => {
      a.updates.push({ id, ...p })
      const c = convs.find((x) => x.id === id)
      if (!c) throw new Error('não achei ' + id)
      Object.assign(c, JSON.parse(JSON.stringify(p)))
      return { ...c }
    },
    delete: async (id) => { const i = convs.findIndex((x) => x.id === id); if (i >= 0) convs.splice(i, 1); return {} },
  }
  return a
}

;(async () => {
  // ══ 1. o bloco é o mesmo em toda rota que grava ═════════════════════════
  {
    const ROTAS = ['POST /whatsapp/inbound', 'POST /whatsapp', 'POST /whatsapp/conversa/nova',
      'POST /whatsapp/mensagem/:id/acao', 'POST /whatsapp/manutencao/unir-duplicatas', 'POST /whatsapp/manutencao/previas']
    const fora = ROTAS.filter((r) => { const l = literal(r); return !l || !l.startsWith(BLOCO) || l.split(BLOCO).length !== 2 })
    ok('o bloco de previa.js está igual, uma vez, no começo das 6 rotas', fora.length === 0, fora)
  }

  // ══ 2. os auxiliares ════════════════════════════════════════════════════
  const aux = carregarContexto('485 whatsapp POST /whatsapp/inbound')
  {
    const p = aux._previaDe({
      id: 'wam1', message_id: 'WA1', from_me: true, sender_name: 'Ana', body: 'x'.repeat(400),
      media_type: 'image', media_data: 'data:image/png;base64,AAAA', apagada: true, editada: true, timestamp: ts(0),
    })
    ok('a prévia leva os campos de last_message, sem o anexo',
      JSON.stringify(Object.keys(p)) === JSON.stringify(['id', 'message_id', 'from_me', 'sender_name', 'body', 'media_type', 'apagada', 'editada', 'timestamp']),
      Object.keys(p))
    ok('  com o texto cortado em 300', p.body.length === 300, p.body.length)
    ok('  e a hora cai no created_at quando falta timestamp', aux._previaDe({ id: 'a', created_at: ts(1) }).timestamp === ts(1))
  }
  {
    const montar = (previa) => {
      const a = armazem([{ id: 'c1', updated_at: ts(-100), previa }])
      return { a, ctx: { models: { WhatsAppConversation: a.api } } }
    }
    const nova = (min, id = 'wN') => aux._previaDe({ id, body: 'nova', timestamp: ts(min) })
    let t = montar(undefined)
    ok('grava a prévia quando não há nenhuma', await aux._gravarPrevia(t.ctx, 'c1', nova(0)) === true && t.a.convs[0].previa.id === 'wN', t.a.convs[0])
    ok('  com a marca de conferida', !!t.a.convs[0].previa_conferida_em, t.a.convs[0])
    ok('  e sem tocar o updated_at', t.a.convs[0].updated_at === ts(-100), t.a.convs[0].updated_at)
    t = montar(nova(5, 'wVelha'))
    ok('não volta para uma mensagem mais antiga', await aux._gravarPrevia(t.ctx, 'c1', nova(0)) === false && t.a.convs[0].previa.id === 'wVelha', t.a.convs[0].previa)
    t = montar(nova(5, 'wVelha'))
    ok('  a mais nova substitui', await aux._gravarPrevia(t.ctx, 'c1', nova(6)) === true && t.a.convs[0].previa.id === 'wN', t.a.convs[0].previa)
    t = montar(nova(5, 'wVelha'))
    ok('  e a da mesma hora também', await aux._gravarPrevia(t.ctx, 'c1', nova(5)) === true && t.a.convs[0].previa.id === 'wN', t.a.convs[0].previa)
    t = montar(undefined)
    ok('prévia sem id não grava', await aux._gravarPrevia(t.ctx, 'c1', aux._previaDe(null)) === false && t.a.updates.length === 0, t.a.updates)
    t = montar(undefined)
    t.a.api.findById = async () => { throw new Error('banco fora') }
    ok('releitura que falha: grava assim mesmo', await aux._gravarPrevia(t.ctx, 'c1', nova(0)) === true && t.a.convs[0].previa.id === 'wN', t.a.convs[0])
    t = montar(undefined)
    t.a.api.update = async () => { throw new Error('banco fora') }
    let lancou = false, res
    try { res = await aux._gravarPrevia(t.ctx, 'c1', nova(0)) } catch (e) { lancou = true }
    ok('gravação que falha devolve false e não lança', !lancou && res === false, { lancou, res })

    t = montar(nova(5, 'wAlvo'))
    ok('ajuste na mensagem da prévia muda só os campos pedidos',
      await aux._ajustarPrevia(t.ctx, 'c1', 'wAlvo', { body: 'editado', editada: true }) === true &&
        t.a.convs[0].previa.body === 'editado' && t.a.convs[0].previa.editada === true && t.a.convs[0].previa.timestamp === ts(5),
      t.a.convs[0].previa)
    t = montar(nova(5, 'wAlvo'))
    ok('  ajuste de outra mensagem não mexe', await aux._ajustarPrevia(t.ctx, 'c1', 'wOutra', { body: 'x' }) === false && t.a.convs[0].previa.body === 'nova', t.a.convs[0].previa)
    t = montar(undefined)
    ok('  nem conversa sem prévia', await aux._ajustarPrevia(t.ctx, 'c1', 'wAlvo', { body: 'x' }) === false && t.a.updates.length === 0, t.a.updates)
    t = montar(nova(5, 'wAlvo'))
    await aux._ajustarPrevia(t.ctx, 'c1', 'wAlvo', { body: 'y'.repeat(500) })
    ok('  e o texto ajustado também é cortado em 300', t.a.convs[0].previa.body.length === 300, t.a.convs[0].previa.body.length)
  }

  // ══ 3. a entrada ════════════════════════════════════════════════════════
  const inbound = carregarHandler('485 whatsapp POST /whatsapp/inbound')
  function mundoEntrada({ convs, msgs = [], criaFalha = false }) {
    const a = armazem(convs)
    const w = { a, msgs }
    const vazio = { findMany: async () => [], findById: async () => null, update: async () => ({}) }
    w.models = {
      WhatsAppConversation: a.api,
      WhatsAppMessage: {
        findMany: async (f) => camadaFindMany(msgs, f),
        findById: async (id) => msgs.find((m) => m.id === id) || null,
        create: async (m) => { if (criaFalha) throw new Error('falha ao gravar'); msgs.push({ ...m }); return { ...m } },
        update: async (id, p) => { Object.assign(msgs.find((m) => m.id === id) || {}, p); return {} },
      },
      WaConversationEvents: { findMany: async () => [], findById: async () => null, create: async (e) => e, update: async () => ({}) },
      Profile: { findById: async () => ({ id: 'u9', role: 'support' }), findMany: async () => [] },
      WaAgentProfiles: vazio, Sessao: { findById: async () => null },
      SystemSettings: { findMany: async () => [{ id: 's1', waMenuEnabled: false, waAutoAssignEnabled: false }], update: async () => ({}) },
      PushInscricao: vazio, PushNaFila: { create: async (x) => x }, SupportSchedule: vazio, WaFlows: vazio,
      Company: vazio, CompanyContact: vazio, Contact: vazio, Ticket: vazio, Unit: vazio, ClientUser: vazio,
      WaConta: vazio, WaTags: vazio, WaConversationTags: vazio, WaInternalNotes: vazio,
    }
    w.ctx = (corpo) => ({
      params: {}, headers: {}, query: { token: SEGREDO },
      body: corpo && corpo.jsonData ? corpo : Object.assign({ phone: FONE, message: 'oi, sou eu', name: 'Cliente', message_id: 'WA_IN_1' }, corpo || {}),
      models: w.models,
      secrets: { get: async (n) => (n === 'avisa_webhook_secret' ? SEGREDO : 'tok') },
      fetch: async () => ({ status: 200, body: '{}' }),
      notify: async () => ({}),
      reply: reply(),
    })
    return w
  }
  const conv = (extra = {}) => Object.assign({ id: 'c1', status: 'open', phase: 'em_atendimento', remote_jid: FONE, assigned_to_id: 'u1', created_at: ts(-500), updated_at: ts(-500) }, extra)
  {
    const w = mundoEntrada({ convs: [conv()] })
    await rodar(inbound, w.ctx()); await folga()
    const c = w.a.convs[0], m = w.msgs[0]
    ok('entrada: a mensagem do cliente vira a prévia',
      c.previa && m && c.previa.id === m.id && c.previa.body === 'oi, sou eu' && c.previa.from_me === false, c.previa)
    ok('  com a marca de conferida', !!c.previa_conferida_em, c)
  }
  {
    const w = mundoEntrada({ convs: [conv()], criaFalha: true })
    await rodar(inbound, w.ctx()); await folga()
    ok('entrada: mensagem que falhou ao gravar não vira prévia', !w.a.convs[0].previa, w.a.convs[0].previa)
  }
  // eco: a nossa resposta pelo portal volta com o id do WhatsApp
  {
    const agora = new Date().toISOString()
    const nossa = { id: 'wam_local', conversation_id: 'c1', message_id: 'local_1', from_me: true, sender_name: 'Judá', body: 'Bom dia!', timestamp: agora }
    // O corpo cru, como a Avisa manda (o mesmo de eco-sem-duplicar.test.js).
    const eco = { jsonData: JSON.stringify({ event: {
      Info: { Chat: FONE, Sender: '5519333330001@s.whatsapp.net', PushName: 'Arara Tech', ID: 'WA_REAL_1', IsFromMe: true },
      Message: { conversation: 'Bom dia!' } } }) }
    let w = mundoEntrada({ convs: [conv({ previa: aux._previaDe(nossa) })], msgs: [{ ...nossa }] })
    await rodar(inbound, w.ctx(eco)); await folga()
    ok('eco: a prévia ganha o id do WhatsApp', w.a.convs[0].previa.message_id === 'WA_REAL_1' && w.msgs.length === 1,
      { previa: w.a.convs[0].previa, msgs: w.msgs.length })
    const outra = { id: 'wam_outra', body: 'depois', timestamp: agora }
    w = mundoEntrada({ convs: [conv({ previa: aux._previaDe(outra) })], msgs: [{ ...nossa }] })
    await rodar(inbound, w.ctx(eco)); await folga()
    ok('  e não mexe quando a prévia é outra mensagem', w.a.convs[0].previa.id === 'wam_outra' && w.a.convs[0].previa.message_id === null,
      w.a.convs[0].previa)
  }
  // união de duplicatas na entrada: a prévia mais nova sobrevive
  {
    const LID = '123456789012345'
    const dup = conv({ id: 'dup', remote_jid: LID + '@lid', remote_lid: LID, created_at: ts(-400), updated_at: ts(-1),
      previa: { id: 'wDup', body: 'da duplicata', timestamp: ts(-1) } })
    const w = mundoEntrada({ convs: [conv({ previa: { id: 'wVelha', body: 'velha', timestamp: ts(-300) } }), dup] })
    await rodar(inbound, w.ctx({ lid: LID, message: '' })); await folga()
    const c = w.a.convs.find((x) => x.id === 'c1')
    ok('união na entrada: a conversa que fica recebe a prévia mais nova', c && c.previa && c.previa.id === 'wDup',
      { previa: c && c.previa, convs: w.a.convs.map((x) => x.id) })
  }

  // ══ 4. o robô do fluxo, em texto e em lista ═════════════════════════════
  {
    const GRAFO = {
      root: 'inicio',
      nodes: [{ id: 'inicio', type: 'menu', data: { text: 'Olá! Como podemos ajudar?', options: [{ id: 'at', label: 'Falar com um atendente' }] } }],
      edges: [],
    }
    for (const lista of [false, true]) {
      const a = armazem([{ id: 'c1', remote_jid: '5519999990000@s.whatsapp.net', status: 'open', phase: 'novo' }])
      const gravadas = []
      const ctx = {
        models: {
          WhatsAppConversation: a.api,
          WhatsAppMessage: { findMany: async () => [], create: async (m) => { gravadas.push(m); return { ...m } } },
          SystemSettings: { findMany: async () => [{ waMenuEnabled: true, waListaClicavel: lista }] },
          WaFlows: { findMany: async () => [{ id: 'f1', enabled: true, priority: 0, published: GRAFO }] },
          WaConversationEvents: { create: async () => ({}) },
          Profile: { findMany: async () => [], findById: async () => null },
        },
        secrets: { get: async () => 'tok' },
        fetch: async () => ({ status: 200, body: '{"ok":true}' }),
      }
      await aux._triagem(ctx, JSON.parse(JSON.stringify(a.convs[0])), 'oi')
      const c = a.convs[0]
      const ultima = gravadas[gravadas.length - 1]
      ok(`robô em ${lista ? 'lista' : 'texto'}: a resposta automática vira a prévia`,
        !!ultima && c.previa && c.previa.id === ultima.id && c.previa.sender_name === 'Atendimento automático' &&
          /Como podemos ajudar/.test(c.previa.body),
        { previa: c.previa, gravadas: gravadas.length })
    }
  }

  // ══ 5. o envio pelo portal ══════════════════════════════════════════════
  {
    const enviar = carregarHandler('464 whatsapp POST /whatsapp')
    const a = armazem([{ id: 'c1', remote_jid: '5511999990000@s.whatsapp.net', is_group: false, assigned_to_id: null,
      phase: 'novo', previa: { id: 'wVelha', body: 'velha', timestamp: ts(-60) } }])
    const gravadas = []
    const ctx = {
      params: {}, query: {}, headers: {}, user: { id: 'u1' },
      body: { conversationId: 'c1', message: 'Já estou vendo.' },
      secrets: { get: async () => 'tok' },
      fetch: async () => ({ status: 200, body: '{"ok":true}' }),
      models: {
        WhatsAppConversation: a.api,
        WhatsAppMessage: { findById: async () => null, findMany: async () => [], create: async (r) => { gravadas.push(r); return { ...r } }, update: async () => ({}) },
        Profile: { findById: async () => ({ id: 'u1', role: 'support', full_name: 'Judá Mendes', active: true }), findMany: async () => [] },
        Sessao: { findById: async () => null },
        SystemSettings: { findMany: async () => [{}], update: async () => ({}) },
        WaTags: { findMany: async () => [] }, WaConversationTag: { findMany: async () => [] },
      },
      reply: reply(),
    }
    const r = await rodar(enviar, ctx); await folga()
    const c = a.convs[0], g = gravadas.find((x) => x.from_me === true)
    ok('envio: a mensagem enviada vira a prévia',
      !!g && c.previa && c.previa.id === g.id && c.previa.body === g.body && c.previa.from_me === true,
      { status: r && r.status, previa: c.previa })
  }

  // ══ 6. a conversa nova ══════════════════════════════════════════════════
  {
    const nova = carregarHandler('490n whatsapp POST /whatsapp/conversa/nova')
    const a = armazem([])
    const msgs = []
    const PERFIL = { id: 'u-ana', full_name: 'Ana', role: 'support', active: true }
    const ctx = {
      params: {}, query: {}, headers: {}, user: { id: 'u-ana' },
      body: { telefone: '19999990001', message: 'oi' },
      models: {
        WhatsAppConversation: a.api,
        WhatsAppMessage: { create: async (m) => { msgs.push(m); return { ...m } } },
        Profile: { findById: async (id) => (id === 'u-ana' ? PERFIL : null), findMany: async () => [PERFIL] },
        SystemSettings: { findMany: async () => [{}] },
        WaConversationEvents: { create: async (e) => e },
        Sessao: { findById: async () => null },
      },
      secrets: { get: async () => 'tok' },
      fetch: async () => ({ status: 200, body: '{}' }),
      reply: reply(),
    }
    const r = await rodar(nova, ctx)
    const c = a.convs[0]
    ok('conversa nova: nasce com a primeira mensagem como prévia',
      !!c && msgs.length === 1 && c.previa && c.previa.id === msgs[0].id && c.previa.body === msgs[0].body,
      { status: r && r.status, conv: c })
  }

  // ══ 7. editar e apagar ══════════════════════════════════════════════════
  {
    const acao = carregarHandler('490i whatsapp POST /whatsapp/mensagem/:id/acao')
    const msg = { id: 'wam1', conversation_id: 'c1', message_id: 'wa123', from_me: true, body: '*Judá — Suporte Arara*\ntexto velho', timestamp: new Date().toISOString(), reacoes: [] }
    const montar = (previaId, corpo) => {
      const a = armazem([{ id: 'c1', remote_jid: '5511999990000@s.whatsapp.net', is_group: false, phase: 'novo',
        previa: aux._previaDe(Object.assign({}, msg, { id: previaId })) }])
      const ctx = {
        params: { id: 'wam1' }, query: {}, headers: {}, user: { id: 'u1' }, body: corpo,
        secrets: { get: async () => 'tok' },
        fetch: async () => ({ status: 200, body: '{"ok":true}' }),
        models: {
          WhatsAppConversation: a.api,
          WhatsAppMessage: { findById: async () => ({ ...msg }), findMany: async () => [{ ...msg }], update: async () => ({}) },
          Profile: { findById: async () => ({ id: 'u1', role: 'support', full_name: 'Judá Mendes', active: true }), findMany: async () => [] },
          Sessao: { findById: async () => null },
          SystemSettings: { findMany: async () => [{}], update: async () => ({}) },
        },
        reply: reply(),
      }
      return { a, ctx }
    }
    let t = montar('wam1', { acao: 'editar', message: 'texto novo' })
    let r = await rodar(acao, t.ctx)
    ok('editar a mensagem da prévia: a prévia mostra o texto novo',
      t.a.convs[0].previa.body === '*Judá — Suporte Arara*\ntexto novo' && t.a.convs[0].previa.editada === true,
      { status: r && r.status, previa: t.a.convs[0].previa })
    t = montar('wamOutra', { acao: 'editar', message: 'texto novo' })
    await rodar(acao, t.ctx)
    ok('  editar outra mensagem não mexe na prévia', /texto velho/.test(t.a.convs[0].previa.body), t.a.convs[0].previa)
    t = montar('wam1', { acao: 'apagar' })
    r = await rodar(acao, t.ctx)
    ok('apagar a mensagem da prévia: a prévia fica marcada como apagada', t.a.convs[0].previa.apagada === true,
      { status: r && r.status, previa: t.a.convs[0].previa })
    t = montar('wamOutra', { acao: 'apagar' })
    await rodar(acao, t.ctx)
    ok('  apagar outra mensagem não mexe na prévia', t.a.convs[0].previa.apagada === false, t.a.convs[0].previa)
  }

  // ══ 8. a união manual de duplicatas ═════════════════════════════════════
  {
    const unir = carregarHandler('490f whatsapp POST /whatsapp/manutencao/unir-duplicatas')
    const montar = (previaAlvo, previaSobra) => {
      const a = armazem([
        { id: 'cvT', status: 'open', remote_jid: FONE, updated_at: '2026-02-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z', previa: previaAlvo },
        { id: 'cvS', status: 'open', remote_jid: FONE, updated_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z', previa: previaSobra },
      ])
      const vazio = { findMany: async () => [], update: async () => ({}) }
      const ctx = {
        params: {}, query: {}, headers: {}, user: { id: 'u1' }, body: { simular: false },
        models: {
          Sessao: { findById: async () => null }, Profile: { findById: async () => ({ id: 'u1', role: 'admin' }), findMany: async () => [] },
          WhatsAppConversation: a.api, WhatsAppMessage: vazio, WaConversationEvents: vazio, WaConversationTags: vazio, WaInternalNotes: vazio,
        },
        reply: reply(),
      }
      return { a, ctx }
    }
    let t = montar({ id: 'wT', timestamp: ts(-10) }, { id: 'wS', timestamp: ts(-1) })
    await rodar(unir, t.ctx)
    ok('união manual: a conversa que fica recebe a prévia mais nova', t.a.convs.length === 1 && t.a.convs[0].previa.id === 'wS',
      t.a.convs)
    t = montar({ id: 'wT', timestamp: ts(-1) }, { id: 'wS', timestamp: ts(-10) })
    await rodar(unir, t.ctx)
    ok('  e mantém a própria quando ela é a mais nova', t.a.convs[0].previa.id === 'wT', t.a.convs[0].previa)
  }

  // ══ 9. a rota 518: preencher as conversas que já existem ════════════════
  {
    const { handler: preencher, contexto } = carregarHandlerEContexto('518 whatsapp POST /whatsapp/manutencao/previas')
    Object.defineProperty(contexto, '__araraAgendadorToken', { value: TOKEN, enumerable: false, writable: false, configurable: true })
    const montar = ({ convs, msgs = [], falhaMsgEm = null }) => {
      const a = armazem(convs)
      const leiturasMsg = []
      const ctx = (prova = TOKEN) => ({
        method: 'POST', params: {}, query: {}, body: {}, headers: {}, user: { type: 'agendador' },
        agendadorInterno: prova,
        models: {
          WhatsAppConversation: a.api,
          WhatsAppMessage: {
            findMany: async (f) => {
              leiturasMsg.push(f)
              if (falhaMsgEm && f.conversation_id === falhaMsgEm) throw new Error('banco fora')
              return camadaFindMany(msgs, f)
            },
          },
        },
        reply: reply(),
      })
      return { a, ctx, leiturasMsg }
    }
    const c = (id, status, phase, extra = {}) => Object.assign({ id, status, phase, remote_jid: FONE, created_at: ts(-1000), updated_at: ts(-900) }, extra)
    const msg = (id, conv, min) => ({ id, conversation_id: conv, body: 'msg ' + id, media_data: 'data:x;base64,AAAA', timestamp: ts(min), created_at: ts(min) })

    let t = montar({ convs: [c('a1', 'open', 'novo')] })
    let r = await preencher(t.ctx('outra-prova'))
    ok('preencher: sem a prova de origem, 401', r.status === 401 && t.a.updates.length === 0, r.status)

    // ordem: abertas, resolvidas, arquivadas, outras encerradas
    t = montar({
      convs: [c('x1', 'closed', 'novo'), c('ar1', 'closed', 'arquivada'), c('r1', 'closed', 'resolvido'), c('a1', 'open', 'novo')],
      msgs: [msg('m1', 'a1', -5), msg('m2', 'a1', -3), msg('m3', 'r1', -50)],
    })
    r = await preencher(t.ctx())
    const ordem = t.leiturasMsg.map((f) => f.conversation_id)
    ok('preencher: abertas, depois resolvidas, arquivadas e outras encerradas', ordem.join(',') === 'a1,r1,ar1,x1', ordem)
    ok('  cada busca pede uma mensagem, sem o anexo',
      t.leiturasMsg.every((f) => f.limit === 1 && Array.isArray(f.mascararCampos) && f.mascararCampos.includes('media_data')), t.leiturasMsg)
    const a1 = t.a.convs.find((x) => x.id === 'a1')
    ok('  a prévia é a última mensagem', a1.previa && a1.previa.id === 'm2' && a1.previa.body === 'msg m2', a1.previa)
    ok('  sem o anexo na prévia', a1.previa && !('media_data' in a1.previa), a1.previa)
    const x1 = t.a.convs.find((x) => x.id === 'x1')
    ok('  conversa sem mensagem fica com previa null e a marca', x1.previa === null && !!x1.previa_conferida_em, x1)
    ok('  o updated_at não muda', t.a.convs.every((x) => x.updated_at === ts(-900)), t.a.convs.map((x) => x.updated_at))
    ok('  e a resposta conta o que fez',
      r.body && r.body.data && r.body.data.preenchidas === 2 && r.body.data.sem_mensagem === 2 && r.body.data.restantes === 0, r.body)
    const antes = t.a.updates.length
    await preencher(t.ctx())
    ok('  rodar de novo não refaz nada', t.a.updates.length === antes && t.leiturasMsg.length === 4, { updates: t.a.updates.length, leituras: t.leiturasMsg.length })

    // teto de 30 por vez
    const muitas = []
    for (let i = 0; i < 35; i++) muitas.push(c('k' + i, 'open', 'novo', { created_at: ts(-1000 + i) }))
    t = montar({ convs: muitas })
    r = await preencher(t.ctx())
    ok('preencher: no máximo 30 por chamada', t.leiturasMsg.length === 30 && r.body.data.restantes === 5,
      { leituras: t.leiturasMsg.length, data: r.body && r.body.data })

    // leitura que falha não marca
    t = montar({ convs: [c('a1', 'open', 'novo'), c('a2', 'open', 'novo')], msgs: [msg('m1', 'a2', -1)], falhaMsgEm: 'a1' })
    r = await preencher(t.ctx())
    ok('preencher: leitura que falha não marca a conversa',
      !t.a.convs.find((x) => x.id === 'a1').previa_conferida_em && r.body.data.falhas === 1, t.a.convs)
    ok('  e segue com as outras', t.a.convs.find((x) => x.id === 'a2').previa.id === 'm1', t.a.convs.find((x) => x.id === 'a2'))

    // mensagem chegou entre a leitura e a gravação: a dela ganha
    t = montar({ convs: [c('a1', 'open', 'novo')], msgs: [msg('m1', 'a1', -10)] })
    const findMany = t.a.api.findMany
    t.a.api.findMany = async (f) => {
      const lidas = await findMany(f)
      const viva = t.a.convs.find((x) => x.id === 'a1')
      viva.previa = { id: 'mViva', timestamp: ts(0) }
      viva.previa_conferida_em = ts(0)
      return lidas
    }
    await preencher(t.ctx())
    ok('preencher: prévia gravada por mensagem nova no meio do caminho não é sobrescrita',
      t.a.convs[0].previa.id === 'mViva', t.a.convs[0].previa)
  }

  fim()
})().catch((e) => { console.error('ERRO NO TESTE:', e); process.exit(1) })
