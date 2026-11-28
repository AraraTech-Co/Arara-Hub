// Entrada do WhatsApp (485): primeiro só as conversas abertas
// (scripts/wa-entrada-abertas-primeiro.py, 28/11/2026).
//
// Cada mensagem que chegava lia TODAS as conversas, por páginas, para achar a
// do cliente. Agora lê primeiro só as abertas. Achando ali a conversa do
// cliente, segue com ela; não achando, ou se a leitura falhar, faz a leitura
// completa de antes, que decide reabrir ou criar.
//
// O que este teste fixa (handler executado, camada emulada por _camada.js):
//  - cliente com conversa aberta: a mensagem cai nela e NENHUMA leitura sem o
//    filtro de abertas acontece, mesmo com 600 encerradas na tabela, além da
//    primeira página das abertas, e quando a conversa só é achada pelo LID;
//  - sem aberta, a leitura completa reabre a encerrada de ontem, inclusive a
//    que foi movida no quadro para outra fase sem reabrir;
//  - sem conversa nenhuma, cria uma só;
//  - leitura das abertas que falha cai na leitura completa, sem duplicar;
//  - a duplicata pelo LID continua sendo unida no caminho das abertas.
//
// Roda com: node entrada-abertas-primeiro.test.js
const { carregarHandler, reply, ok, fim } = require('./_carregar.js')
const { camadaFindMany } = require('./_camada.js')

const entrada = carregarHandler('485 whatsapp POST /whatsapp/inbound')

const SEGREDO = 'segredo-da-rota'
const FONE = '5519999990001@s.whatsapp.net'
const LID = '123456789012345'
const DIA = 24 * 60 * 60 * 1000
const quando = (ms) => new Date(Date.parse('2026-01-01T00:00:00Z') + ms).toISOString()

/** As conversas entram em ORDEM DE CRIAÇÃO, que é o que `camadaFindMany` espera. */
function mundo({ convs, falhaAbertas = false }) {
  const msgs = []
  const w = { convs, msgs, criadas: [], leituras: [], apagadas: [], eventos: [] }
  const vazio = { findMany: async () => [], findById: async () => null, update: async () => ({}) }
  w.models = {
    WhatsAppConversation: {
      findById: async (id) => { const c = convs.find((x) => x.id === id); return c ? { ...c } : null },
      findMany: async (a) => {
        w.leituras.push(JSON.parse(JSON.stringify(a || {})))
        if (falhaAbertas && a && a.status === 'open') throw new Error('falha de leitura')
        return camadaFindMany(convs, a)
      },
      create: async (c) => { w.criadas.push(c); convs.push({ ...c }); return c },
      update: async (id, p) => { const c = convs.find((x) => x.id === id); if (c) Object.assign(c, p); return { ...c } },
      delete: async (id) => {
        w.apagadas.push(id)
        const i = convs.findIndex((x) => x.id === id)
        if (i >= 0) convs.splice(i, 1)
        return {}
      },
    },
    WhatsAppMessage: {
      findMany: async (a) => camadaFindMany(msgs, a),
      findById: async (id) => msgs.find((m) => m.id === id) || null,
      create: async (m) => { msgs.push({ ...m }); return m },
      update: async (id, p) => { Object.assign(msgs.find((m) => m.id === id) || {}, p); return {} },
    },
    WaConversationEvents: {
      findMany: async (a) => camadaFindMany(w.eventos, a),
      findById: async () => null,
      create: async (e) => { w.eventos.push({ ...e }); return e },
      update: async () => ({}),
    },
    Profile: { findById: async () => ({ id: 'u9', role: 'support' }), findMany: async () => [] },
    WaAgentProfiles: vazio,
    Sessao: { findById: async () => null },
    SystemSettings: { findMany: async () => [{ id: 's1', waMenuEnabled: false, waAutoAssignEnabled: false }], update: async () => ({}) },
    PushInscricao: vazio,
    PushNaFila: { create: async (x) => x },
    SupportSchedule: vazio, WaFlows: vazio, Company: vazio, CompanyContact: vazio, Contact: vazio,
    Ticket: vazio, Unit: vazio, ClientUser: vazio, WaConta: vazio, WaTags: vazio,
    WaConversationTags: vazio, WaInternalNotes: vazio,
  }
  w.ctx = (corpo = {}) => ({
    params: {}, headers: {},
    query: { token: SEGREDO },
    body: Object.assign({ phone: FONE, message: 'oi, sou eu', name: 'Cliente', message_id: 'WA_' + Math.random() }, corpo),
    models: w.models,
    secrets: { get: async (n) => (n === 'avisa_webhook_secret' ? SEGREDO : 'tok') },
    fetch: async () => ({ status: 200, body: '{}' }),
    notify: async () => ({}),
    reply: reply(),
  })
  return w
}

/** O cliente, a conversa mais VELHA da tabela. */
const alvo = (campos = {}) => Object.assign({
  id: 'alvo', status: 'open', phase: 'novo', remote_jid: FONE, remote_lid: null,
  ticket_id: 'tck_1', created_at: quando(0), updated_at: quando(0),
}, campos)

/** Conversas de outros clientes, mais novas que a do alvo. */
function outras(n, campos = {}) {
  const lista = []
  for (let i = 0; i < n; i++) {
    lista.push(Object.assign({
      id: 'outra_' + i, status: 'open', phase: 'novo',
      remote_jid: '5531900' + String(i).padStart(6, '0') + '@s.whatsapp.net', remote_lid: null,
      created_at: quando(DIA + i * 1000), updated_at: quando(DIA + i * 1000),
    }, campos))
  }
  return lista
}

