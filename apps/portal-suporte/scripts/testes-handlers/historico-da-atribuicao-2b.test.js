// Histórico da atribuição, fatia 2B (01/12/2026): criar e mover no quadro Dev e
// chamado pelo WhatsApp gravam o responsável em OwnerHistory.
// Roda com: node historico-da-atribuicao-2b.test.js
const { carregarHandler } = require('./_carregar')
const { camadaFindMany } = require('./_camada')
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)

const CAMPOS = ['id', 'reason', 'ticket_id', 'changed_at', 'to_user_id', 'from_user_id', 'changed_by_id']
const CRIAR = '392 tickets POST /dev/tickets ('
const MOVER = '393 tickets POST /dev/tickets/:id/mover ('
const WA = '471 whatsapp POST /whatsapp/:id/ticket ('
const SESSAO = { user: null, headers: { 'x-portal-sessao': 's1.v' } }

async function chamar(marca, o = {}) {
  const linhas = {
    Ticket: (o.tickets || []).map((t) => ({ ...t })), OwnerHistory: [], ActivityLog: [], Sessao: [{ id: 'ses_s1', verificador: 'v', user_id: 'caio' }],
    Profile: ['ana', 'bia', 'caio'].map((id) => ({ id, role: 'master', full_name: id })).concat({ id: 'leo', role: 'support' }, { id: 'ze', role: 'user' }),
    WhatsAppConversation: o.conv ? [{ id: 'c1', status: 'open', ...o.conv }] : [],
  }
  const escritas = [], avisos = [], leituras = []
  const modelo = (n) => ({
    findMany: async (f) => camadaFindMany(linhas[n] ||= [], f).map((l) => ({ ...l })),
    findById: async (id) => { leituras.push(n); const r = (linhas[n] ||= []).find((l) => l.id === id); return r ? { ...r } : null },
    create: async (d) => {
      if (n === 'OwnerHistory') {
        for (const c of CAMPOS) if (d[c] !== undefined && d[c] !== null && typeof d[c] !== 'string') throw new Error('Validation failed: ' + c)
        if (o.quebra) throw new Error('fora do ar')
      }
      if (n === 'Ticket' && o.naoSalva) throw new Error('fora do ar')
      escritas.push('create ' + n); const r = { id: n + escritas.length, ...d }; (linhas[n] ||= []).push(r); return { ...r }
    },
    update: async (id, p) => {
      if (n === 'Ticket' && o.naoSalva) throw new Error('not found')
      escritas.push('update ' + n); const r = linhas[n].find((l) => l.id === id); Object.assign(r, p); return { ...r }
    },
    delete: async () => ({ ok: true }),
  })
  const models = new Proxy({}, { get: (_, n) => (typeof n !== 'string' || (o.semModel && n === 'OwnerHistory') ? undefined : modelo(n)) })
  let st = 200, corpo, lancou = false
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  try {
    await carregarHandler(marca)({ models, params: { id: o.id || (o.conv ? 'c1' : 't1') }, body: o.body, query: {}, headers: o.headers || {},
      user: 'user' in o ? o.user : { id: 'ana' }, reply, env: {}, secrets: {}, randomBytes: (n) => require('node:crypto').randomBytes(n).toString('hex'), notify: async (n) => { avisos.push([n.userId, n.title]) } })
  } catch (e) { lancou = true }
  return { st, corpo, lancou, escritas, avisos, leituras, t: linhas.Ticket, h: linhas.OwnerHistory, log: linhas.ActivityLog }
}
const par = (r) => r.h.map((x) => [x.from_user_id, x.to_user_id, x.changed_by_id])
const registro = (k, r, id, motivo) => {
  const h = r.h[0] || {}
  igual(k + 'registro com os sete campos', Object.keys(h).sort(), [...CAMPOS].sort())
  ok(k + 'é do chamado, com motivo e hora do servidor', h.ticket_id === id && h.reason === motivo && Math.abs(Date.now() - Date.parse(h.changed_at)) < 60000, h)
}
const depois = (r, antes) => { const i = r.escritas.indexOf('create OwnerHistory'); return i > 0 && r.escritas[i - 1] === antes && r.escritas.filter((e) => e === antes).length === 1 }

