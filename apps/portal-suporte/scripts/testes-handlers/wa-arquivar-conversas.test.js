// Conversas encerradas há mais de 7 dias: arquivadas pelo relógio e fora da
// leitura da inbox (scripts/wa-arquivar-conversas.py, 28/11/2026).
// Roda com: node wa-arquivar-conversas.test.js
const { carregarHandler, carregarHandlerEContexto, reply, ok, fim } = require('./_carregar.js')

const DIA = 24 * 3600_000
const AGORA = Date.now()
const haDias = (d) => new Date(AGORA - d * DIA).toISOString()
const TOKEN = 'c'.repeat(64)

/**
 * O model como a camada o entrega (lib/models.ts): igualdade exata em cada
 * campo, `limit`/`offset` paginam, teto de 500 por chamada, do mais novo para
 * o mais velho por `created_at`. `update` junta os campos ao registro.
 */
function modelo(linhas, { falhaEm = null, consultas = [], updates = [] } = {}) {
  const META = new Set(['limit', 'offset', 'mascararCampos'])
  return {
    findMany: async (arg = {}) => {
      consultas.push(arg)
      if (falhaEm && falhaEm(arg)) throw new Error('leitura falhou')
      const campos = Object.keys(arg).filter((k) => !META.has(k))
      const casam = linhas
        .filter((l) => campos.every((k) => l[k] === arg[k]))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      const offset = Number(arg.offset || 0)
      const limit = Math.min(Number(arg.limit || 500), 500)
      return casam.slice(offset, offset + limit).map((l) => ({ ...l }))
    },
    findById: async (id) => linhas.find((l) => l.id === id) || null,
    update: async (id, dados) => {
      updates.push({ id, dados })
      const l = linhas.find((x) => x.id === id)
      if (!l) throw new Error('não achou ' + id)
      Object.assign(l, dados)
      return { ...l }
    },
  }
}

let seq = 0
function conversa(extra) {
  seq++
  return Object.assign({
    id: 'c' + seq,
    remote_jid: '55199' + String(seq).padStart(6, '0') + '@s.whatsapp.net',
    contact_name: 'Cliente ' + seq,
    created_at: haDias(60 - seq / 1000),
  }, extra)
}

// ══ A rota de arquivamento ═══════════════════════════════════════════════
const { handler: arquivar, contexto: ctxVm } =
  carregarHandlerEContexto('517 whatsapp POST /whatsapp/manutencao/arquivar')
Object.defineProperty(ctxVm, '__araraAgendadorToken', {
  value: TOKEN, enumerable: false, writable: false, configurable: true,
})

function ctxArquivar(Conv, prova = TOKEN) {
  return {
    method: 'POST', params: {}, query: {}, body: {}, headers: {},
    user: { type: 'agendador' },
    agendadorInterno: prova,
    models: { WhatsAppConversation: Conv },
    reply: reply(),
  }
}

// ══ A lista ═════════════════════════════════════════════════════════════
const lista = (ctx) => carregarHandler('432 whatsapp GET /whatsapp')(ctx)
function ctxLista(Conv, query = {}) {
  const vazio = { findMany: async () => [], findById: async () => null }
  return {
    params: {}, query, body: {}, headers: {},
    user: { id: 'u1' },
    models: {
      Sessao: { findById: async () => null },
      Profile: { findById: async () => ({ id: 'u1', role: 'admin' }), findMany: async () => [] },
      WhatsAppConversation: Conv,
      WhatsAppMessage: vazio,
      SystemSettings: vazio,
      WaDepartment: vazio, Company: vazio, CompanyContact: vazio,
      Ticket: vazio, WaCloseReason: vazio, WaTag: vazio,
      WaConversationTag: vazio, WaConversationEvents: vazio,
    },
    reply: reply(),
  }
}

