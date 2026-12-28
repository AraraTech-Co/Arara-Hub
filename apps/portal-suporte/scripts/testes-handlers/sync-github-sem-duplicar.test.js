// Sync GitHub → Kanban Dev sem duplicatas.
//
// Reproduz os dois mecanismos que duplicavam cards:
//   1. `findMany({})` da plataforma devolve no máximo 500 registros (created_at DESC),
//      então o índice de idempotência não via cards antigos vinculados a Issues;
//   2. duas syncs concorrentes passavam pela checagem antes de criar.
// Agora a leitura particiona por status, a chave `github_issue_key` é consultada
// por filtro indexado e o banco tem índice único + trava atômica de sync.
//
// Roda com: node sync-github-sem-duplicar.test.js
const { carregarHandler, reply, ok, fim } = require('./_carregar.js')

const TETO = 500

/** Modelo que respeita o teto de 500 e aplica o índice único de github_issue_key. */
function modeloTicket(linhas, { filtroFunciona = true, particaoFalha = false } = {}) {
  const dados = linhas.map((l) => ({ ...l }))
  return {
    dados,
    api: {
      findMany: async (arg = {}) => {
        const chaves = Object.keys(arg || {}).filter((k) => k !== 'limit' && k !== 'offset')
        if (!chaves.length) return dados.slice(0, TETO)
        if (!filtroFunciona) return []
        if (chaves.includes('status') && particaoFalha) throw new Error('filtro por status indisponível')
        return dados
          .filter((l) => chaves.every((k) => String(l[k] ?? '') === String(arg[k])))
          .slice(0, TETO)
      },
      findById: async (id) => dados.find((l) => l.id === id) || null,
      create: async (r) => {
        if (r.github_issue_key && dados.some((l) => l.github_issue_key === r.github_issue_key)) {
          throw new Error('P2002: Unique constraint failed on github_issue_key')
        }
        const row = { id: 'novo_' + (dados.length + 1), ...r }
        dados.push(row)
        return row
      },
      update: async (id, p) => {
        const r = dados.find((x) => x.id === id)
        if (!r) throw new Error('not found')
        Object.assign(r, p)
        return r
      },
      delete: async (id) => {
        const i = dados.findIndex((x) => x.id === id)
        if (i >= 0) dados.splice(i, 1)
        return { ok: true }
      },
    },
  }
}

/** TicketSequence com o índice único da trava `lock:github_sync`. */
function modeloSeq(linhas = []) {
  const dados = linhas.map((l) => ({ ...l }))
  return {
    dados,
    api: {
      findMany: async (arg = {}) => {
        const chaves = Object.keys(arg || {})
        if (!chaves.length) return dados.slice(0, TETO)
        return dados.filter((l) => chaves.every((k) => String(l[k] ?? '') === String(arg[k])))
      },
      create: async (r) => {
        if (r.key === 'lock:github_sync' && dados.some((l) => l.key === 'lock:github_sync')) {
          throw new Error('P2002: Unique constraint failed on key')
        }
        const row = { id: 'seq_' + (dados.length + 1), ...r }
        dados.push(row)
        return row
      },
      update: async (id, p) => {
        const r = dados.find((x) => x.id === id)
        Object.assign(r, p)
        return r
      },
      delete: async (id) => {
        const i = dados.findIndex((x) => x.id === id)
        if (i >= 0) dados.splice(i, 1)
        return { ok: true }
      },
    },
  }
}

const enche = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))

