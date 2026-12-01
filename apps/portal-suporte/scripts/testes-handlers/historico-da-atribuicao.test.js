// Histórico da atribuição (30/11/2026): PATCH e POST /tickets/:id/assign gravam
// a troca em OwnerHistory, e as telas tratam confirmação e falha.
// Roda com: node historico-da-atribuicao.test.js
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

// O schema publicado (conferido em produção em 30/11/2026): sete textos, nenhum
// obrigatório. A regra é a de zodFromJsonSchema: opcional aceita null e ausência,
// e qualquer outro tipo é recusado.
const CAMPOS = ['id', 'reason', 'ticket_id', 'changed_at', 'to_user_id', 'from_user_id', 'changed_by_id']
function valida(d) {
  for (const c of CAMPOS) if (d[c] !== undefined && d[c] !== null && typeof d[c] !== 'string') throw new Error('Validation failed: ' + c)
}

const ROTAS = [['PATCH', '386 tickets PATCH /tickets/:id/assign ('], ['POST', '400 tickets POST /tickets/:id/assign (']]
const ESCALAR = '405 tickets POST /tickets/:id/escalate ('
const LER = '369 tickets GET /tickets/:id/owner-history ('

async function chamar(marca, o = {}) {
  const linhas = { Ticket: [{ id: 't1', ticket_number: 'T1', title: 'x', status: 'triagem', ...o.ticket }], OwnerHistory: [], PushNaFila: [],
    Profile: [{ id: 'ana', role: 'support', full_name: 'Ana' }, { id: 'bia', role: 'support', full_name: 'Bia' }, { id: 'ze', role: 'user' }, { id: 'off', role: 'admin', active: false }],
    Sessao: [{ id: 'ses_s1', verificador: 'v', user_id: 'bia' }], PushInscricao: [{ id: 'p', user_id: 'bia' }], ...o.linhas }
  const escritas = [], avisos = [], leituras = []
  const modelo = (n) => ({
    findMany: async (f) => camadaFindMany(linhas[n] || [], f),
    findById: async (id) => { leituras.push(n); const r = (linhas[n] || []).find((l) => l.id === id); return r ? { ...r } : null },
    create: async (d) => {
      if (n === 'OwnerHistory') { if (o.quebra) throw new Error('fora do ar'); valida(d) }
      escritas.push('create ' + n); const r = { id: n + escritas.length, ...d }; (linhas[n] ||= []).push(r); return { ...r }
    },
    update: async (id, p) => {
      if (o.quebraUpdate) throw new Error('not found')
      escritas.push('update ' + n); const r = linhas[n].find((l) => l.id === id); Object.assign(r, p); return { ...r }
    },
  })
  const models = {}
  for (const n of ['Ticket', 'OwnerHistory', 'Profile', 'Sessao', 'ActivityLog', 'PushInscricao', 'PushPreferencia', 'PushNaFila']) models[n] = modelo(n)
  if (o.semModel) delete models.OwnerHistory
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  const ctx = { models, params: { id: 't1' }, body: o.body ?? { assignee_id: 'bia' }, query: {}, headers: o.headers || {},
    user: 'user' in o ? o.user : { id: 'ana' }, reply, notify: async (n) => { avisos.push([n.userId, n.title, n.severity]) } }
  await carregarHandler(marca)(ctx)
  return { st, corpo, escritas, avisos, leituras, linhas, h: linhas.OwnerHistory, push: linhas.PushNaFila }
}
const par = (r) => r.h.map((x) => [x.from_user_id, x.to_user_id, x.changed_by_id])
const SESSAO = { user: undefined, headers: { 'x-portal-sessao': 's1.v' } }

