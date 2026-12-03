// Regras do Kanban Dev devolvidas ao template (03/12/2026).
// Escalar e mover gravam mensagem interna no chamado e somam no contador
// materializado dele; mover grava o evento de status; e o sync do template
// para routes.generated.ts recusa apagar o que roda hoje.
// Roda com: node kanban-dev-regras-devolvidas.test.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { carregarHandler, ARQ } = require('./_carregar')
const { camadaFindMany } = require('./_camada')

let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)

const ESCALAR = '404 tickets POST /tickets/:id/escalar-dev ('
const MOVER = '393 tickets POST /dev/tickets/:id/mover ('
{
  const s = fs.readFileSync(ARQ, 'utf8')
  for (const m of [ESCALAR, MOVER]) if (!s.includes(m)) { console.log('FALHA rota ausente: ' + m); process.exit(1) }
}

async function chamar(marca, o) {
  const L = {
    Ticket: o.tickets.map((t) => ({ ...t })), TicketSequence: [], ActivityLog: [], TicketMessage: [], OwnerHistory: [],
    Profile: [{ id: 'ana', role: 'admin', full_name: 'Ana' }, { id: 'dev1', role: 'developer', full_name: 'Dev' }],
    Company: [], Sessao: [],
  }
  const models = {}
  for (const n of Object.keys(L)) {
    models[n] = {
      findMany: async (f) => camadaFindMany(L[n], f).map((l) => ({ ...l })),
      findById: async (id) => { const r = L[n].find((l) => l.id === id); return r ? { ...r } : null },
      create: async (d) => { const r = { id: n + L[n].length, ...d }; L[n].push(r); return { ...r } },
      update: async (id, p) => { const r = L[n].find((l) => l.id === id); Object.assign(r, p); return { ...r } },
    }
  }
  let st = 200, corpo
  const ctx = {
    models, params: o.params, body: o.body, query: {}, headers: {}, user: { id: 'ana' },
    reply: { status(s) { st = s; return this }, send(b) { corpo = b; return b } },
    secrets: { get: async () => null },
    fetch: async () => ({ status: 500, body: '' }),
    notify: async () => {},
  }
  await carregarHandler(marca)(ctx)
  const t = (id) => L.Ticket.find((x) => x.id === id) || {}
  return { st, corpo, L, t }
}

