// Três acertos da atribuição (01/12/2026): escalação avisa quem recebe, reabrir
// não devolve a quem foi desativado, e o histórico diz quem é o co-responsável.
// Roda com: node atribuicao-conhecidos.test.js
const { carregarHandler } = require('./_carregar')
const { camadaFindMany } = require('./_camada')
const { semComentarios } = require('./_tela')
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)
const SESSAO = { user: null, headers: { 'x-portal-sessao': 's1.v' } }

async function chamar(marca, o) {
  const L = { Ticket: [{ id: 't1', status: 'triagem', ...o.ticket }], OwnerHistory: [], ActivityLog: (o.logs || []).map((l, i) => ({ id: 'l' + i, ticket_id: 't1', created_at: '2026-0' + (i + 1), ...l })),
    Profile: [{ id: 'ana', role: 'developer', full_name: 'Ana' }, { id: 'bia', role: 'developer', full_name: 'Bia' }, { id: 'caio', role: 'developer', email: 'caio@t' }, { id: 'fora', role: 'support', full_name: 'Fora', active: false }, { id: 'antigo', role: 'support' }],
    Sessao: [{ id: 'ses_s1', verificador: 'v', user_id: 'caio' }], TicketCoAssignee: [] }
  const avisos = []
  const modelo = (n) => ({
    findMany: async (f) => camadaFindMany(L[n], f).map((l) => ({ ...l })),
    findById: async (id) => { if (o.perfilQuebra && n === 'Profile' && id === o.perfilQuebra) throw new Error('x'); const r = L[n].find((l) => l.id === id); return r ? { ...r } : null },
    create: async (d) => { const r = { id: n + L[n].length, ...d }; L[n].push(r); return { ...r } },
    update: async (id, p) => { const r = L[n].find((l) => l.id === id); Object.assign(r, p); return { ...r } },
  })
  const models = {}
  for (const n of Object.keys(L)) models[n] = modelo(n)
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  await carregarHandler(marca)({ models, params: { id: 't1' }, body: o.body || {}, query: o.query || {}, headers: o.headers || {}, user: 'user' in o ? o.user : { id: 'ana' }, reply, notify: async (n) => { avisos.push(n.userId) } })
  return { st, corpo, avisos, t: L.Ticket[0], h: L.OwnerHistory, log: L.ActivityLog }
}

async function rodar() {
  const E = '405 tickets POST /tickets/:id/escalate ('
  let r = await chamar(E, { ...SESSAO, body: { to_user_id: 'bia' } })
  igual('escalar só com a sessão avisa quem recebe', r.avisos, ['bia'])
  igual('  e o evento e o registro dizem quem escalou', [r.log[0].user_id, r.h[0].changed_by_id], ['caio', 'caio'])
  r = await chamar(E, { ...SESSAO, body: { to_user_id: 'caio' } })
  igual('escalar para si mesmo não avisa', r.avisos, [])
  r = await chamar(E, { body: { to_user_id: 'bia' } })
  igual('com login, tudo como antes', [r.avisos, r.log[0].user_id], [['bia'], 'ana'])

  for (const [n, marca] of [['PATCH', '390 tickets PATCH /tickets/:id/status ('], ['POST', '410 tickets POST /tickets/:id/status (']]) {
    const reabrir = (quem, o) => chamar(marca, { ticket: { status: 'resolvido' }, body: { status: 'em_atendimento' }, logs: [{ details: { assignee_cleared: quem } }], ...o })
    r = await reabrir('fora')
    igual(n + ' reabrir não devolve a quem foi desativado', [r.st, r.t.status, r.t.assigned_to ?? null, r.h.length], [200, 'em_atendimento', null, 0])
    r = await reabrir('bia')
    igual(n + ' reabrir devolve a quem está ativo', [r.t.assigned_to, r.h.length], ['bia', 1])
    r = await reabrir('antigo')
    igual(n + ' cadastro sem o campo ativo continua valendo', r.t.assigned_to, 'antigo')
    r = await reabrir('sumiu')
    igual(n + ' sem cadastro, como antes', r.t.assigned_to, 'sumiu')
    r = await reabrir('bia', { perfilQuebra: 'bia' })
    igual(n + ' cadastro que não leu não impede', [r.st, r.t.assigned_to], [200, 'bia'])
    r = await reabrir('x', { logs: [{ details: { assignee_cleared: 'bia' } }, { details: { assignee_cleared: 'fora' } }] })
    igual(n + ' não volta para alguém mais antigo', r.t.assigned_to ?? null, null)
  }

  const co = (person_id, action = 'participant_added', link_type = 'co_assignee') => ({ action, details: { link_type, person_id } })
  const EV = require('fs').readFileSync(require('./_carregar').ARQ, 'utf8').match(/\/\/ (\d+ tickets GET \/tickets\/:id\/events \()/)[1]
  r = await chamar(EV, { query: { limit: 50 }, logs: [co('bia'), co('bia', 'participant_removed'), co('caio'), co('fora'), co('sumiu'), co('bia', 'participant_added', 'unit'), { action: 'status_changed', details: { from: 'a', person_id: 'bia' } }, { action: 'x', details: null }] })
  const ev = r.corpo.data.data.slice().reverse()
  igual('evento do co-responsável traz o nome', ev.slice(0, 2).map((e) => e.pessoa), ['Bia', 'Bia'])
  igual('  sem nome, o e-mail', ev[2].pessoa, 'caio@t')
  igual('  mesmo desativado', ev[3].pessoa, 'Fora')
  igual('  quem não existe não vira nome', ev[4].pessoa, null)
  igual('outros eventos não ganham pessoa', ev.slice(5).map((e) => e.pessoa), [null, null, null])
  igual('os detalhes continuam como estavam', ev[0].details, { link_type: 'co_assignee', person_id: 'bia' })
  const tl = semComentarios('_components/tickets/ticket-timeline.tsx')
  ok('tela: mostra o co-responsável', tl.split('if (evt.pessoa) return `Co-responsável: ${evt.pessoa}`').length === 2)

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}
rodar().catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
