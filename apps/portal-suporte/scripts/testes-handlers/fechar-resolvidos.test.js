// Fechamento automático dos resolvidos pelo agendador (02/12/2026).
// A rota POST /jobs/auto-close-tickets já fechava quando chamada; agora o
// agendador da API a chama de hora em hora, com 7 dias e até 100 por vez.
// Roda com: node fechar-resolvidos.test.js
const { carregarHandlerEContexto } = require('./_carregar')
const { camadaFindMany } = require('./_camada')

let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)

const { handler, contexto } = carregarHandlerEContexto('55 admin_backfill_ticket_numbers POST /jobs/auto-close-tickets (')
const TOKEN = 'token-do-processo-de-teste'
Object.defineProperty(contexto, '__araraAgendadorToken', { value: TOKEN, enumerable: false })

const DIA = 864e5
const agora = Date.now()
const dias = (d) => new Date(agora - d * DIA).toISOString()

function camada(tickets, logs = []) {
  const L = { Ticket: tickets.map((t) => ({ ...t })), ActivityLog: logs.map((l, i) => ({ id: 'l' + i, ...l })),
    Profile: [{ id: 'adm', role: 'admin' }], Sessao: [] }
  const models = {}
  for (const n of Object.keys(L)) {
    models[n] = {
      findMany: async (f) => camadaFindMany(L[n], f).map((l) => ({ ...l })),
      findById: async (id) => { const r = L[n].find((l) => l.id === id); return r ? { ...r } : null },
      create: async (d) => { const r = { id: n + L[n].length, ...d }; L[n].push(r); return { ...r } },
      update: async (id, p) => { const r = L[n].find((l) => l.id === id); Object.assign(r, p); return { ...r } },
    }
  }
  return { L, models }
}

async function chamar(c, o = {}) {
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  const ctx = { models: c.models, params: {}, query: o.query || {}, body: o.body || {}, headers: {}, user: 'user' in o ? o.user : null, reply }
  if (o.agendador !== undefined) ctx.agendadorInterno = o.agendador
  await handler(ctx)
  const fechados = c.L.Ticket.filter((t) => t.status === 'fechado').map((t) => t.id).sort()
  return { st, corpo, fechados, eventos: c.L.ActivityLog.filter((l) => l.details && l.details.auto_close) }
}

const BASE = [
  { id: 'r30', status: 'resolvido', updated_at: dias(30) },
  { id: 'r20', status: 'resolvido_sem_manual', updated_at: dias(20) },
  { id: 'r10', status: 'resolvido_com_manual', updated_at: dias(10) },
  { id: 'r8', status: 'resolvido', updated_at: dias(8) },
  { id: 'r5', status: 'resolvido', updated_at: dias(5) },
  { id: 'a40', status: 'em_atendimento', updated_at: dias(40) },
  { id: 'f50', status: 'fechado', updated_at: dias(50) },
]
const AGENDADOR = { agendador: TOKEN, body: { hours: 168, limite: 100 } }

