// Histórico da atribuição, fatia 2A (01/12/2026): lote, resolver/reabrir e
// escalação gravam a troca em OwnerHistory, e as telas avisam quando ela falha.
// Roda com: node historico-da-atribuicao-2a.test.js
const { carregarHandler } = require('./_carregar')
const { camadaFindMany } = require('./_camada')
const { registrarTS, importarTela, semComentarios } = require('./_tela')
registrarTS()
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)
const vezes = (t, x) => t.split(x).length - 1

const CAMPOS = ['id', 'reason', 'ticket_id', 'changed_at', 'to_user_id', 'from_user_id', 'changed_by_id']
const LOTE = '413 tickets POST /tickets/bulk-action ('
const STATUS = [['PATCH', '390 tickets PATCH /tickets/:id/status ('], ['POST', '410 tickets POST /tickets/:id/status (']]
const ESCALAR = '405 tickets POST /tickets/:id/escalate ('
const SESSAO = { user: null, headers: { 'x-portal-sessao': 's1.v' } }

async function chamar(marca, o = {}) {
  const linhas = { OwnerHistory: [], ActivityLog: (o.logs || []).slice(), TicketCoAssignee: [],
    Ticket: o.tickets || [{ id: 't1', ticket_number: 'T1', title: 'x', status: 'triagem', ...o.ticket }],
    Profile: [{ id: 'ana', role: 'developer' }, { id: 'bia', role: 'developer' }, { id: 'leo', role: 'user' }, { id: 'caio', role: 'developer' }],
    Sessao: [{ id: 'ses_s1', verificador: 'v', user_id: 'caio' }] }
  const escritas = [], avisos = [], leituras = []
  const modelo = (n) => ({
    findMany: async (f) => camadaFindMany(linhas[n] || [], f).map((l) => ({ ...l })),
    findById: async (id) => { leituras.push(n); const r = (linhas[n] || []).find((l) => l.id === id); return r ? { ...r } : null },
    create: async (d) => {
      if (n === 'OwnerHistory') {
        for (const c of CAMPOS) if (d[c] !== undefined && d[c] !== null && typeof d[c] !== 'string') throw new Error('Validation failed: ' + c)
        if (o.quebra === true || (o.quebra || []).includes(d.ticket_id)) throw new Error('fora do ar')
      }
      escritas.push('create ' + n); const r = { id: n + escritas.length, ...d }; (linhas[n] ||= []).push(r); return { ...r }
    },
    update: async (id, p) => {
      if ((o.naoSalva || []).includes(id)) throw new Error('not found')
      escritas.push('update ' + n); const r = linhas[n].find((l) => l.id === id); Object.assign(r, p); return { ...r }
    },
  })
  const models = {}
  for (const n of ['Ticket', 'OwnerHistory', 'Profile', 'Sessao', 'ActivityLog', 'TicketCoAssignee']) models[n] = modelo(n)
  if (o.semModel) delete models.OwnerHistory
  let st = 200, corpo, lancou = false
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  try {
    await carregarHandler(marca)({ models, params: { id: 't1' }, body: o.body, query: {}, headers: o.headers || {},
      user: 'user' in o ? o.user : { id: 'ana' }, reply, notify: async (n) => { avisos.push([n.userId, n.title]) } })
  } catch (e) { lancou = true }
  return { st, corpo, lancou, escritas, avisos, leituras, linhas, h: linhas.OwnerHistory, log: linhas.ActivityLog.slice((o.logs || []).length) }
}
const par = (r) => r.h.map((x) => [x.ticket_id, x.from_user_id, x.to_user_id, x.changed_by_id])
const campos = (k, h, motivo) => {
  igual(k + 'registro com os sete campos', Object.keys(h).sort(), [...CAMPOS].sort())
  ok(k + 'motivo e hora do servidor', h.reason === motivo && Math.abs(Date.now() - Date.parse(h.changed_at)) < 60000, h)
}

