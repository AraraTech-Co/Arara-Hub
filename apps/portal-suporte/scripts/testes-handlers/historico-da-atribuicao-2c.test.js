// Histórico da atribuição, fatia 2C (01/12/2026): desativar membro grava a
// retirada de cada chamado em OwnerHistory.
// Roda com: node historico-da-atribuicao-2c.test.js
const { carregarHandler } = require('./_carregar')
const { camadaFindMany } = require('./_camada')
const { registrarTS, importarTela } = require('./_tela')
registrarTS()
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)
const CAMPOS = ['id', 'reason', 'ticket_id', 'changed_at', 'to_user_id', 'from_user_id', 'changed_by_id']

async function desativar(tickets, o = {}) {
  const linhas = tickets.map((t) => ({ ...t })), h = [], ordem = [], outros = []
  const fora = (n, m) => ({ findMany: async () => [], findById: async () => null, create: async (d) => { outros.push(n); return d }, update: async () => ({}), delete: async () => ({}), ...m })
  const models = {
    Profile: fora('Profile', { findById: async (id) => ({ id, role: { eu: 'master', caio: 'admin' }[id] || 'support' }) }),
    Ticket: fora('Ticket', {
      findMany: async (f) => camadaFindMany(linhas, f).map((l) => ({ ...l })),
      update: async (id, p) => {
        if ((o.recusa || []).includes(id)) throw new Error('recusado')
        ordem.push('chamado ' + id); Object.assign(linhas.find((l) => l.id === id), p)
      },
    }),
    OwnerHistory: fora('OwnerHistory', {
      create: async (d) => {
        for (const c of CAMPOS) if (d[c] !== undefined && d[c] !== null && typeof d[c] !== 'string') throw new Error('Validation failed: ' + c)
        if (o.quebra === true || (o.quebra || []).includes(d.ticket_id)) throw new Error('fora do ar')
        ordem.push('historico ' + d.ticket_id); h.push({ id: 'h' + h.length, ...d })
      },
    }),
    ActivityLog: fora('ActivityLog'), TicketCoAssignee: fora('Co'), TeamMember: fora('Time'),
    Sessao: fora('Sessao', { findById: async (id) => (id === 'ses_s1' ? { id, verificador: 'v', user_id: 'caio' } : null) }),
  }
  if (o.semModel) delete models.OwnerHistory
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  await carregarHandler('490j profiles POST /admin/membros/:id/ativacao')({ models, params: { id: 'sup' }, body: { active: o.ativar === true }, query: {},
    headers: o.headers || {}, user: 'user' in o ? o.user : { id: 'eu' }, reply, notify: async () => { outros.push('sino') } })
  return { st, d: corpo.data || {}, h, ordem, outros, presos: linhas.filter((l) => l.assigned_to === 'sup' || l.assignedTo === 'sup').length }
}
const par = (r) => r.h.map((x) => [x.ticket_id, x.from_user_id, x.to_user_id, x.changed_by_id])
const dela = (i) => ({ id: 'd' + i, assigned_to: 'sup' })
const serie = (n) => Array.from({ length: n }, (_, i) => dela(i))

async function rodar() {
  let r = await desativar([dela(0), { id: 'x', assigned_to: 'outro' }])
  igual('grava a retirada, com quem desativou', par(r), [['d0', 'sup', null, 'eu']])
  igual('registro com os sete campos', Object.keys(r.h[0]).sort(), [...CAMPOS].sort())
  ok('motivo e hora do servidor', r.h[0].reason === 'Membro desativado' && Math.abs(Date.now() - Date.parse(r.h[0].changed_at)) < 60000, r.h[0])
  igual('depois de soltar o chamado', r.ordem, ['chamado d0', 'historico d0'])
  igual('sem falha a resposta não ganha campo', 'historico_falhas' in r.d, false)
  igual('não cria outro evento nem avisa', r.outros, [])
  r = await desativar([{ id: 'a', assignedTo: 'sup' }, { id: 'b', assigned_to: 'sup', assignedTo: 'sup' }])
  igual('a grafia antiga também, uma vez cada', par(r).sort(), [['a', 'sup', null, 'eu'], ['b', 'sup', null, 'eu']])
  r = await desativar(serie(1200))
  igual('1200 chamados: um registro para cada', [r.h.length, new Set(r.h.map((x) => x.ticket_id)).size, r.d.chamados_liberados, r.presos], [1200, 1200, 1200, 0])
  r = await desativar([{ id: 'a', assigned_to: 'outro', assignedTo: 'sup' }])
  igual('chamado de outro não gera registro', par(r), [])
  r = await desativar(serie(3), { recusa: ['d1'] })
  igual('chamado que não foi solto não gera registro', [r.h.map((x) => x.ticket_id), r.d.chamados_nao_liberados], [['d2', 'd0'], 1])
  r = await desativar(serie(600), { quebra: ['d1', 'd550'] })
  igual('histórico que falha é contado, e nenhum chamado fica preso', [r.d.chamados_liberados, r.d.historico_falhas, r.h.length, r.presos, 'chamados_nao_liberados' in r.d, 'liberacao_incompleta' in r.d], [600, 2, 598, 0, false, false])
  r = await desativar(serie(3), { semModel: true })
  igual('sem o model, libera tudo e conta', [r.st, r.d.chamados_liberados, r.d.historico_falhas, r.presos], [200, 3, 3, 0])
  r = await desativar(serie(1), { user: null, headers: { 'x-portal-sessao': 's1.v' } })
  igual('autor pela sessão', par(r), [['d0', 'sup', null, 'caio']])
  r = await desativar(serie(1), { headers: { 'x-portal-sessao': 's1.v' } })
  igual('com login vale o login', par(r), [['d0', 'sup', null, 'eu']])
  r = await desativar(serie(2), { ativar: true })
  igual('reativar não grava', r.h, [])
  for (const [caso, user, st] of [['support', { id: 'ze' }, 403], ['chave sem pessoa', null, 401]]) {
    r = await desativar(serie(1), { user })
    igual(caso + ' não grava', [r.st, r.ordem], [st, []])
  }

  const T = await importarTela('lib/membro-desativado.ts')
  const A = (x) => { const a = T.avisoDaDesativacao(x); return [a.texto, a.alerta] }
  igual('tela: histórico que falhou é alerta', A({ chamados_liberados: 3, historico_falhas: 2 }), ['3 chamados voltaram para a fila sem responsável. O histórico de 2 chamados não foi gravado.', true])
  igual('tela: sem falha, o texto de sempre', A({ chamados_liberados: 3 }), ['3 chamados voltaram para a fila sem responsável.', false])

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}
rodar().catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