async function rodar() {
  // ── Escalar: a mensagem interna vai para o chamado e o contador soma 1 ────
  let r = await chamar(ESCALAR, {
    tickets: [{ id: 'o1', quadro: 'suporte', status: 'em_atendimento', title: 'Nota fiscal', ticket_number: 'TCK1', message_count: 4 }],
    params: { id: 'o1' }, body: { motivo: 'erro no XML', github_repo: 'SGC' },
  })
  const msgs = r.L.TicketMessage.filter((m) => m.ticket_id === 'o1')
  igual('escalar: grava a mensagem interna no chamado', [r.st < 300, msgs.length], [true, 1])
  igual('escalar: o contador do chamado vai de 4 para 5', r.t('o1').message_count, 5)

  // ── Mover para Aplicado: mensagem e contador no chamado de origem ────────
  const base = () => [
    { id: 'o1', quadro: 'suporte', status: 'pendencia_dev', title: 'Nota fiscal', ticket_number: 'TCK1', message_count: 2, assigned_to: 'ana' },
    { id: 'd1', quadro: 'dev', status: 'teste_aprovado', title: 'Nota fiscal', ticket_number: 'DEV1', origem_ticket_id: 'o1', message_count: 7, version: '1.2' },
  ]
  r = await chamar(MOVER, { tickets: base(), params: { id: 'd1' }, body: { status: 'aplicado_no_cliente', version: '1.2' } })
  const naOrigem = r.L.TicketMessage.filter((m) => m.ticket_id === 'o1')
  igual('mover: aplicado no cliente grava a mensagem no chamado de origem', [r.st, naOrigem.length], [200, 1])
  igual('mover: soma no contador do chamado que recebeu a mensagem, não no card Dev',
    [r.t('o1').message_count, r.t('d1').message_count], [3, 7])
  igual('mover: grava o evento do movimento', r.L.ActivityLog.filter((l) => l.ticket_id === 'd1').map((l) => [l.action, l.details && l.details.from, l.details && l.details.to]),
    [['ticket_completed', 'teste_aprovado', 'aplicado_no_cliente']])

  r = await chamar(MOVER, { tickets: base().map((t) => (t.id === 'd1' ? { ...t, status: 'backlog', migrado: true } : t)), params: { id: 'd1' }, body: { status: 'em_desenvolvimento', assigned_to: 'dev1' } })
  igual('mover: card migrado grava o evento e fica marcado nele',
    [r.st, r.L.ActivityLog.filter((l) => l.ticket_id === 'd1').map((l) => [l.action, l.details.migrado_isento])], [200, [['status_changed', true]]])
  r = await chamar(MOVER, { tickets: base().map((t) => (t.id === 'd1' ? { ...t, status: 'backlog' } : t)), params: { id: 'd1' }, body: { status: 'em_desenvolvimento', assigned_to: 'dev1' } })
  igual('mover: card comum não leva a marca', r.L.ActivityLog.filter((l) => l.ticket_id === 'd1').map((l) => l.details.migrado_isento), [null])

  // ── O sync do template recusa apagar o que roda hoje ─────────────────────
  const SCRIPTS = path.resolve(__dirname, '..')
  const tpl = fs.readFileSync(path.join(SCRIPTS, 'kanban-dev-regras.py'), 'utf8')
  const ROTAS = fs.readFileSync(ARQ, 'utf8')
  function syncNumaCopia(template, extra = []) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'kdev-sync-'))
    const sc = path.join(raiz, 'apps', 'portal-suporte', 'scripts')
    const ar = path.join(raiz, 'packages', 'api', 'src', 'apps', 'portal-suporte', 'routes.generated.ts')
    fs.mkdirSync(sc, { recursive: true }); fs.mkdirSync(path.dirname(ar), { recursive: true })
    fs.writeFileSync(path.join(sc, 'kanban-dev-regras.py'), template)
    fs.writeFileSync(ar, ROTAS)
    const p = spawnSync('python3', [path.join(sc, 'kanban-dev-regras.py'), '--sync-routes', ...extra], { encoding: 'utf8' })
    const depois = fs.readFileSync(ar, 'utf8')
    fs.rmSync(raiz, { recursive: true, force: true })
    return { code: p.status, saida: (p.stdout || '') + (p.stderr || ''), mudou: depois !== ROTAS }
  }
  let x = syncNumaCopia(tpl)
  igual('sync: o template de hoje cobre as rotas e não muda nada', [x.code, x.mudou], [0, false])
  const semHistorico = tpl.replace('      await ctx.models.OwnerHistory.create({\n        ticket_id: String(id),', '      await ctx.models.OwnerHistoryX.create({\n        ticket_id: String(id),')
  ok('  (o template sem o histórico do mover foi montado)', semHistorico !== tpl, null)
  x = syncNumaCopia(semHistorico)
  igual('sync: template que apagaria a gravação do histórico para e não grava', [x.code, x.mudou, /grava em OwnerHistory/.test(x.saida)], [1, false, true])
  const semGuarda = tpl.replace('  if (eu.desativado) {\n    return ctx.reply.status(403).send({ success: false, error: "Acesso desativado", desativado: true });\n  }\n', '')
  ok('  (o template sem a recusa de desativado foi montado)', semGuarda !== tpl, null)
  x = syncNumaCopia(semGuarda)
  igual('sync: template que apagaria a recusa de desativado para e não grava', [x.code, x.mudou, /Acesso desativado/.test(x.saida)], [1, false, true])
  x = syncNumaCopia(semGuarda, ['--forcar'])
  igual('sync: com --forcar segue, como o caminho remoto', [x.code, x.mudou], [0, true])

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  if (falhas) process.exit(1)
}
rodar().catch((e) => { console.error(e); process.exit(1) })