async function lote() {
  const k = 'lote: ', body = { ids: ['t1'], action: 'assign', assignTo: 'bia' }
  let r = await chamar(LOTE, { ticket: { assigned_to: 'leo' }, body })
  igual(k + 'troca grava anterior e novo', par(r), [['t1', 'leo', 'bia', 'ana']])
  campos(k, r.h[0], 'Atribuição em lote')
  igual(k + 'uma gravação do chamado, e a ordem de sempre', r.escritas, ['update Ticket', 'create OwnerHistory', 'create ActivityLog'])
  igual(k + 'sem falha a resposta não muda', r.corpo, { updated: 1, success: true })
  igual(k + 'evento e sino de sempre', [r.log.map((l) => [l.action, l.user_id, l.details, l.visible_to_client]), r.avisos],
    [[['ticket_assigned', 'ana', { assigned_to: 'bia' }, false]], [['bia', 'Card atribuído a você']]])
  r = await chamar(LOTE, { ticket: { assignedTo: 'leo' }, body })
  igual(k + 'o anterior na outra grafia também conta', par(r), [['t1', 'leo', 'bia', 'ana']])
  r = await chamar(LOTE, { ticket: { assigned_to: 'bia' }, body })
  igual(k + 'repetir não grava, e mantém evento e sino', [par(r), r.log.length, r.avisos.length], [[], 1, 1])
  for (const v of ['', null, undefined]) {
    r = await chamar(LOTE, { ticket: { assigned_to: 'leo' }, body: { ...body, assignTo: v } })
    igual(k + 'retirar grava ' + JSON.stringify(v), [par(r), r.avisos], [[['t1', 'leo', null, 'ana']], []])
    r = await chamar(LOTE, { body: { ...body, assignTo: v } })
    igual(k + 'retirar de vazio não grava ' + JSON.stringify(v), par(r), [])
  }
  for (const [acao, extra] of [['archive', {}], ['set_priority', { priority: 'high' }], ['set_status', { status: 'resolvido' }]]) {
    r = await chamar(LOTE, { ticket: { assigned_to: 'leo' }, body: { ids: ['t1'], action: acao, ...extra } })
    igual(k + acao + ' não grava', [r.st, par(r)], [200, []])
  }
  r = await chamar(LOTE, { ...SESSAO, body })
  igual(k + 'autor pela sessão, e o evento e o sino não mudam', [par(r), r.log[0].user_id, r.avisos.map((a) => a[0])], [[['t1', null, 'bia', 'caio']], null, ['bia']])
  r = await chamar(LOTE, { ...SESSAO, headers: SESSAO.headers, user: { userId: 'ana' }, body })
  igual(k + 'com login vale o login', par(r), [['t1', null, 'bia', 'ana']])
  const cem = Array.from({ length: 100 }, (_, i) => ({ id: 'c' + i, assigned_to: i % 2 ? 'bia' : 'leo', status: 'triagem' }))
  const ids = cem.map((t) => t.id)
  r = await chamar(LOTE, { tickets: cem, ...SESSAO, body: { ...body, ids } })
  igual(k + '100 chamados: só os 50 que mudaram', [r.h.length, r.corpo.updated, new Set(r.h.map((x) => x.ticket_id)).size], [50, 100, 50])
  const sessoes = r.leituras.filter((n) => n === 'Sessao').length
  const um = (await chamar(LOTE, { ...SESSAO, body })).leituras.filter((n) => n === 'Sessao').length
  igual(k + '100 chamados leem a sessão tantas vezes quanto 1', sessoes, um)
  r = await chamar(LOTE, { body: { ...body, ids: ['t1', 't1'] } })
  igual(k + 'id repetido gera um registro', r.h.length, 1)
  r = await chamar(LOTE, { body: { ...body, ids: ['sumiu', 't1'] } })
  igual(k + 'chamado que não existe não gera registro', par(r), [['t1', null, 'bia', 'ana']])
  const dois = () => ['t1', 't2', 't3'].map((id) => ({ id, status: 'triagem' }))
  r = await chamar(LOTE, { tickets: dois(), quebra: ['t1', 't3'], body: { ...body, ids: ['t1', 't2', 't3'] } })
  igual(k + 'falha do histórico conta e não interrompe', [r.st, r.corpo, r.linhas.Ticket.map((t) => t.assigned_to), r.avisos.length], [200, { updated: 3, success: true, historico_falhas: 2 }, ['bia', 'bia', 'bia'], 3])
  r = await chamar(LOTE, { semModel: true, body })
  igual(k + 'sem o model, a atribuição vale e conta', [r.corpo, r.linhas.Ticket[0].assigned_to], [{ updated: 1, success: true, historico_falhas: 1 }, 'bia'])
  r = await chamar(LOTE, { tickets: dois(), naoSalva: ['t2'], body: { ...body, ids: ['t1', 't2', 't3'] } })
  igual(k + 'falha no meio: só o que foi salvo tem registro', [r.lancou, par(r).map((x) => x[0])], [true, ['t1']])
  r = await chamar(LOTE, { user: null, body })
  igual(k + 'chave sem pessoa não grava', [r.st, r.escritas], [401, []])
  r = await chamar(LOTE, { user: { id: 'leo' }, body })
  igual(k + 'nível user não grava', [r.st, r.escritas], [403, []])
}

