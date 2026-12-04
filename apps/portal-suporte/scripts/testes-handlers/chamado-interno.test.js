// Chamado interno (PRD v3, item 6, 02/12/2026).
// O wizard manda `interno: true`; o servidor grava como veio, cria sem
// WhatsApp, e o quadro e a ficha devolvem o campo. As regras da tela (achar a
// "Arara Tech", o filtro) são o módulo `lib/tickets/interno.ts`, rodado aqui.
// Roda com: node chamado-interno.test.js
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
const QUADRO = '378 tickets GET /tickets/kanban ('
const FICHA = '363 tickets GET /tickets/:id ('
// O carregador sai com 0 ("PENDENTE") quando a marca não existe; aqui isso é falha.
{
  const s = fs.readFileSync(ARQ, 'utf8')
  for (const m of [CRIAR, QUADRO, FICHA]) if (!s.includes(m)) { console.log('FALHA rota ausente: ' + m); process.exit(1) }
}
const FONE = '(11) 98888-7777'

function camada(tickets = []) {
  const L = { Ticket: tickets.map((t) => ({ ...t })), TicketSequence: [], ActivityLog: [],
    Company: [{ id: 'c1', name: 'Arara Tech' }],
    Profile: [{ id: 'u1', role: 'support', full_name: 'Atendente Teste' }], Sessao: [] }
  const models = {}
  for (const n of Object.keys(L)) {
    models[n] = {
      findMany: async (f) => camadaFindMany(L[n], f).map((l) => ({ ...l })),
      findById: async (id) => { const r = L[n].find((l) => l.id === id); return r ? { ...r } : null },
      create: async (d) => { const r = { id: d.id || n + L[n].length, ...d }; L[n].push(r); return { ...r } },
      update: async (id, p) => { const r = L[n].find((l) => l.id === id); Object.assign(r, p); return { ...r } },
    }
  }
  return { L, models }
}

async function chamar(marca, c, o = {}) {
  const envios = []
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  await carregarHandler(marca)({
    models: c.models, params: o.params || {}, body: o.body || {}, query: o.query || {}, headers: {}, user: { id: 'u1' }, reply,
    notify: async () => {}, secrets: { get: async () => 'tok' },
    fetch: async (_u, req) => { envios.push(JSON.parse(req.body).message); return { status: 200 } },
    randomBytes: (n) => Buffer.alloc(n, 7).toString('hex'),
  })
  return { st, corpo, envios }
}

async function criar(body) {
  const c = camada()
  const r = await chamar(CRIAR, c, { body: { title: 'Teste', company_id: 'c1', ...body } })
  return { ...r, t: c.L.Ticket[0] || {}, acoes: c.L.ActivityLog.map((l) => l.action) }
}

