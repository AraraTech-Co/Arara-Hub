// Desativar membro libera TODOS os chamados da pessoa (01/12/2026).
// Roda com: node membro-ativacao-todos.test.js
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

async function desativar(tickets, o = {}) {
  const linhas = tickets.map((t) => ({ ...t })), leituras = [], escritas = [], revogadas = []
  const fora = (m) => ({ findMany: async () => [], findById: async () => null, update: async () => ({}), delete: async () => ({}), ...m })
  const models = {
    Profile: fora({ findById: async (id) => ({ id, role: id === 'eu' ? 'master' : 'support', full_name: id }) }),
    Ticket: fora({
      findMany: async (f) => {
        leituras.push(f)
        if (leituras.length > 60) throw new Error('laço sem fim')
        if (o.quebraNa === leituras.length) throw new Error('fora do ar')
        return camadaFindMany(linhas, f).map((l) => ({ ...l }))
      },
      update: async (id, p) => {
        if ((o.recusa || []).includes(id)) throw new Error('recusado')
        escritas.push([id, p]); Object.assign(linhas.find((l) => l.id === id), p)
        if (o.aoEscrever) o.aoEscrever(escritas.length, linhas)
      },
    }),
    TicketCoAssignee: fora(), TeamMember: fora(),
    Sessao: fora({ findMany: async () => [{ id: 's', user_id: 'sup' }], update: async (id) => { revogadas.push(id) } }),
  }
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  await carregarHandler('490j profiles POST /admin/membros/:id/ativacao')({ models, params: { id: 'sup' }, body: { active: o.ativar === true }, query: {}, headers: {}, user: { id: 'eu' }, reply })
  const com = (c) => linhas.filter((l) => String(l[c]) === 'sup').length
  return { st, d: corpo.data, linhas, leituras, escritas, revogadas, presos: com('assigned_to') + com('assignedTo') }
}
const serie = (n, f) => Array.from({ length: n }, (_, i) => f(i))
const dela = (i) => ({ id: 'd' + i, assigned_to: 'sup' })
const outra = (i) => ({ id: 'o' + i, assigned_to: 'outro' })

async function rodar() {
  let r
  for (const n of [0, 1, 499, 500, 501, 1000, 1700]) {
    r = await desativar(serie(n, dela))
    igual(`${n} chamados: todos liberados`, [r.st, r.d.chamados_liberados, r.presos], [200, n, 0])
  }
  ok('sem pendência a resposta não ganha campo', !('chamados_nao_liberados' in r.d) && !('liberacao_incompleta' in r.d), r.d)
  igual('cada chamado é gravado uma vez', new Set(r.escritas.map((e) => e[0])).size, r.escritas.length)
  igual('grava só o responsável', r.escritas[0][1], { assigned_to: null })
  ok('toda leitura pede só os da pessoa, com limite', r.leituras.every((f) => (f.assigned_to === 'sup' || f.assignedTo === 'sup') && f.limit === 500), r.leituras[0])
  ok('1700 chamados: até 6 leituras', r.leituras.length <= 6, r.leituras.length)
  r = await desativar([dela(0), dela(1)].concat(serie(1500, outra)))
  igual('os antigos, atrás de 1500 de outros, são liberados', [r.d.chamados_liberados, r.presos, r.linhas.filter((l) => l.assigned_to === 'outro').length], [2, 0, 1500])
  r = await desativar([{ id: 'a', assigned_to: 'sup', status: 'fechado', quadro: 'dev', title: 'x' }])
  igual('encerrado e do quadro Dev também, sem tocar no resto', r.linhas[0], { id: 'a', assigned_to: null, status: 'fechado', quadro: 'dev', title: 'x' })
  r = await desativar([{ id: 'a', assignedTo: 'sup' }, { id: 'b', assigned_to: 'sup', assignedTo: 'sup' }])
  igual('a grafia antiga é liberada de verdade, e conta uma vez', [r.d.chamados_liberados, r.presos, r.escritas.length], [2, 0, 2])
  r = await desativar([{ id: 'a', assigned_to: 'outro', assignedTo: 'sup' }, dela(1)])
  igual('quem manda é o campo atual: chamado de outro não é tocado', [r.linhas[0].assigned_to, r.d.chamados_liberados, r.escritas.length], ['outro', 1, 1])

  const recusa = serie(600, (i) => 'd' + (i + 50))
  r = await desativar(serie(1300, dela), { recusa })
  igual('recusados não seguram os demais, e são contados', [r.d.chamados_liberados, r.d.chamados_nao_liberados, r.presos, 'liberacao_incompleta' in r.d], [700, 600, 600, false])
  r = await desativar(serie(3, dela), { recusa: ['d0', 'd1', 'd2'] })
  igual('tudo recusado termina e diz', [r.st, r.d.chamados_liberados, r.d.chamados_nao_liberados], [200, 0, 3])
  r = await desativar(serie(900, dela), { quebraNa: 2 })
  igual('leitura que falha no meio avisa, e o resto da desativação segue', [r.st, r.d.chamados_liberados, r.d.liberacao_incompleta, r.revogadas], [200, 500, true, ['s']])
  r = await desativar(serie(700, dela), { aoEscrever: (n, l) => { if (n === 10) l.push({ id: 'novo', assigned_to: 'sup' }) } })
  igual('chamado atribuído durante a desativação também é liberado', [r.d.chamados_liberados, r.presos], [701, 0])
  r = await desativar(serie(5, dela), { ativar: true })
  igual('reativar não lê nem toca em chamado', [r.leituras.length, r.escritas.length], [0, 0])

  const T = await importarTela('lib/membro-desativado.ts')
  const A = (x) => { const a = T.avisoDaDesativacao(x); return [a.texto, a.alerta] }
  igual('tela: um', A({ chamados_liberados: 1 }), ['1 chamado voltou para a fila sem responsável.', false])
  igual('tela: vários', A({ chamados_liberados: 2 }), ['2 chamados voltaram para a fila sem responsável.', false])
  for (const v of [undefined, null, {}, { chamados_liberados: 0 }]) igual('tela: nenhum ' + JSON.stringify(v), A(v), ['Não havia chamado atribuído a essa pessoa.', false])
  igual('tela: parte não liberada é alerta', A({ chamados_liberados: 2, chamados_nao_liberados: 1 }), ['2 chamados voltaram para a fila sem responsável. 1 chamado continua com essa pessoa.', true])
  igual('tela: incompleta é alerta, e não diz que não havia', A({ liberacao_incompleta: true }), ['A liberação parou no meio: confira os chamados dessa pessoa.', true])
  const um = semComentarios('_components/admin/users-manager.tsx')
  ok('tela: Membros usa o aviso', um.includes('const aviso = avisoDaDesativacao(r?.data)') && um.includes('description: aviso.texto,') && um.includes("aviso.alerta ? { variant: 'destructive' as const } : {}"))

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}
rodar().catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