async function status() {
  const limpar = { status: 'resolvido', clear_assignee: true }
  const voltou = { ticket: { status: 'resolvido' }, logs: [{ id: 'l', ticket_id: 't1', created_at: '2026', details: { assignee_cleared: 'leo' } }], body: { status: 'triagem' } }
  for (const [nome, marca] of STATUS) {
    const k = nome + ' status: '
    let r = await chamar(marca, { ticket: { assigned_to: 'leo' }, body: limpar })
    igual(k + 'resolver tirando grava a retirada', par(r), [['t1', 'leo', null, 'ana']])
    campos(k, r.h[0], 'Retirado ao resolver')
    igual(k + 'uma gravação do chamado, e a ordem de sempre', r.escritas, ['update Ticket', 'create OwnerHistory', 'create ActivityLog'])
    ok(k + 'sem falha a resposta não muda', JSON.stringify(Object.keys(r.corpo)) === '["success","data"]' && r.corpo.data.status === 'resolvido', r.corpo)
    igual(k + 'evento e sino de sempre', [r.log.map((l) => [l.action, l.user_id, l.details.assignee_cleared, l.visible_to_client]), r.avisos],
      [[['ticket_completed', 'ana', 'leo', true]], [['leo', 'Ticket concluído']]])
    r = await chamar(marca, { ticket: { assignedTo: 'leo' }, body: limpar })
    igual(k + 'o anterior na outra grafia também conta', par(r), [['t1', 'leo', null, 'ana']])
    r = await chamar(marca, voltou)
    igual(k + 'reabrir devolvendo grava a volta', [par(r), r.linhas.Ticket[0].assigned_to], [[['t1', null, 'leo', 'ana']], 'leo'])
    ok(k + 'reabrir tem o motivo dele', r.h[0] && r.h[0].reason === 'Devolvido ao reabrir', r.h)
    r = await chamar(marca, { ...voltou, ticket: { status: 'resolvido', assigned_to: 'bia' } })
    igual(k + 'reabrir com responsável não troca nem grava', par(r), [])
    r = await chamar(marca, { ...voltou, logs: [] })
    igual(k + 'reabrir sem ninguém a devolver não grava', par(r), [])
    r = await chamar(marca, { ticket: { assigned_to: 'leo' }, body: { status: 'resolvido' } })
    igual(k + 'resolver mantendo não grava', par(r), [])
    r = await chamar(marca, { body: limpar })
    igual(k + 'resolver tirando de vazio não grava', par(r), [])
    r = await chamar(marca, { ticket: { assigned_to: 'leo' }, body: { status: 'em_atendimento', clear_assignee: true } })
    igual(k + 'mudar status comum não grava', [r.st, par(r)], [200, []])
    r = await chamar(marca, { ticket: { assigned_to: 'leo', status: 'resolvido' }, body: limpar })
    igual(k + 'mesmo status não grava', [r.st, r.escritas], [200, []])
    r = await chamar(marca, { ticket: { quadro: 'dev', assigned_to: 'leo' }, body: limpar })
    igual(k + 'card do quadro Dev é recusado e não grava', [r.st, r.escritas], [409, []])
    r = await chamar(marca, { ticket: { assigned_to: 'leo' }, naoSalva: ['t1'], body: limpar })
    igual(k + 'chamado que não salvou não gera histórico', par(r), [])
    r = await chamar(marca, { ...SESSAO, ticket: { assigned_to: 'leo' }, body: limpar })
    igual(k + 'autor pela sessão, e o evento e o sino não mudam', [par(r), r.log[0].user_id, r.avisos.map((a) => a[0])], [[['t1', 'leo', null, 'caio']], null, ['leo']])
    r = await chamar(marca, { headers: SESSAO.headers, ticket: { assigned_to: 'leo' }, body: limpar })
    igual(k + 'com login vale o login', par(r), [['t1', 'leo', null, 'ana']])
    for (const [caso, o] of [['recusa', { quebra: true }], ['sem o model', { semModel: true }]]) {
      r = await chamar(marca, { ...o, ticket: { assigned_to: 'leo' }, body: limpar })
      igual(k + `falha do histórico (${caso}) mantém a troca, o evento e o sino`, [r.st, r.corpo.success, r.corpo.historico_gravado, r.corpo.data.status, r.linhas.Ticket[0].assigned_to, r.log.length, r.avisos.length], [200, true, false, 'resolvido', null, 1, 1])
    }
    r = await chamar(marca, { quebra: true, ticket: { assigned_to: 'leo' }, body: { status: 'resolvido' } })
    ok(k + 'sem troca não há falha a avisar', !('historico_gravado' in r.corpo), r.corpo)
    r = await chamar(marca, { user: null, ticket: { assigned_to: 'leo' }, body: limpar })
    igual(k + 'chave sem pessoa não grava', [r.st, r.escritas], [401, []])
  }
}