const folga = () => new Promise((r) => setTimeout(r, 25))
const naConversa = (w, id) => w.msgs.filter((m) => String(m.conversation_id || m.conversationId) === id).length
const semFiltro = (w) => w.leituras.filter((a) => a.status !== 'open').length

async function roda(w, corpo) {
  let r
  try { r = await entrada(w.ctx(corpo)) } catch (e) { r = { status: 'exceção: ' + e.message } }
  await folga()
  return r
}

;(async () => {
  // ══ aberta entre 600 encerradas: só as abertas são lidas ═══════════════
  {
    const w = mundo({ convs: [alvo()].concat(outras(600, { status: 'closed', phase: 'arquivada' })) })
    await roda(w)
    ok('cliente com conversa aberta: a mensagem cai nela', naConversa(w, 'alvo') === 1, naConversa(w, 'alvo'))
    ok('  sem criar conversa', w.criadas.length === 0, w.criadas.length)
    ok('  e sem ler as encerradas', semFiltro(w) === 0 && w.leituras.length > 0, w.leituras)
  }

  // ══ aberta além da primeira página das abertas ═════════════════════════
  {
    const w = mundo({ convs: [alvo()].concat(outras(519)) })
    await roda(w)
    ok('aberta além das 500 abertas mais novas: a mensagem cai nela', naConversa(w, 'alvo') === 1, naConversa(w, 'alvo'))
    const ab = w.leituras.filter((a) => a.status === 'open')
    ok('  lida pela segunda página das abertas, sem a leitura completa',
      semFiltro(w) === 0 && ab.length >= 2 && ab[0].offset === 0 && ab[1].offset === 500 && ab[0].limit === 500,
      w.leituras.slice(0, 3))
    ok('  sem criar conversa', w.criadas.length === 0, w.criadas.length)
  }

  // ══ aberta achada só pelo LID ══════════════════════════════════════════
  {
    const w = mundo({ convs: [alvo({ remote_jid: LID + '@lid' })].concat(outras(3, { status: 'closed', phase: 'resolvido' })) })
    await roda(w, { lid: LID })
    ok('aberta só pelo LID: a mensagem cai nela, sem a leitura completa',
      naConversa(w, 'alvo') === 1 && semFiltro(w) === 0 && w.criadas.length === 0,
      { msgs: naConversa(w, 'alvo'), semFiltro: semFiltro(w), criadas: w.criadas.length })
  }

  // ══ sem aberta: a leitura completa reabre a encerrada de ontem ═════════
  {
    const ontem = new Date(Date.now() - DIA).toISOString()
    const w = mundo({ convs: [alvo({ status: 'closed', phase: 'resolvido', resolved_at: ontem, updated_at: ontem })].concat(outras(3)) })
    await roda(w)
    const a = w.convs.find((c) => c.id === 'alvo')
    ok('sem aberta: reabre a encerrada de ontem', a && a.status === 'open' && naConversa(w, 'alvo') === 1, a && a.status)
    ok('  pela leitura completa', semFiltro(w) > 0, w.leituras)
    ok('  sem criar conversa', w.criadas.length === 0, w.criadas.length)
  }
  {
    const ontem = new Date(Date.now() - DIA).toISOString()
    const w = mundo({ convs: [alvo({ status: 'closed', phase: 'novo', resolved_at: ontem, updated_at: ontem })].concat(outras(3)) })
    await roda(w)
    const a = w.convs.find((c) => c.id === 'alvo')
    ok('encerrada movida no quadro para outra fase: também reabre',
      a && a.status === 'open' && naConversa(w, 'alvo') === 1 && w.criadas.length === 0,
      { status: a && a.status, criadas: w.criadas.length })
  }

  // ══ sem conversa nenhuma: cria uma ═════════════════════════════════════
  {
    const w = mundo({ convs: outras(5) })
    await roda(w)
    ok('cliente sem conversa: cria uma só', w.criadas.length === 1, w.criadas.length)
    ok('  depois da leitura completa', semFiltro(w) > 0, w.leituras)
  }

  // ══ leitura das abertas que falha ══════════════════════════════════════
  {
    const w = mundo({ convs: [alvo()].concat(outras(3, { status: 'closed', phase: 'resolvido' })), falhaAbertas: true })
    const r = await roda(w)
    ok('leitura das abertas falha: a mensagem cai na conversa aberta pela leitura completa',
      naConversa(w, 'alvo') === 1 && w.criadas.length === 0 && semFiltro(w) > 0,
      { status: r && r.status, msgs: naConversa(w, 'alvo'), criadas: w.criadas.length })
  }

  // ══ duplicata pelo LID, unida no caminho das abertas ═══════════════════
  {
    const dup = { id: 'dup', status: 'open', phase: 'novo', remote_jid: LID + '@lid', remote_lid: LID, created_at: quando(500), updated_at: quando(500) }
    const w = mundo({ convs: [alvo(), dup] })
    await roda(w, { lid: LID })
    ok('duplicata pelo LID: a mensagem cai na do telefone', naConversa(w, 'alvo') === 1, naConversa(w, 'alvo'))
    ok('  e a duplicata é unida a ela', w.apagadas.join(',') === 'dup', w.apagadas)
    ok('  sem a leitura completa', semFiltro(w) === 0, w.leituras)
  }

  fim()
})().catch((e) => { console.error('ERRO NO TESTE:', e); process.exit(1) })
