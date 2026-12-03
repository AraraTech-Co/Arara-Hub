// Aviso ao time escolhido (PRD v3, item 4, 03/12/2026).
// O wizard manda `avisar_time: true` quando abre com time e sem responsável;
// o servidor toca o sino dos membros ativos do time, menos quem abriu, e grava
// um evento interno no histórico. Time sem ninguém para avisar: ninguém é
// avisado e o evento diz isso. Sem o campo, nada muda.
// Roda com: node aviso-ao-time.test.js
const fs = require('fs')
const { carregarHandler, ARQ } = require('./_carregar')
const { camadaFindMany } = require('./_camada')
const { registrarTS, importarTela } = require('./_tela')
registrarTS()

let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)

const CRIAR = '398 tickets POST /tickets ('
const EVENTOS = '366 tickets GET /tickets/:id/events ('
// O carregador sai com 0 ("PENDENTE") quando a marca não existe; aqui isso é falha.
{
  const s = fs.readFileSync(ARQ, 'utf8')
  for (const m of [CRIAR, EVENTOS]) if (!s.includes(m)) { console.log('FALHA rota ausente: ' + m); process.exit(1) }
}

const PERFIS = [
  { id: 'u1', role: 'support', full_name: 'Quem Abre' },
  { id: 'u2', role: 'support', full_name: 'Ativa', active: true },
  { id: 'u3', role: 'support', full_name: 'Sem o campo' },
  { id: 'u4', role: 'support', full_name: 'Desativada', active: false },
  { id: 'u5', role: 'support', full_name: 'De outro time' },
]
const MEMBROS = [
  { id: 'm1', team_id: 'tA', profile_id: 'u1' },
  { id: 'm2', team_id: 'tA', profile_id: 'u2' },
  { id: 'm3', team_id: 'tA', profile_id: 'u3' },
  { id: 'm4', team_id: 'tA', profile_id: 'u4' },
  { id: 'm5', team_id: 'tA', profile_id: 'u2' }, // repetido
  { id: 'm6', team_id: 'tB', profile_id: 'u5' },
  { id: 'm7', team_id: 'tSo', profile_id: 'u1' }, // só quem abre
  { id: 'm8', team_id: 'tDes', profile_id: 'u4' }, // só desativada
]
const TIMES = [{ id: 'tA', name: 'Suporte N1' }, { id: 'tB', name: 'Dev' }, { id: 'tVazio', name: 'Vazio' },
  { id: 'tSo', name: 'Solo' }, { id: 'tDes', name: 'Parado' }]

function camada(extra = {}) {
  const L = { Ticket: [], TicketSequence: [], ActivityLog: (extra.logs || []).map((l) => ({ ...l })),
    Company: [{ id: 'c1', name: 'Cliente' }], Profile: PERFIS.map((p) => ({ ...p })),
    Team: TIMES.map((t) => ({ ...t })), TeamMember: MEMBROS.map((m) => ({ ...m })), Sessao: [] }
  const leituras = []
  const models = {}
  for (const n of Object.keys(L)) {
    models[n] = {
      findMany: async (f) => { leituras.push([n, f]); return camadaFindMany(L[n], f).map((l) => ({ ...l })) },
      findById: async (id) => { const r = L[n].find((l) => l.id === id); return r ? { ...r } : null },
      create: async (d) => { const r = { id: d.id || n + L[n].length, ...d }; L[n].push(r); return { ...r } },
      update: async (id, p) => { const r = L[n].find((l) => l.id === id); Object.assign(r, p); return { ...r } },
    }
  }
  return { L, models, leituras }
}

async function chamar(marca, c, o = {}) {
  const sinos = []
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  const ctx = {
    models: c.models, params: o.params || {}, body: o.body || {}, query: o.query || {}, headers: {}, user: 'user' in o ? o.user : { id: 'u1' }, reply,
    secrets: { get: async () => 'tok' },
    fetch: async () => ({ status: 200 }),
    randomBytes: (n) => Buffer.alloc(n, 7).toString('hex'),
  }
  if (o.semSino !== true) {
    ctx.notify = async (n) => {
      if (o.sinoFalhaPara && o.sinoFalhaPara === n.userId) throw new Error('sino fora')
      sinos.push(n)
    }
  }
  await carregarHandler(marca)(ctx)
  return { st, corpo, sinos }
}

async function criar(body, o = {}) {
  const c = camada()
  const r = await chamar(CRIAR, c, { ...o, body: { title: 'Impressora parada', company_id: 'c1', ...body } })
  const t = c.L.Ticket[0] || {}
  const ev = c.L.ActivityLog.filter((l) => l.action === 'time_avisado')
  return { ...r, c, t, ev, para: r.sinos.map((n) => n.userId).sort() }
}