async function escalar() {
  const k = 'escalar: ', body = { to_user_id: 'bia', reason: 'ajuda' }
  let r = await chamar(ESCALAR, { ticket: { assigned_to: 'leo' }, body })
  igual(k + 'grava como antes', par(r), [['t1', 'leo', 'bia', 'ana']])
  campos(k, r.h[0], 'ajuda')
  igual(k + 'evento, sino e resposta de sempre', [r.log.map((l) => [l.action, l.user_id]), r.avisos, Object.keys(r.corpo)], [[['ticket_escalated', 'ana']], [['bia', 'Chamado escalado para você']], ['success', 'data']])
  r = await chamar(ESCALAR, { ...SESSAO, ticket: { assigned_to: 'leo' }, body })
  igual(k + 'autor pela sessão no registro e no evento, e quem recebe é avisado', [par(r), r.log[0].user_id, r.avisos], [[['t1', 'leo', 'bia', 'caio']], 'caio', [['bia', 'Chamado escalado para você']]])
  r = await chamar(ESCALAR, { headers: SESSAO.headers, ticket: { assigned_to: 'leo' }, body })
  igual(k + 'com login vale o login', par(r), [['t1', 'leo', 'bia', 'ana']])
  r = await chamar(ESCALAR, { ticket: { assigned_to: 'bia' }, body })
  igual(k + 'repetir a pessoa não grava troca, e mantém o evento com o motivo', [par(r), r.log[0].details.reason, r.avisos.length], [[], 'ajuda', 1])
  r = await chamar(ESCALAR, { body })
  igual(k + 'chamado sem responsável grava de ninguém', par(r), [['t1', null, 'bia', 'ana']])
  for (const o of [{ quebra: true }, { semModel: true }]) {
    r = await chamar(ESCALAR, { ...o, ticket: { assigned_to: 'leo' }, body })
    igual(k + 'falha do histórico mantém a escalação e avisa ' + Object.keys(o)[0], [r.st, r.corpo?.historico_gravado, r.corpo?.data?.assigned_to, r.log.length, r.avisos.length], [200, false, 'bia', 1, 1])
  }
}

async function telas() {
  const T = await importarTela('lib/tickets/atribuicao.ts')
  igual('lote: o aviso conta os chamados', [{}, null, undefined, { historico_falhas: 0 }, { historico_falhas: 1 }, { historico_falhas: 3 }].map(T.avisoDoLote),
    [null, null, null, null, 'O histórico de 1 chamado não foi gravado.', 'O histórico de 3 chamados não foi gravado.'])
  const ditos = []
  const t = (x) => ditos.push([x.title, x.variant])
  igual('avisa só na falha explícita', [{ historico_gravado: false }, { success: true }, null, { historico_gravado: true }].map((r) => T.avisarSemHistorico(r, t)), [true, false, false, false])
  igual('  com o mesmo texto das outras telas', ditos, [[T.AVISO_SEM_HISTORICO, 'destructive']])
  const kb = semComentarios('_components/kanban/kanban-board.tsx'), K = 'avisarSemHistorico(await ticketsApi.patchStatus('
  ok('quadro: lote avisa', vezes(kb, 'const avisoLote = avisoDoLote(j);') === 1 && vezes(kb, 'description: avisoLote,') === 1)
  ok('quadro: três caminhos de status avisam', vezes(kb, K) === 3)
  ok('quadro: resolver avisa no lugar do sucesso', vezes(kb, 'if (!avisarSemHistorico(resposta, toast)) toast({') === 1)
  const fc = semComentarios('_components/tickets/ticket-actions-card.tsx')
  ok('ficha: os dois caminhos de status avisam', vezes(fc, K) === 2)
  ok('ficha: escalar avisa no lugar do sucesso', vezes(fc, 'if (!avisarSemHistorico(resposta, toast)) toast({ title: "Ticket escalado"') === 1)
  for (const f of ['all', 'public']) {
    ok('tabela ' + f + ' avisa', vezes(semComentarios(`_components/admin/${f}-tickets-table.tsx`), 'avisarSemHistorico(await res.json().catch(() => null), toast)') === 1)
  }
  ok('histórico: o evento do lote não mostra o id', vezes(semComentarios('_components/tickets/ticket-timeline.tsx'), "if (evt.action === 'ticket_assigned') return null") === 1)
}

lote().then(status).then(escalar).then(telas).then(() => {
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}).catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