async function rodar() {
  // ── Quem pode chamar ──────────────────────────────────────────────────────
  let r = await chamar(camada(BASE))
  igual('sem pessoa e sem prova de origem: 401, como antes', [r.st, r.fechados], [401, ['f50']])
  r = await chamar(camada(BASE), { agendador: 'outro-token', body: { hours: 168, limite: 100 } })
  igual('prova de origem errada: 401', [r.st, r.fechados], [401, ['f50']])
  r = await chamar(camada(BASE), { agendador: TOKEN.slice(0, -1) + 'X', body: { hours: 168, limite: 100 } })
  igual('prova de origem do mesmo tamanho, mas errada: 401', r.st, 401)
  r = await chamar(camada(BASE), { agendador: TOKEN + 'x', body: { hours: 168, limite: 100 } })
  igual('prova de origem mais longa, com o token certo no começo: 401', r.st, 401)

  // ── O agendador fecha o que está resolvido há mais de 7 dias ─────────────
  r = await chamar(camada(BASE), AGENDADOR)
  igual('agendador fecha os resolvidos há mais de 7 dias', [r.st, r.fechados], [200, ['f50', 'r10', 'r20', 'r30', 'r8']])
  igual('  e não toca no resolvido há 5 dias nem no que está aberto', [r.corpo.closed, r.corpo.restantes], [4, 0])
  igual('  cada um com o evento de fechamento visível ao cliente',
    r.eventos.map((e) => [e.ticket_id, e.details.to, e.details.after_hours, e.visible_to_client]).sort(),
    [['r10', 'fechado', 168, true], ['r20', 'fechado', 168, true], ['r30', 'fechado', 168, true], ['r8', 'fechado', 168, true]])

  // ── Lote: os mais antigos primeiro ────────────────────────────────────────
  r = await chamar(camada(BASE), { agendador: TOKEN, body: { hours: 168, limite: 2 } })
  igual('com limite 2, fecha os dois mais antigos', [r.fechados, r.corpo.closed, r.corpo.restantes], [['f50', 'r20', 'r30'], 2, 2])
  r = await chamar(camada(BASE), { agendador: TOKEN, body: { hours: 168, limite: '0' } })
  igual('limite 0 não limita', r.corpo.closed, 4)
  r = await chamar(camada(BASE), { agendador: TOKEN, body: { hours: 168, limite: 2, dry_run: true } })
  igual('simulação não fecha nada, com ou sem limite', [r.fechados, r.corpo.count], [['f50'], 4])

  // ── O histórico manda mais que a data do chamado ─────────────────────────
  const logs = [
    { ticket_id: 'r30', action: 'status_changed', details: { to: 'resolvido' }, created_at: dias(2) },
    { ticket_id: 'r20', action: 'status_changed', details: { to: 'em_atendimento' }, created_at: dias(15) },
  ]
  r = await chamar(camada(BASE, logs), AGENDADOR)
  igual('resolvido de novo há 2 dias não fecha; o resto sim', r.fechados, ['f50', 'r10', 'r8'])

  // ── O caminho real: atendido e depois resolvido ──────────────────────────
  // Resolver grava "ticket_completed"; a mudança anterior é "status_changed".
  const real = [
    { ticket_id: 'r30', action: 'status_changed', details: { to: 'em_atendimento' }, created_at: dias(40) },
    { ticket_id: 'r30', action: 'ticket_completed', details: { to: 'resolvido' }, created_at: dias(12) },
    { ticket_id: 'r20', action: 'status_changed', details: { to: 'em_atendimento' }, created_at: dias(40) },
    { ticket_id: 'r20', action: 'ticket_completed', details: { to: 'resolvido_sem_manual' }, created_at: dias(3) },
  ]
  r = await chamar(camada(BASE, real), AGENDADOR)
  igual('atendido e resolvido há 12 dias fecha; resolvido há 3 dias não', r.fechados, ['f50', 'r10', 'r30', 'r8'])
  const sim = carregarHandlerEContexto('50 admin_backfill_ticket_numbers GET /jobs/auto-close-tickets (').handler
  {
    let corpo
    await sim({ models: camada(BASE, real).models, params: {}, query: { hours: '168' }, body: {}, headers: {}, user: { id: 'adm' },
      reply: { status() { return this }, send(b) { corpo = b; return b } } })
    igual('a simulação (GET) lista os mesmos', (corpo.candidates || corpo.data || []).map((c) => c.id).sort(), ['r10', 'r30', 'r8'])
  }

  // ── Pelo HTTP, com pessoa, nada muda ─────────────────────────────────────
  const c = camada(BASE, [])
  c.L.Sessao.push({ id: 'ses_s1', verificador: 'v', user_id: 'adm' })
  r = await chamar(c, { user: { id: 'adm' }, body: { hours: 168 } })
  igual('admin sem limite fecha tudo de uma vez, como antes', [r.st, r.corpo.closed, 'restantes' in r.corpo], [200, 4, false])

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  if (falhas) process.exit(1)
}
rodar().catch((e) => { console.error(e); process.exit(1) })
