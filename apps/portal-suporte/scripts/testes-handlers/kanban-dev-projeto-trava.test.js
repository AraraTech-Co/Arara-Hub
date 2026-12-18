// Card Dev pendurado em projeto: Backlog só sai depois do Roadmap, e
// dependência aberta trava o movimento. A regra mora no servidor.
//
// Roda com: node kanban-dev-projeto-trava.test.js
const { carregarHandler, reply, ok, fim } = require('./_carregar.js')
const { camadaFindMany } = require('./_camada.js')
const { registrarTS, importarTela } = require('./_tela.js')

registrarTS()

const MOVER = '393 tickets POST /dev/tickets/:id/mover'
const PLANEJAR = '296 projetos PATCH /projetos/:id/cards/:tid'
const PENDURAR = '300 projetos POST /projetos/:id/cards'

function card(o) {
  return Object.assign({
    ticket_number: 'DEV-' + o.id, quadro: 'dev', status: 'no_status',
    title: 'Card ' + o.id, description: 'o que fazer', updated_at: '2026-12-01T00:00:00.000Z',
  }, o)
}

function modelo(linhas, reg, nome) {
  return {
    findById: async (id) => linhas.find((l) => String(l.id) === String(id)) || null,
    findMany: async (f) => camadaFindMany(linhas, f),
    update: async (id, d) => {
      reg.update.push({ modelo: nome, id: String(id), dados: d })
      const i = linhas.findIndex((l) => String(l.id) === String(id))
      if (i >= 0) linhas[i] = Object.assign({}, linhas[i], d)
      return linhas[i]
    },
    create: async (d) => d,
  }
}

function montarMover({ cards, deps, id, body }) {
  const linhas = cards.slice()
  const reg = { update: [] }
  return {
    reg, linhas,
    ctx: {
      headers: {}, user: { id: 'u1' }, params: { id }, query: {},
      body: body || {}, reply: reply(),
      models: {
        Profile: { findById: async () => ({ id: 'u1', role: 'developer', full_name: 'Quem move', feature_grants: [] }) },
        Sessao: { findById: async () => null },
        Ticket: modelo(linhas, reg, 'Ticket'),
        CardDependencia: modelo((deps || []).slice(), reg, 'CardDependencia'),
        ActivityLog: { create: async (d) => d },
        TicketMessage: { create: async () => ({}) },
      },
    },
  }
}

async function mover(cenario) {
  const h = carregarHandler(MOVER)
  const m = montarMover(cenario)
  let r
  try { r = await h(m.ctx) } catch (e) { r = { status: 'estouro: ' + e.message } }
  const doCard = m.reg.update.filter((u) => u.id === String(cenario.id))
  return { status: r.status, body: r.body || {}, gravou: doCard.length > 0, patch: (doCard[0] || {}).dados || {} }
}

function montarProjeto({ tickets, id, tid, body, perfil }) {
  const linhas = tickets.slice()
  const reg = { update: [] }
  return {
    reg, linhas,
    ctx: {
      headers: {}, user: { id: 'u1' }, params: { id: id || 'p1', tid }, query: {},
      body: body || {}, reply: reply(),
      models: {
        Profile: { findById: async () => Object.assign({ id: 'u1', role: 'admin', feature_grants: ['planejamento'] }, perfil || {}) },
        Sessao: { findById: async () => null },
        Projeto: { findById: async () => ({ id: 'p1', nome: 'Projeto 1' }) },
        Ticket: modelo(linhas, reg, 'Ticket'),
        ProjetoFase: modelo([], reg, 'ProjetoFase'),
        ActivityLog: { create: async (d) => d },
      },
    },
  }
}