async function servidor() {
  for (const [nome, marca] of ROTAS) {
    const k = (t) => nome + ' ' + t
    let r = await chamar(marca)
    igual(k('definir grava de ninguém para a pessoa'), par(r), [[null, 'bia', 'ana']])
    igual(k('um registro por troca, e o chamado gravado uma vez'), r.escritas.filter((e) => !/Push/.test(e)), ['update Ticket', 'create OwnerHistory'])
    igual(k('registro com os campos da escalação'), Object.keys(r.h[0]).sort(), [...CAMPOS].sort())
    ok(k('o registro é do chamado, sem motivo'), r.h[0].ticket_id === 't1' && r.h[0].reason === null, r.h[0])
    ok(k('a hora é do servidor'), Math.abs(Date.now() - Date.parse(r.h[0].changed_at)) < 60000, r.h[0].changed_at)
    ok(k('sem falha a resposta não muda'), r.st === 200 && !('historico_gravado' in r.corpo) && r.corpo.assigned_to === 'bia', r.corpo)
    r = await chamar(marca, { ticket: { assigned_to: 'ana' }, body: { assignee_id: 'bia', force: true } })
    igual(k('trocar com confirmação grava anterior e novo'), par(r), [['ana', 'bia', 'ana']])
    r = await chamar(marca, { ticket: { assignedTo: 'ana' }, body: { assignee_id: 'bia', force: true } })
    igual(k('o anterior na outra grafia também conta'), par(r), [['ana', 'bia', 'ana']])
    r = await chamar(marca, { ticket: { assigned_to: 'ana' } })
    igual(k('trocar sem confirmação é 409 e não grava'), [r.st, par(r), r.escritas], [409, [], []])
    r = await chamar(marca, { ticket: { assigned_to: 'bia' }, body: { assignee_id: null } })
    igual(k('retirar grava de quem era para ninguém'), par(r), [['bia', null, 'ana']])
    r = await chamar(marca, { ticket: { assigned_to: 'bia' } })
    igual(k('repetir a mesma pessoa não grava'), [r.st, par(r)], [200, []])
    igual(k('repetir continua avisando, como antes'), r.avisos.length, 1)
    for (const v of [null, '']) {
      r = await chamar(marca, { body: { assignee_id: v } })
      igual(k('retirar de vazio não grava ' + JSON.stringify(v)), [r.st, par(r)], [200, []])
    }
    r = await chamar(marca, { ticket: { assigned_to: 'bia' }, body: {} })
    igual(k('corpo sem o campo retira o responsável, e grava'), par(r), [['bia', null, 'ana']])
    r = await chamar(marca, { ticket: { assigned_to: 'ana', status: 'resolvido' } })
    igual(k('chamado resolvido troca sem confirmação e grava'), par(r), [['ana', 'bia', 'ana']])
    r = await chamar(marca, { ticket: { quadro: 'dev', status: 'em_desenvolvimento' },
      linhas: { Ticket: [{ id: 't1', quadro: 'dev', status: 'em_desenvolvimento' }, { id: 't2', quadro: 'dev', status: 'em_desenvolvimento', assigned_to: 'bia' }] } })
    igual(k('vaga ocupada não grava'), [r.st, r.escritas], [400, []])
    r = await chamar(marca, { quebraUpdate: true })
    igual(k('chamado que não salvou não gera histórico'), [r.st, par(r)], [404, []])

    r = await chamar(marca, SESSAO)
    igual(k('autor pela sessão quando falta o login'), par(r), [[null, 'bia', 'bia']])
    igual(k('o aviso com sessão continua igual'), r.avisos.map((a) => a[0]), ['bia'])
    r = await chamar(marca, { ...SESSAO, body: { assignee_id: 'ana' } })
    igual(k('o autor nunca é o destinatário por omissão'), par(r), [[null, 'ana', 'bia']])
    r = await chamar(marca, { user: { userId: 'ana' } })
    igual(k('autor pelo userId do login'), par(r), [[null, 'bia', 'ana']])
    r = await chamar(marca, { headers: SESSAO.headers })
    igual(k('com login e sessão, vale o login, sem ler a sessão'), [par(r), r.leituras.includes('Sessao')], [[[null, 'bia', 'ana']], false])
    for (const [caso, user, st] of [['chave sem pessoa', undefined, 401], ['nível user', { id: 'ze' }, 403], ['desativado', { id: 'off' }, 403]]) {
      r = await chamar(marca, { user })
      igual(k(caso + ' não grava'), [r.st, r.escritas], [st, []])
    }

    for (const [caso, o] of [['recusa', { quebra: true }], ['sem o model', { semModel: true }]]) {
      r = await chamar(marca, o)
      igual(k(`falha do histórico (${caso}) mantém a atribuição e avisa`), [r.st, r.linhas.Ticket[0].assigned_to, r.corpo.historico_gravado, r.corpo.id], [200, 'bia', false, 't1'])
      igual(k(`falha do histórico (${caso}) não segura os avisos`), [r.avisos.length, r.push.length], [1, 1])
    }
    r = await chamar(marca, { ticket: { assigned_to: 'bia' }, quebra: true })
    ok(k('sem mudança não há falha a avisar'), !('historico_gravado' in r.corpo), r.corpo)
    r = await chamar(marca)
    igual(k('sino e push de sempre'), [r.avisos, r.push.map((p) => [p.user_id, p.tipo])], [[['bia', 'Card atribuído a você', 'info']], [['bia', 'chamado_atribuido']]])
    r = await chamar(marca, { body: { assignee_id: 'ana' } })
    igual(k('quem se atribui não recebe aviso, e grava'), [r.avisos, par(r)], [[], [[null, 'ana', 'ana']]])
    r = await chamar(marca, { ticket: { assigned_to: 'bia' }, body: { assignee_id: null } })
    igual(k('retirar não avisa ninguém'), r.avisos, [])

    // O registro gravado é o que a tela de histórico já sabe ler.
    r = await chamar(marca, { ticket: { assigned_to: 'ana' }, body: { assignee_id: 'bia', force: true } })
    const lido = await chamar(LER, { linhas: { OwnerHistory: r.h } })
    igual(k('a leitura atual devolve os três nomes'), lido.corpo.data.map((d) => [d.from_user.name, d.to_user.name, d.changed_by.name]), [['Ana', 'Bia', 'Ana']])
  }
  const a = await chamar(ROTAS[0][1]), e = await chamar(ESCALAR, { body: { to_user_id: 'bia' } })
  igual('a escalação segue gravando os mesmos campos', Object.keys(e.h[0]).sort(), Object.keys(a.h[0]).sort())
}