async function criar() {
  const k = 'criar Dev: ', body = { title: 'a', tipo: 'bug', assigned_to: 'bia' }
  let r = await chamar(CRIAR, { body })
  igual(k + 'com responsável grava de ninguém', [r.st, par(r)], [201, [[null, 'bia', 'ana']]])
  registro(k, r, r.t[0].id, 'Definido ao criar')
  ok(k + 'logo depois de criar, e o card gravado uma vez', depois(r, 'create Ticket'), r.escritas)
  igual(k + 'resposta, evento e avisos de sempre', [Object.keys(r.corpo), r.log.map((l) => [l.action, l.user_id]), r.avisos], [['success', 'data'], [['ticket_created', 'ana']], []])
  for (const v of [undefined, null, '']) {
    r = await chamar(CRIAR, { body: { ...body, assigned_to: v } })
    igual(k + 'sem responsável não grava ' + JSON.stringify(v), [r.st, par(r), 'historico_gravado' in r.corpo], [201, [], false])
  }
  r = await chamar(CRIAR, { ...SESSAO, body })
  igual(k + 'autor pela sessão', par(r), [[null, 'bia', 'caio']])
  r = await chamar(CRIAR, { body: { ...body, title: '' } })
  igual(k + 'recusado não grava', [r.st, r.escritas], [400, []])
  r = await chamar(CRIAR, { user: { id: 'leo' }, body })
  igual(k + 'nível support não grava', [r.st, r.escritas], [403, []])
  r = await chamar(CRIAR, { user: null, body })
  igual(k + 'chave sem pessoa não grava', [r.st, r.escritas], [401, []])
  r = await chamar(CRIAR, { naoSalva: true, body })
  igual(k + 'card que não salvou não gera histórico', par(r), [])
  for (const [caso, o] of [['recusa', { quebra: true }], ['sem o model', { semModel: true }]]) {
    r = await chamar(CRIAR, { ...o, body })
    igual(k + `falha do histórico (${caso}) mantém o card e avisa`, [r.st, r.corpo?.historico_gravado, r.corpo?.data?.assigned_to, r.t.length, r.log.length], [201, false, 'bia', 1, 1])
  }
}

async function mover() {
  const k = 'mover Dev: '
  const card = (x) => [{ id: 't1', quadro: 'dev', status: 'backlog', title: 'x', description: 'd', ...x }]
  const body = { status: 'em_desenvolvimento', assigned_to: 'bia' }
  let r = await chamar(MOVER, { tickets: card({ assigned_to: 'leo' }), body })
  igual(k + 'trocar grava anterior e novo', [r.st, par(r), r.t[0].assigned_to], [200, [['leo', 'bia', 'ana']], 'bia'])
  registro(k, r, 't1', 'Definido ao mover no quadro Dev')
  ok(k + 'logo depois de mover, e o card gravado uma vez', depois(r, 'update Ticket'), r.escritas)
  igual(k + 'resposta e evento de sempre', [Object.keys(r.corpo), r.log.map((l) => [l.action, l.user_id, l.visible_to_client])], [['success', 'data'], [['status_changed', 'ana', false]]])
  r = await chamar(MOVER, { tickets: card({ assignedTo: 'leo' }), body })
  igual(k + 'o anterior na outra grafia também conta', par(r), [['leo', 'bia', 'ana']])
  r = await chamar(MOVER, { tickets: card({}), body })
  igual(k + 'definir grava de ninguém', par(r), [[null, 'bia', 'ana']])
  r = await chamar(MOVER, { tickets: card({ assigned_to: 'bia' }), body })
  igual(k + 'repetir a pessoa não grava', [r.st, par(r)], [200, []])
  r = await chamar(MOVER, { tickets: card({ assigned_to: 'leo' }), body: { status: 'em_desenvolvimento' } })
  igual(k + 'mover sem trocar não grava', [r.st, par(r)], [200, []])
  // Mover sem exigir campos (03/12/2026): o responsável do corpo vale em qualquer
  // transição e em card migrado; quando ele muda de fato, o histórico grava.
  r = await chamar(MOVER, { tickets: card({ assigned_to: 'leo', status: 'pausado' }), body })
  igual(k + 'outra transição com responsável novo também grava', [r.st, par(r), r.t[0].assigned_to], [200, [['leo', 'bia', 'ana']], 'bia'])
  r = await chamar(MOVER, { tickets: card({ assigned_to: 'leo', migrado: true }), body })
  igual(k + 'card migrado com responsável novo também grava', [r.st, par(r), r.t[0].assigned_to], [200, [['leo', 'bia', 'ana']], 'bia'])
  r = await chamar(MOVER, { tickets: card({}), body: { status: 'em_desenvolvimento' } })
  igual(k + 'mover sem responsável nenhum não grava', [r.st, par(r), r.t[0].status], [200, [], 'em_desenvolvimento'])
  r = await chamar(MOVER, { tickets: card({}).concat({ id: 't2', quadro: 'dev', status: 'em_desenvolvimento', assigned_to: 'bia' }), body })
  igual(k + 'pessoa ocupada é recusado e não grava', [r.st >= 400, r.escritas], [true, []])
  r = await chamar(MOVER, { ...SESSAO, tickets: card({}), body })
  igual(k + 'autor pela sessão', par(r), [[null, 'bia', 'caio']])
  r = await chamar(MOVER, { user: { id: 'leo' }, tickets: card({}), body })
  igual(k + 'nível support não grava', [r.st, r.escritas], [403, []])
  r = await chamar(MOVER, { user: null, tickets: card({}), body })
  igual(k + 'chave sem pessoa não grava', [r.st, r.escritas], [401, []])
  r = await chamar(MOVER, { naoSalva: true, tickets: card({}), body })
  igual(k + 'card que não salvou não gera histórico', par(r), [])
  for (const [caso, o] of [['recusa', { quebra: true }], ['sem o model', { semModel: true }]]) {
    r = await chamar(MOVER, { ...o, tickets: card({}), body })
    igual(k + `falha do histórico (${caso}) mantém o movimento e avisa`, [r.st, r.corpo?.historico_gravado, r.t[0].status, r.t[0].assigned_to, r.log.length], [200, false, 'em_desenvolvimento', 'bia', 1])
  }
}