;(async () => {
  const estimado = {
    projeto_id: 'p1', inicio_planejado: '2026-12-01', previsao_entrega: '2026-12-10',
  }

  {
    const r = await mover({
      id: 'c1', body: { status: 'backlog' },
      cards: [card({ id: 'c1', projeto_id: 'p1' })],
    })
    ok('projeto-sem-estimativa-nao-sai-do-backlog', r.status === 409 && !r.gravou, r)
  }
  {
    const r = await mover({
      id: 'c1', body: { status: 'em_desenvolvimento' },
      cards: [card({ id: 'c1', projeto_id: 'p1' })],
    })
    ok('projeto-sem-estimativa-nao-salta-coluna', r.status === 409 && !r.gravou, r)
  }
  {
    const r = await mover({
      id: 'c1', body: { status: 'descartado', motivo: 'não vale' },
      cards: [card({ id: 'c1', projeto_id: 'p1' })],
    })
    ok('projeto-sem-estimativa-ainda-descarta', r.status === 200 && r.patch.status === 'descartado', r)
  }
  {
    const r = await mover({
      id: 'c1', body: { status: 'backlog' },
      cards: [card({ id: 'c1', ...estimado })],
    })
    ok('projeto-estimado-sai-do-backlog', r.status === 200 && r.patch.status === 'backlog', r)
  }
  {
    const r = await mover({
      id: 'c1', body: { status: 'backlog' },
      cards: [card({ id: 'c1' })],
    })
    ok('card-sem-projeto-sai-do-backlog-sem-roadmap', r.status === 200 && r.patch.status === 'backlog', r)
  }
  {
    const r = await mover({
      id: 'c2', body: { status: 'em_desenvolvimento' },
      cards: [
        card({ id: 'c1', status: 'em_desenvolvimento', projeto_id: 'p1' }),
        card({ id: 'c2', status: 'backlog', ...estimado }),
      ],
      deps: [{ id: 'd1', projeto_id: 'p1', origem_ticket_id: 'c1', destino_ticket_id: 'c2' }],
    })
    ok('dependencia-aberta-trava-movimento', r.status === 409 && !r.gravou, r)
  }
  {
    const r = await mover({
      id: 'c2', body: { status: 'em_desenvolvimento' },
      cards: [
        card({ id: 'c1', status: 'aplicado_no_cliente', projeto_id: 'p1' }),
        card({ id: 'c2', status: 'backlog', assigned_to: 'u1', ...estimado }),
      ],
      deps: [{ id: 'd1', projeto_id: 'p1', origem_ticket_id: 'c1', destino_ticket_id: 'c2' }],
    })
    ok('origem-aplicada-libera-movimento', r.status === 200 && r.patch.status === 'em_desenvolvimento', r)
  }
  {
    const r = await mover({
      id: 'c2', body: { status: 'backlog', assigned_to: 'u1' },
      cards: [
        card({ id: 'c1', status: 'em_desenvolvimento', projeto_id: 'p1' }),
        card({ id: 'c2', status: 'backlog', ...estimado }),
      ],
      deps: [{ id: 'd1', projeto_id: 'p1', origem_ticket_id: 'c1', destino_ticket_id: 'c2' }],
    })
    ok('bloqueado-ainda-completa-sem-mudar-coluna', r.status === 200 && r.patch.assigned_to === 'u1' && r.patch.status === undefined, r)
  }

  {
    const h = carregarHandler(PLANEJAR)
    const m = montarProjeto({
      tid: 't1',
      body: { inicio_planejado: '2026-12-01', previsao_entrega: '2026-12-10' },
      tickets: [card({ id: 't1', projeto_id: 'p1', status: 'no_status' })],
    })
    const r = await h(m.ctx)
    const esc = m.reg.update.filter((u) => u.modelo === 'Ticket')
    ok('estimar-no-roadmap-promove-para-aguardando-inicio',
      r.status === 200 && esc.length === 1 && esc[0].dados.status === 'backlog',
      { status: r.status, esc })
  }
  {
    const h = carregarHandler(PLANEJAR)
    const m = montarProjeto({
      tid: 't1',
      body: { inicio_planejado: '2026-12-01' },
      tickets: [card({ id: 't1', projeto_id: 'p1', status: 'no_status' })],
    })
    const r = await h(m.ctx)
    const esc = m.reg.update.filter((u) => u.modelo === 'Ticket')
    ok('so-inicio-ainda-nao-promove',
      r.status === 200 && esc.length === 1 && esc[0].dados.status === undefined,
      { status: r.status, esc })
  }
  {
    const h = carregarHandler(PLANEJAR)
    const m = montarProjeto({
      tid: 't1',
      body: { inicio_planejado: '2026-12-01', previsao_entrega: '2026-12-10' },
      tickets: [card({ id: 't1', projeto_id: 'p1', status: 'em_desenvolvimento' })],
    })
    const r = await h(m.ctx)
    const esc = m.reg.update.filter((u) => u.modelo === 'Ticket')
    ok('estimar-card-ja-em-andamento-nao-muda-status',
      r.status === 200 && esc.length === 1 && esc[0].dados.status === undefined,
      { status: r.status, esc })
  }
  {
    const h = carregarHandler(PENDURAR)
    const m = montarProjeto({
      body: { ticket_id: 't1' },
      tickets: [card({
        id: 't1', projeto_id: '', status: 'no_status',
        inicio_planejado: '2026-12-01', previsao_entrega: '2026-12-10',
      })],
    })
    const r = await h(m.ctx)
    const esc = m.reg.update.filter((u) => u.modelo === 'Ticket')
    ok('pendurar-card-ja-estimado-vai-para-aguardando-inicio',
      r.status === 200 && esc.length === 1 && esc[0].dados.status === 'backlog',
      { status: r.status, esc, body: r.body })
  }

  const { motivoBloqueioMoveProjeto } = await importarTela('lib/kanban-dev.ts')
  ok('tela-trava-backlog-sem-data',
    !!motivoBloqueioMoveProjeto({ status: 'no_status', projeto_id: 'p1' }, 'backlog'))
  ok('tela-libera-descarte-sem-data',
    motivoBloqueioMoveProjeto({ status: 'no_status', projeto_id: 'p1' }, 'descartado') === '')
  ok('tela-trava-bloqueado',
    !!motivoBloqueioMoveProjeto({ status: 'backlog', projeto_id: 'p1', bloqueado_projeto: true }, 'em_desenvolvimento'))
  ok('tela-card-solto-nao-trava',
    motivoBloqueioMoveProjeto({ status: 'no_status' }, 'backlog') === '')

  fim()
})().catch((e) => { console.error(e); process.exit(1) })