async function telas() {
  const T = await importarTela('lib/tickets/atribuicao.ts')
  igual('histórico: só o aviso explícito é falha', [{ historico_gravado: false }, { historico_gravado: true }, {}, null, undefined].map(T.historicoFalhou), [true, false, false, false, false])
  const troca = { ticketId: 't1', novoId: 'bia', nomeAtual: 'Ana' }
  const pedidos = []
  const com = (f) => async (...a) => { pedidos.push(a); return f() }
  const erro = (status) => () => { throw Object.assign(new Error('msg ' + status), { status }) }
  igual('troca simples: um pedido, sem force', [await T.tentarTroca(com(() => ({})), troca, false), pedidos.pop()], [{ tipo: 'feito', semHistorico: false }, ['t1', 'bia', null]])
  igual('409 pede confirmação', await T.tentarTroca(com(erro(409)), troca, false), { tipo: 'confirmar' })
  await T.tentarTroca(com(() => ({})), troca, true)
  igual('confirmado reenvia com force', pedidos.pop(), ['t1', 'bia', { force: true }])
  igual('409 depois de confirmar é erro, não pergunta de novo', await T.tentarTroca(com(erro(409)), troca, true), { tipo: 'erro', mensagem: 'msg 409' })
  igual('outro erro aparece com o motivo', await T.tentarTroca(com(erro(400)), troca, false), { tipo: 'erro', mensagem: 'msg 400' })
  igual('falha sem motivo tem texto próprio', await T.tentarTroca(com(() => { throw 1 }), troca, false), { tipo: 'erro', mensagem: 'Tente novamente.' })
  igual('histórico que falhou é avisado', await T.tentarTroca(com(() => ({ historico_gravado: false })), troca, false), { tipo: 'feito', semHistorico: true })
  igual('a pergunta usa o nome, ou não inventa um', [T.perguntaDaTroca('Ana'), T.perguntaDaTroca(null)], ['Ana já é o responsável. Trocar?', 'Outra pessoa já é o responsável. Trocar?'])

  const hook = semComentarios('_hooks/use-troca-de-responsavel.tsx')
  ok('o diálogo confirma a troca pendente', vezes(hook, 'void executar(pendente, true)') === 1 && vezes(hook, "if (d.tipo === 'confirmar') { setPendente(troca); setAberto(true); return }") === 1)
  ok('o nome não some enquanto o diálogo fecha', vezes(hook, 'setPendente(') === 1 && vezes(hook, 'setAberto(false)') === 2)
  ok('o hook avisa histórico e erro', vezes(hook, 'if (d.semHistorico) toast({ title: AVISO_SEM_HISTORICO') === 1 && vezes(hook, 'description: d.mensagem') === 1)
  ok('o hook avisa a tela que trocou', vezes(hook, '    aoTrocar(troca)\n') === 1)
  const ficha = semComentarios('_components/tickets/ticket-actions-card.tsx'), tabela = semComentarios('_components/admin/all-tickets-table.tsx')
  ok('a ficha usa a troca com confirmação', vezes(ficha, 'trocar({') === 1 && vezes(ficha, '{dialogoDaTroca}') === 1 && !ficha.includes('ticketsApi.assign'))
  ok('a tabela usa a troca com confirmação', vezes(tabela, 'trocar({') === 1 && vezes(tabela, '{dialogo}') === 1 && !tabela.includes('/assign'))
  ok('a tabela mostra o responsável novo', vezes(tabela, 'setTrocas((antes) => ({ ...antes, [ticketId]:') === 1 && vezes(tabela, 'responsavelDe(ticket)?.') === 2)
  ok('o quadro avisa', vezes(semComentarios('_components/kanban/kanban-board.tsx'), 'toast(historicoFalhou(resposta)') === 1)
  ok('o wizard avisa', vezes(semComentarios('_components/kanban/create-ticket-wizard.tsx'), 'if (historicoFalhou(resposta)) toast(') === 1)
  ok('o quadro Dev avisa', vezes(semComentarios('(admin)/admin/kanban-dev/page.tsx'), 'if (historicoFalhou(resposta)) setErroResp(AVISO_SEM_HISTORICO)') === 1)
  const view = semComentarios('(admin)/admin/tickets/view/client.tsx')
  ok('o histórico relê depois da troca', vezes(view, 'setVersaoDoHistorico((v) => v + 1)') === 1 && vezes(view, 'versao={versaoDoHistorico}') === 1)
  const tl = semComentarios('_components/tickets/ticket-timeline.tsx')
  ok('a releitura depende da versão', vezes(tl, '}, [load, versao])') === 1)
  ok('falha de leitura não vira histórico vazio', vezes(tl, 'falhou && events.length === 0 ? (\n        avisoDeFalha') === 1 && vezes(tl, 'if (minha === leitura.current) setFalhou(true)') === 2)
  ok('qualquer das duas leituras reprova', vezes(tl, 'if (!evtRes.ok || !ownerRes.ok || !evtJson.success || !ownerJson.success) throw') === 1)
  ok('só a leitura mais nova escreve', vezes(tl, 'if (minha !== leitura.current) return') === 2)
  ok('há como tentar de novo', vezes(tl, 'onClick={() => void load()}') === 1)
}

servidor().then(telas).then(() => {
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}).catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