async function rodar() {
  // ── Avisa os membros ativos do time, menos quem abriu ────────────────────
  let r = await criar({ team_id: 'tA', avisar_time: true })
  igual('time com 4 membros: avisa os 2 ativos, sem quem abriu e sem a desativada',
    [r.st, r.para], [201, ['u2', 'u3']])
  igual('  a resposta diz quantos', r.corpo.aviso_time, { enviados: 2, falhas: 0 })
  igual('  o chamado sai na resposta como antes', [r.corpo.data && r.corpo.data.id, r.corpo.data && r.corpo.data.team_id], ['Ticket0', 'tA'])
  igual('  o pedido não é gravado no chamado', 'avisar_time' in r.t, false)
  const s0 = r.sinos[0] || {}
  igual('  o sino tem o formato do aviso de atribuição',
    [s0.title, s0.severity, s0.sourceApp, s0.href],
    ['Novo chamado para o time Suporte N1', 'info', 'portal-suporte', 'https://suporte.arara-tech.com/admin/tickets/view?id=Ticket0'])
  ok('  e diz o número e o título', /^O chamado TCK\S+ "Impressora parada" foi aberto sem responsável\.$/.test(s0.body || ''), s0.body)
  igual('  um evento interno no histórico',
    r.ev.map((e) => [e.ticket_id, e.user_id, e.visible_to_client, e.details]),
    [['Ticket0', null, false, { team_id: 'tA', time: 'Suporte N1', enviados: 2, falhas: 0 }]])
  igual('  a leitura dos membros é filtrada pelo time e tem limite',
    r.c.leituras.filter(([n]) => n === 'TeamMember').map(([, f]) => f), [{ team_id: 'tA', limit: 200 }])

  r = await criar({ team_id: 'tB', avisar_time: true })
  igual('outro time avisa só o seu membro', [r.para, r.corpo.aviso_time], [['u5'], { enviados: 1, falhas: 0 }])

  // ── Ninguém no time: avisa quem abriu (decisão de 03/12) ──────────────────
  for (const [time, nome] of [['tVazio', 'Vazio'], ['tSo', 'Solo'], ['tDes', 'Parado']]) {
    r = await criar({ team_id: time, avisar_time: true })
    igual(`time "${nome}" sem ninguém a avisar: cria, avisa só quem abriu e registra`,
      [r.st, r.para, r.corpo.aviso_time, r.ev.map((e) => e.details)],
      [201, ['u1'], { enviados: 0, falhas: 0, quem_abriu: 'avisado' }, [{ team_id: time, time: nome, enviados: 0, falhas: 0, quem_abriu: 'avisado' }]])
  }
  {
    const s1 = r.sinos[0] || {}
    igual('  o sino de quem abriu diz que o time não tem ninguém',
      [s1.title, s1.body, s1.severity, s1.sourceApp, s1.href],
      ['Chamado sem ninguém no time Parado', 'O chamado ' + r.t.ticket_number + ' "Impressora parada" foi aberto sem responsável e o time Parado não tem ninguém para avisar.',
        'info', 'portal-suporte', 'https://suporte.arara-tech.com/admin/tickets/view?id=Ticket0'])
  }
  r = await criar({ team_id: 'tInexistente', avisar_time: true })
  igual('time que não existe: avisa quem abriu, e o evento fica sem nome',
    [r.st, r.para, (r.sinos[0] || {}).title, r.ev.map((e) => e.details)],
    [201, ['u1'], 'Chamado sem ninguém no time', [{ team_id: 'tInexistente', time: null, enviados: 0, falhas: 0, quem_abriu: 'avisado' }]])
  r = await criar({ team_id: 'tVazio', avisar_time: true }, { user: null })
  igual('sem pessoa identificada: a guarda recusa antes, sem chamado e sem sino',
    [r.st, r.sinos.length, r.c.L.Ticket.length, r.ev.length], [401, 0, 0, 0])
  r = await criar({ team_id: 'tVazio', avisar_time: true }, { sinoFalhaPara: 'u1' })
  igual('sino de quem abriu falha: cria e registra a falha',
    [r.st, r.sinos.length, r.corpo.aviso_time, r.ev.map((e) => e.details.quem_abriu)], [201, 0, { enviados: 0, falhas: 0, quem_abriu: 'falhou' }, ['falhou']])
  r = await criar({ team_id: 'tVazio', avisar_time: true }, { semSino: true })
  igual('sem sino na plataforma e time vazio: registra a falha', [r.st, r.corpo.aviso_time], [201, { enviados: 0, falhas: 0, quem_abriu: 'falhou' }])
  r = await criar({ team_id: 'tB', avisar_time: true }, { sinoFalhaPara: 'u5' })
  igual('membro existia e o aviso falhou: não avisa quem abriu', [r.para, r.corpo.aviso_time], [[], { enviados: 0, falhas: 1 }])

  // ── Falha não desfaz a criação ───────────────────────────────────────────
  r = await criar({ team_id: 'tA', avisar_time: true }, { sinoFalhaPara: 'u2' })
  igual('sino falha para uma pessoa: as outras recebem e o chamado existe',
    [r.st, r.para, r.corpo.aviso_time, r.ev.map((e) => e.details.falhas), !!r.t.id], [201, ['u3'], { enviados: 1, falhas: 1 }, [1], true])
  r = await criar({ team_id: 'tA', avisar_time: true }, { semSino: true })
  igual('sem sino na plataforma: conta como falha, sem quebrar', [r.st, r.corpo.aviso_time], [201, { enviados: 0, falhas: 2 }])
  {
    const c = camada()
    c.models.TeamMember.findMany = async () => { throw new Error('leitura fora') }
    const x = await chamar(CRIAR, c, { body: { title: 'X', team_id: 'tA', avisar_time: true } })
    const ev = c.L.ActivityLog.filter((l) => l.action === 'time_avisado')
    igual('leitura dos membros falha: cria, ninguém avisado (nem quem abriu) e o evento diz que a leitura falhou',
      [x.st, x.sinos.length, ev.map((e) => [e.details.leitura_falhou, 'quem_abriu' in e.details])], [201, 0, [[true, false]]])
  }

  // ── Sem o pedido, nada muda ──────────────────────────────────────────────
  const semPedido = [
    ['sem avisar_time', { team_id: 'tA' }],
    ['avisar_time diferente de true', { team_id: 'tA', avisar_time: 'true' }],
    ['avisar_time sem time', { avisar_time: true }],
    ['avisar_time com responsável no corpo', { team_id: 'tA', avisar_time: true, assigned_to: 'u2' }],
  ]
  for (const [nome, body] of semPedido) {
    r = await criar(body)
    igual(`${nome}: cria, sem sino, sem evento e sem aviso_time`,
      [r.st, r.sinos.length, r.ev.length, Object.keys(r.corpo || {}), 'avisar_time' in r.t], [201, 0, 0, ['data'], false])
  }

  // ── Histórico: o rótulo do evento ────────────────────────────────────────
  {
    const c = camada({ logs: [{ id: 'l1', ticket_id: 'T1', action: 'time_avisado', user_id: null, details: { time: 'Dev', enviados: 1, falhas: 0 }, created_at: '2026-12-03T10:00:00Z' }] })
    const x = await chamar(EVENTOS, c, { params: { id: 'T1' }, query: { limit: '3' } })
    const lista = (x.corpo && (x.corpo.data || x.corpo)) || []
    const e = (Array.isArray(lista) ? lista : lista.data || [])[0] || {}
    igual('o histórico mostra "Time avisado"', [x.st, e.label, e.icon, e.actor], [200, 'Time avisado', '📣', null])
  }

  // ── Regras da tela ────────────────────────────────────────────────────────
  const tela = await importarTela('lib/tickets/aviso-time.ts')
  igual('wizard pede o aviso só com time e sem responsável',
    [['tA', ''], ['tA', 'none-unassigned'], ['tA', 'u2'], ['', ''], ['none', ''], [null, null], ['tA', undefined], [' ', '']]
      .map(([t, a]) => tela.deveAvisarTime(t, a)),
    [true, true, false, false, false, false, true, false])
  igual('texto do histórico',
    [
      { time: 'Dev', enviados: 3, falhas: 0 },
      { time: 'Dev', enviados: 1, falhas: 0 },
      { time: 'Dev', enviados: 0, falhas: 0 },
      { time: null, enviados: 0, falhas: 0 },
      { time: 'Dev', enviados: 1, falhas: 1 },
      { time: 'Dev', enviados: 0, falhas: 2 },
      { time: 'Dev', enviados: 0, falhas: 0, leitura_falhou: true },
      null,
      { time: 'Dev', enviados: 0, falhas: 0, quem_abriu: 'avisado' },
      { time: 'Dev', enviados: 0, falhas: 0, quem_abriu: 'falhou' },
      { time: null, enviados: 0, falhas: 0, quem_abriu: 'avisado' },
      { time: 'Dev', enviados: 0, falhas: 0, quem_abriu: 'outro' },
    ].map(tela.textoDoAvisoAoTime),
    ['Dev (3 pessoas)', 'Dev (1 pessoa)', 'Dev: ninguém para avisar', 'Time: ninguém para avisar',
      'Dev (1 pessoa), 1 aviso falhou', 'Dev (0 pessoas), 2 avisos falharam', 'Dev: não foi possível ler os membros',
      'Time: ninguém para avisar',
      'Dev: ninguém no time, avisado quem abriu', 'Dev: ninguém no time, e o aviso a quem abriu falhou',
      'Time: ninguém no time, avisado quem abriu', 'Dev: ninguém para avisar'])

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  if (falhas) process.exit(1)
}
rodar().catch((e) => { console.error(e); process.exit(1) })