async function whatsapp() {
  const k = 'WhatsApp: ', body = { title: 'a', description: 'd' }
  let r = await chamar(WA, { conv: { assigned_to_id: 'bia' }, body })
  igual(k + 'nasce com quem atende a conversa, e grava', [r.st, par(r), r.t[0].assigned_to], [201, [[null, 'bia', 'ana']], 'bia'])
  registro(k, r, r.t[0].id, 'Definido ao criar')
  ok(k + 'logo depois de criar, e o chamado gravado uma vez', depois(r, 'create Ticket'), r.escritas)
  igual(k + 'resposta e eventos de sempre', [Object.keys(r.corpo.data), r.log.map((l) => l.action), r.avisos], [['id', 'ticket_number'], ['ticket_created', 'acompanhamento_aviso'], []])
  r = await chamar(WA, { conv: { assignedToId: 'bia' }, body })
  igual(k + 'a outra grafia também conta', par(r), [[null, 'bia', 'ana']])
  r = await chamar(WA, { conv: {}, body })
  igual(k + 'sem atendente nasce com quem criou, e grava', par(r), [[null, 'ana', 'ana']])
  r = await chamar(WA, { ...SESSAO, conv: {}, body })
  igual(k + 'sem responsável não grava', [r.st, par(r), r.t[0].assigned_to, 'historico_gravado' in r.corpo.data], [201, [], null, false])
  r = await chamar(WA, { ...SESSAO, conv: { assigned_to_id: 'bia' }, body })
  igual(k + 'autor pela sessão, e o evento não muda', [par(r), r.log[0].user_id, r.t[0].user_id], [[[null, 'bia', 'caio']], null, null])
  r = await chamar(WA, { headers: SESSAO.headers, conv: { assigned_to_id: 'bia' }, body })
  igual(k + 'com login vale o login', par(r), [[null, 'bia', 'ana']])
  for (const [caso, o, st] of [['sem título', { body: { title: '', description: 'd' } }, 400], ['conversa com chamado', { conv: { ticket_id: 'z' } }, 409], ['nível user', { user: { id: 'ze' } }, 403], ['chave sem pessoa', { user: null }, 401]]) {
    r = await chamar(WA, { conv: {}, body, ...o })
    igual(k + caso + ' não grava', [r.st, r.escritas], [st, []])
  }
  r = await chamar(WA, { naoSalva: true, conv: {}, body })
  igual(k + 'chamado que não salvou não gera histórico', par(r), [])
  for (const [caso, o] of [['recusa', { quebra: true }], ['sem o model', { semModel: true }]]) {
    r = await chamar(WA, { ...o, conv: { assigned_to_id: 'bia' }, body })
    igual(k + `falha do histórico (${caso}) mantém o chamado, o vínculo e avisa`, [r.st, r.corpo?.data?.historico_gravado, r.t.length, r.log.length, r.escritas.includes('update WhatsAppConversation')], [201, false, 1, 2, true])
  }
}

criar().then(mover).then(whatsapp).then(() => {
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}).catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