function issuesPorRepo(map) {
  return async (url) => {
    const repo = (String(url).match(/\/repos\/AraraTech-Co\/(\w+)\//) || [])[1]
    const lista = map[repo] || []
    return { status: 200, body: JSON.stringify(lista) }
  }
}

const issue = (num, title = 'Issue ' + num) => ({
  number: num,
  title,
  body: null,
  node_id: 'I_' + num,
  html_url: `https://github.com/AraraTech-Co/SGC/issues/${num}`,
})

function ctxDe(ticket, seq, fetch, extra = {}) {
  return Object.assign({
    params: {}, query: {}, body: {}, headers: {}, user: { id: 'dev1' },
    models: {
      Ticket: ticket.api,
      TicketSequence: seq.api,
      ActivityLog: { create: async (r) => r },
      Profile: { findById: async () => ({ id: 'dev1', role: 'developer' }) },
      Sessao: { findById: async () => null },
    },
    secrets: { get: async () => 'tok' },
    fetch,
    reply: reply(),
  }, extra)
}

;(async () => {
  const sync = carregarHandler('POST /dev/github/sincronizar')
  const produto = carregarHandler('POST /dev/tickets/:id/produto')

  // O card vinculado nasce DEPOIS das 500 — exatamente o que o índice antigo
  // não alcançava (findMany ordena por created_at DESC).
  // 600 chamados de suporte repartidos entre status (nenhuma partição passa de 500),
  // como em produção, com o card Dev vinculado no fim da ordem do banco.
  const base = () => [
    ...enche(240, (i) => ({ id: 'f' + i, status: 'fechado', quadro: 'suporte', ticket_number: 'TCK' + i })),
    ...enche(240, (i) => ({ id: 'r' + i, status: 'resolvido', quadro: 'suporte', ticket_number: 'TCKR' + i })),
    ...enche(120, (i) => ({ id: 'n' + i, status: 'novos_chamados', quadro: 'suporte', ticket_number: 'TCKN' + i })),
    {
      id: 'card_antigo', status: 'no_status', quadro: 'dev',
      dev_ticket_number: 'DEV-00001', ticket_number: 'DEV-00001',
      github_repo: 'SGC', github_issue_number: 42, github_issue_key: 'SGC#42',
    },
  ]

  // ── 1. Issue antiga fora das 500 não duplica; Issue nova é criada ──────────
  const m1 = modeloTicket(base())
  const s1 = modeloSeq()
  let r = await sync(ctxDe(m1, s1, issuesPorRepo({
    SGC: [issue(42)], PDV: [issue(77)], SGI: [],
  })))
  const chaves1 = m1.dados.filter((t) => t.github_issue_key).map((t) => t.github_issue_key)
  ok('sync não duplica Issue antiga fora das 500',
    r.body?.data?.created === 1 && chaves1.filter((c) => c === 'SGC#42').length === 1,
    { created: r.body?.data?.created, chaves: chaves1 })
  ok('sync cria Issue nova com github_issue_key', chaves1.includes('PDV#77'), chaves1)
  ok('sync libera a trava ao terminar',
    s1.dados.filter((l) => l.key === 'lock:github_sync').length === 0, s1.dados)

  // ── 2. Card legado SEM github_issue_key também não duplica ─────────────────
  const legado = base().map((t) => t.id === 'card_antigo' ? { ...t, github_issue_key: undefined } : t)
  const m2 = modeloTicket(legado)
  r = await sync(ctxDe(m2, modeloSeq(), issuesPorRepo({ SGC: [issue(42)], PDV: [], SGI: [] })))
  ok('sync enxerga card legado sem github_issue_key além das 500',
    r.body?.data?.created === 0 && r.body?.data?.skipped === 1,
    r.body?.data)

  // ── 3. Repetir sync / conflito do índice único não cria duplicata ──────────
  const m3 = modeloTicket(base())
  const fetch3 = issuesPorRepo({ SGC: [issue(42), issue(99)], PDV: [], SGI: [] })
  await sync(ctxDe(m3, modeloSeq(), fetch3))
  const antes = m3.dados.length
  r = await sync(ctxDe(m3, modeloSeq(), fetch3))
  ok('segunda sync não cria nada',
    r.body?.data?.created === 0 && r.body?.data?.skipped === 2 && m3.dados.length === antes,
    r.body?.data)

  // Conflito de índice (simula duas syncs em corrida: o filtro não viu o card,
  // mas o banco recusou a segunda gravação pela chave única).
  const m3b = modeloTicket(base().concat([{
    id: 'card_99', status: 'no_status', quadro: 'dev',
    github_repo: 'SGC', github_issue_number: 99, github_issue_key: 'SGC#99',
  }]))
  // Filtro de chave desligado: a checagem rápida não acha SGC#99, o create bate no índice.
  m3b.api.findMany = async (arg = {}) => {
    const chaves = Object.keys(arg || {})
    if (!chaves.length) return m3b.dados.slice(0, TETO)
    if (chaves.includes('status') && !arg.status) return m3b.dados.slice(0, TETO)
    if (chaves.includes('github_issue_key')) return []
    return m3b.dados.filter((l) => chaves.every((k) => String(l[k] ?? '') === String(arg[k])))
  }
  r = await sync(ctxDe(m3b, modeloSeq(), issuesPorRepo({ SGC: [issue(42), issue(99)], PDV: [], SGI: [] })))
  ok('conflito do índice único conta como skipped, não como erro',
    r.body?.data?.errors === undefined && m3b.dados.filter((t) => t.github_issue_key === 'SGC#99').length === 1,
    r.body?.data)

  // ── 4. Trava concorrente devolve 409 e não cria cards ──────────────────────
  const m4 = modeloTicket(base())
  const seq4 = modeloSeq([{ id: 'lock1', key: 'lock:github_sync', expira_em: new Date(Date.now() + 60000).toISOString() }])
  const antes4 = m4.dados.length
  r = await sync(ctxDe(m4, seq4, issuesPorRepo({ SGC: [issue(42), issue(555)], PDV: [], SGI: [] })))
  ok('segunda sync concorrente recebe 409 e não cria',
    r.status === 409 && m4.dados.length === antes4, { status: r.status, body: r.body })

  // Trava expirada é recuperada e liberada no fim.
  const seq4b = modeloSeq([{ id: 'lock_velho', key: 'lock:github_sync', expira_em: '2020-01-01T00:00:00Z' }])
  r = await sync(ctxDe(modeloTicket(base()), seq4b, issuesPorRepo({ SGC: [issue(42)], PDV: [], SGI: [] })))
  ok('trava expirada é recuperada e liberada',
    r.status === 200 && seq4b.dados.filter((l) => l.key === 'lock:github_sync').length === 0,
    { status: r.status, locks: seq4b.dados })

  // ── 5. Índice incompleto falha fechado (nunca cria duplicata) ──────────────
  const m5 = modeloTicket(base(), { particaoFalha: true })
  const antes5 = m5.dados.length
  r = await sync(ctxDe(m5, modeloSeq(), issuesPorRepo({ SGC: [issue(42), issue(777)], PDV: [], SGI: [] })))
  ok('leitura incompleta aborta sem criar card',
    r.status === 500 && m5.dados.length === antes5, { status: r.status, body: r.body })

  // ── 6. Trocar produto recalcula (ou limpa) github_issue_key ────────────────
  const m6 = modeloTicket([{
    id: 'c1', quadro: 'dev', product: 'SGC', github_repo: 'SGC',
    github_issue_number: 10, github_issue_key: 'SGC#10',
  }])
  const ctx6 = () => ({
    params: { id: 'c1' }, query: {}, headers: {}, user: { id: 'dev1' },
    models: {
      Ticket: m6.api,
      ActivityLog: { create: async (x) => x },
      Profile: { findById: async () => ({ id: 'dev1', role: 'developer' }) },
      Sessao: { findById: async () => null },
    },
    reply: reply(),
  })
  await produto(Object.assign(ctx6(), { body: { product: 'PDV' } }))
  ok('produto PDV recalcula github_issue_key', m6.dados[0].github_issue_key === 'PDV#10', m6.dados[0])
  await produto(Object.assign(ctx6(), { body: { product: 'Geral' } }))
  ok('produto Geral limpa github_issue_key', m6.dados[0].github_issue_key === null, m6.dados[0])

  fim()
})().catch((e) => { console.error('ERRO NO TESTE:', e); process.exit(1) })