;(async () => {
  // ── 1. a prova de origem ──────────────────────────────────────────────
  {
    const linhas = [conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(30), updated_at: haDias(30) })]
    const updates = []
    let r = await arquivar(ctxArquivar(modelo(linhas, { updates }), null))
    ok('sem a prova de origem: 401', r.status === 401, r)
    r = await arquivar(ctxArquivar(modelo(linhas, { updates }), 'd'.repeat(64)))
    ok('  com token errado: 401', r.status === 401, r)
    ok('  e nada foi arquivado', updates.length === 0, updates)
  }

  // ── 2. quem arquiva e quem fica ───────────────────────────────────────
  {
    const velha = conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(8), updated_at: haDias(8) })
    const recente = conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(6), updated_at: haDias(6) })
    // Aberta parada há um mês, inclusive marcada como resolvida: nunca arquiva.
    const abertaParada = conversa({ status: 'open', phase: 'resolvido', updated_at: haDias(30) })
    const abertaNovo = conversa({ status: 'open', phase: 'novo', updated_at: haDias(30) })
    const semData = conversa({ status: 'closed', phase: 'resolvido' })
    // Encerrada em outra fase (há `closed` na fase `novo` em produção).
    const fechadaNovo = conversa({ status: 'closed', phase: 'novo', updated_at: haDias(10) })
    // O relógio é o da reabertura: `resolved_at` antes de `updated_at`.
    const resolvidaHaTempo = conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(9), updated_at: haDias(1) })
    const jaArquivada = conversa({ status: 'closed', phase: 'arquivada', resolved_at: haDias(40), arquivada_em: haDias(30) })
    const linhas = [velha, recente, abertaParada, abertaNovo, semData, fechadaNovo, resolvidaHaTempo, jaArquivada]
    const antes = JSON.parse(JSON.stringify(linhas))
    const updates = []
    const r = await arquivar(ctxArquivar(modelo(linhas, { updates })))
    const ids = updates.map((u) => u.id).sort()
    ok('responde 200', r.status === 200, r)
    ok('arquiva a encerrada há 8 dias, a de outra fase e a resolvida há 9 dias',
      JSON.stringify(ids) === JSON.stringify([velha.id, fechadaNovo.id, resolvidaHaTempo.id].sort()), ids)
    ok('  e não a de 6 dias, a aberta, a sem data e a já arquivada',
      ![recente.id, abertaParada.id, abertaNovo.id, semData.id, jaArquivada.id].some((id) => ids.includes(id)), ids)
    ok('  a contagem diz o que fez', r.body.data.arquivadas === 3 && r.body.data.restantes === 0, r.body.data)
    const u = updates.find((x) => x.id === fechadaNovo.id)
    ok('arquivar = fase `arquivada`, com a data e a fase de antes',
      u && u.dados.phase === 'arquivada' && !!u.dados.arquivada_em && u.dados.fase_antes_de_arquivar === 'novo', u)
    ok('  o status continua `closed`', updates.every((x) => !('status' in x.dados)), updates)
    ok('  e `updated_at` não é tocado (é o relógio e a ordem da lista)',
      updates.every((x) => !('updated_at' in x.dados) && !('updatedAt' in x.dados)), updates)
    const intactas = linhas.filter((l) => !ids.includes(l.id))
    ok('  as outras ficam byte a byte como estavam',
      JSON.stringify(intactas) === JSON.stringify(antes.filter((l) => !ids.includes(l.id))), intactas)

    const updates2 = []
    const r2 = await arquivar(ctxArquivar(modelo(linhas, { updates: updates2 })))
    ok('rodar de novo não faz nada', updates2.length === 0 && r2.body.data.arquivadas === 0, r2.body.data)
  }

  // ── 3. teto por chamada, a mais antiga primeiro ───────────────────────
  {
    const linhas = []
    for (let i = 0; i < 130; i++) {
      linhas.push(conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(10 + i), updated_at: haDias(10 + i) }))
    }
    const updates = []
    const r = await arquivar(ctxArquivar(modelo(linhas, { updates })))
    ok('no máximo 100 por chamada', updates.length === 100 && r.body.data.restantes === 30, r.body.data)
    const maisNovaArquivada = Math.max(...updates.map((u) => Date.parse(linhas.find((l) => l.id === u.id).resolved_at)))
    const maisVelhaQueFicou = Math.min(...linhas.filter((l) => l.phase === 'resolvido').map((l) => Date.parse(l.resolved_at)))
    ok('  as mais antigas primeiro', maisNovaArquivada < maisVelhaQueFicou, { maisNovaArquivada, maisVelhaQueFicou })
    const r2 = await arquivar(ctxArquivar(modelo(linhas)))
    ok('  e a chamada seguinte termina o resto', r2.body.data.arquivadas === 30 && r2.body.data.restantes === 0, r2.body.data)
  }

  // ── 4. as resolvidas são lidas por páginas ────────────────────────────
  {
    const linhas = []
    for (let i = 0; i < 620; i++) {
      // As 600 mais novas estão dentro do prazo; as 20 mais velhas, fora.
      const dias = i < 600 ? 1 : 20
      linhas.push(conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(dias), updated_at: haDias(dias), created_at: haDias(i) }))
    }
    const r = await arquivar(ctxArquivar(modelo(linhas)))
    ok('acha a encerrada além da primeira página de 500', r.body.data.arquivadas === 20, r.body.data)
  }

  // ── 5. leitura que falha não derruba a outra ──────────────────────────
  {
    const resolvida = conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(20), updated_at: haDias(20) })
    const fechadaNovo = conversa({ status: 'closed', phase: 'novo', updated_at: haDias(20) })
    const updates = []
    let r
    try {
      r = await arquivar(ctxArquivar(modelo([resolvida, fechadaNovo], {
        updates, falhaEm: (arg) => arg.phase === 'resolvido',
      })))
    } catch (e) { r = { erro: String(e) } }
    const d = (r && r.body && r.body.data) || {}
    ok('leitura das resolvidas falhou: diz, e arquiva pela outra',
      d.falhas_de_leitura === 1 && d.arquivadas === 2, r)
  }

  // ══ A lista ════════════════════════════════════════════════════════════
  {
    const aberta = conversa({ status: 'open', phase: 'em_atendimento', updated_at: haDias(0.1) })
    const abertaVelha = conversa({ status: 'open', phase: 'novo', updated_at: haDias(40) })
    const resolvidaRecente = conversa({ status: 'closed', phase: 'resolvido', resolved_at: haDias(2), updated_at: haDias(2) })
    const arquivada = conversa({ status: 'closed', phase: 'arquivada', resolved_at: haDias(30), updated_at: haDias(30) })
    const linhas = [aberta, abertaVelha, resolvidaRecente, arquivada]

    let consultas = []
    let r = await lista(ctxLista(modelo(linhas, { consultas })))
    let ids = (r.body.data || []).map((c) => c.id)
    ok('lista: abertas e resolvidas vêm', [aberta.id, abertaVelha.id, resolvidaRecente.id].every((id) => ids.includes(id)), ids)
    ok('  a arquivada não', !ids.includes(arquivada.id), ids)
    const leiturasDeConversa = consultas
    ok('  sem a varredura inteira das conversas',
      !leiturasDeConversa.some((a) => Object.keys(a).filter((k) => k !== 'mascararCampos').length === 0), leiturasDeConversa)
    ok('  e sem ler as encerradas', !leiturasDeConversa.some((a) => a.status === 'closed'), leiturasDeConversa)
    ok('  só duas leituras de conversa', leiturasDeConversa.length === 2, leiturasDeConversa)

    consultas = []
    r = await lista(ctxLista(modelo(linhas, { consultas }), { arquivadas: '1' }))
    ids = (r.body.data || []).map((c) => c.id)
    ok('com ?arquivadas=1 a arquivada vem', ids.includes(arquivada.id), ids)
    ok('  junto com as outras, sem duplicar',
      ids.length === 4 && new Set(ids).size === 4, ids)

    // As encerradas com ?arquivadas=1 são lidas por páginas.
    const muitas = [aberta]
    for (let i = 0; i < 700; i++) {
      muitas.push(conversa({ status: 'closed', phase: 'arquivada', updated_at: haDias(20), created_at: haDias(20 + i / 100) }))
    }
    r = await lista(ctxLista(modelo(muitas), { arquivadas: '1' }))
    ok('  além de 500 encerradas, por páginas', (r.body.data || []).length === 701, (r.body.data || []).length)

    r = await lista(ctxLista(modelo(linhas), { arquivadas: 'sim' }))
    ids = (r.body.data || []).map((c) => c.id)
    ok('  só "1" liga: outro valor não traz as arquivadas', !ids.includes(arquivada.id), ids)
  }

  // ══ Métricas e análise ════════════════════════════════════════════════
  {
    const metricas = (ctx) => carregarHandler('whatsapp GET /whatsapp/metrics')(ctx)
    const aberta = conversa({ status: 'open', phase: 'novo', updated_at: haDias(0.1), unread_count: 1 })
    const fechada = conversa({ status: 'closed', phase: 'resolvido', updated_at: haDias(1) })
    let consultas = []
    let r = await metricas(ctxLista(modelo([aberta, fechada], { consultas })))
    ok('métricas: lê só as abertas', consultas.length > 0 && consultas.every((a) => a.status === 'open'), consultas)
    ok('  e conta como antes', r.body.data.open === 1 && r.body.data.naoLidas === 1, r.body.data)
    ok('  com a marca de parcial na resposta', r.body.data.parcial === false, r.body.data)

    // Sem nenhuma aberta, lista vazia é a resposta certa: nada de varredura.
    consultas = []
    r = await metricas(ctxLista(modelo([fechada], { consultas })))
    ok('  sem nenhuma aberta, não cai na varredura inteira',
      !consultas.some((a) => Object.keys(a).length === 0), consultas)
    ok('  e responde zero', r.body.data.open === 0, r.body.data)

    // Leitura que falha ainda cai na reserva, como antes.
    consultas = []
    await metricas(ctxLista(modelo([aberta], { consultas, falhaEm: (a) => a.status === 'open' })))
    ok('  leitura que falha ainda cai na varredura de reserva',
      consultas.some((a) => Object.keys(a).length === 0), consultas)

    const analise = (ctx) => carregarHandler('whatsapp GET /whatsapp/analytics')(ctx)
    const quinhentas = []
    for (let i = 0; i < 500; i++) quinhentas.push(conversa({ status: 'closed', phase: 'resolvido', updated_at: haDias(1) }))
    r = await analise(ctxLista(modelo(quinhentas)))
    ok('análise: 500 encerradas exatas dizem parcial', r.body.data.parcial === true, r.body.data && r.body.data.parcial)
    r = await analise(ctxLista(modelo(quinhentas.slice(0, 10))))
    ok('  e 10 não', r.body.data.parcial === false, r.body.data && r.body.data.parcial)
    const arquivadas = [1, 2, 3].map(() => conversa({ status: 'closed', phase: 'arquivada', resolved_at: haDias(30), updated_at: haDias(30) }))
    r = await analise(ctxLista(modelo(arquivadas.concat([conversa({ status: 'open', phase: 'novo', updated_at: haDias(0.1) })]))))
    ok('  a arquivada continua contada como encerrada (o status segue `closed`)',
      r.body.data.totals.conversas_encerradas === 3 && r.body.data.totals.conversas_abertas === 1, r.body.data.totals)
  }

  fim()
})()