async function rodar() {
  // ── Gravação ──────────────────────────────────────────────────────────────
  let r = await criar({ interno: true, protocolo_canal: 'nenhum' })
  igual('interno sem WhatsApp: cria, grava interno e não envia nada',
    [r.st, r.t.interno, r.envios.length, r.acoes], [201, true, 0, ['ticket_created']])

  r = await criar({ interno: true, contact_phone: FONE, protocolo_canal: 'whatsapp' })
  igual('interno com WhatsApp e protocolo WhatsApp: envia, como escolhido', [r.st, r.t.interno, r.envios.length, 'protocolo_canal' in r.t], [201, true, 1, false])

  // Item 7 (03/12): no interno, o servidor só envia com o pedido explícito.
  for (const [nome, extra] of [['sem o campo', {}], ['com "nenhum"', { protocolo_canal: 'nenhum' }], ['com valor desconhecido', { protocolo_canal: 'email' }]]) {
    r = await criar({ interno: true, contact_phone: FONE, ...extra })
    igual(`interno com telefone ${nome}: cria e não envia`, [r.st, r.t.interno, r.envios.length, !!r.t.acomp_codigo], [201, true, 0, true])
  }
  r = await criar({ interno: true, contact_phone: FONE, protocolo_canal: ' WhatsApp ' })
  igual('interno: "whatsapp" vale em qualquer caixa e com espaço', r.envios.length, 1)
  r = await criar({ interno: 'true', contact_phone: FONE })
  igual('só true é interno: "true" em texto envia como comum', r.envios.length, 1)

  r = await criar({ contact_phone: FONE })
  igual('chamado comum: sem o campo interno, como antes', [r.st, 'interno' in r.t, r.envios.length], [201, false, 1])
  r = await criar({ contact_phone: FONE, protocolo_canal: 'whatsapp' })
  igual('chamado comum com "whatsapp" explícito: envia', [r.st, r.envios.length], [201, 1])
  r = await criar({ contact_phone: FONE, protocolo_canal: 'nenhum' })
  igual('chamado comum com "nenhum": não envia', [r.st, r.envios.length], [201, 0])

  // ── Leitura: quadro e ficha ───────────────────────────────────────────────
  const BASE = [
    { id: 'ti', title: 'Interno', status: 'triagem', ticket_number: 'TCK1', interno: true, created_at: '2026-12-01T00:00:00Z' },
    { id: 'tc', title: 'Comum', status: 'triagem', ticket_number: 'TCK2', created_at: '2026-12-01T00:00:00Z' },
  ]
  r = await chamar(QUADRO, camada(BASE))
  const cards = Object.values((r.corpo && r.corpo.data) || {}).flat()
  const porId = Object.fromEntries(cards.map((c) => [c.id, c]))
  igual('o quadro devolve interno no interno e nada no comum',
    [r.st, porId.ti && porId.ti.interno, porId.tc && ('interno' in porId.tc)], [200, true, false])

  r = await chamar(FICHA, camada(BASE), { params: { id: 'ti' } })
  const ficha = (r.corpo && (r.corpo.data || r.corpo)) || {}
  igual('a ficha devolve interno', [r.st, ficha.interno], [200, true])

  // ── Regras da tela ────────────────────────────────────────────────────────
  const tela = await importarTela('lib/tickets/interno.ts')
  const E = (id, name, extra = {}) => ({ id, name, ...extra })
  igual('acha "Arara Tech" pelo nome', tela.acharEmpresaInterna([E('a', 'Outra'), E('b', 'Arara Tech')])?.id, 'b')
  igual('  sem acento, espaço ou caixa', tela.acharEmpresaInterna([E('b', 'ARARA-TECH')])?.id, 'b')
  igual('  pelo nome fantasia', tela.acharEmpresaInterna([E('b', 'Arara Tecnologia Ltda', { tradeName: 'Arara Tech' })])?.id, 'b')
  igual('  pelo apelido', tela.acharEmpresaInterna([E('b', 'Arara Tecnologia Ltda', { name_aliases: ['araratech'] })])?.id, 'b')
  igual('  e não por parecença', tela.acharEmpresaInterna([E('b', 'Arara Tech Filial'), E('c', 'Arara')]), null)
  igual('  sem cadastro: null', tela.acharEmpresaInterna([]), null)

  igual('só true é interno', [true, 'true', 1, null, undefined].map((v) => tela.ehInterno({ interno: v })), [true, false, false, false, false])
  igual('  e chamado sem o campo é comum', [tela.ehInterno({}), tela.ehInterno(null)], [false, false])

  const T = [{ id: 'i', interno: true }, { id: 'c' }, { id: 'f', interno: false }]
  const filtra = (f) => T.filter((t) => tela.passaNoFiltroInterno(t, f)).map((t) => t.id)
  igual('filtro Todos', filtra('todos'), ['i', 'c', 'f'])
  igual('filtro Só internos', filtra('so'), ['i'])
  igual('filtro Sem internos', filtra('sem'), ['c', 'f'])
  igual('URL desconhecida vale Todos', ['so', 'sem', 'todos', '', null, 'x'].map(tela.lerFiltroInterno), ['so', 'sem', 'todos', 'todos', 'todos', 'todos'])
  igual('as três opções do filtro', tela.OPCOES_FILTRO_INTERNO.map((o) => o.value), ['todos', 'so', 'sem'])
  igual('WhatsApp só é exigido no comum', [tela.exigeWhatsapp(false), tela.exigeWhatsapp(true)], [true, false])
  igual('protocolo no envio: comum manda só "nenhum"; interno manda a escolha',
    [[false, 'whatsapp'], [false, 'nenhum'], [true, 'whatsapp'], [true, 'nenhum'], [true, ''], [false, '']].map(([i, c]) => tela.protocoloNoEnvio(i, c) ?? null),
    [null, 'nenhum', 'whatsapp', 'nenhum', null, null])

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  if (falhas) process.exit(1)
}
rodar().catch((e) => { console.error(e); process.exit(1) })
