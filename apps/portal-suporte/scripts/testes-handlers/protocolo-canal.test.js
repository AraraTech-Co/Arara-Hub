// Canal do protocolo na abertura do chamado (PRD v3, item 5, 02/12/2026).
// Quem abre escolhe WhatsApp ou Nenhum; sem escolha, tudo como antes. E a
// prévia do wizard é o mesmo texto que o servidor envia, nas três cópias.
// Roda com: node protocolo-canal.test.js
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

const CRIAR = '398 tickets POST /tickets ('
const REENVIAR = '415b tickets POST /tickets/:id/reenviar-acompanhamento ('
const FONE = '(11) 98888-7777'

function camada() {
  const L = { Ticket: [], TicketSequence: [], ActivityLog: [], Company: [{ id: 'c1', name: 'Empresa Teste' }],
    Profile: [{ id: 'u1', role: 'support', full_name: 'Atendente Teste' }] }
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

async function chamar(marca, c, o) {
  const envios = []
  let st = 200, corpo
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  await carregarHandler(marca)({
    models: c.models, params: o.params || {}, body: o.body || {}, query: {}, headers: {}, user: { id: 'u1' }, reply,
    notify: async () => {}, secrets: { get: async () => 'tok' },
    fetch: async (_u, req) => { envios.push(JSON.parse(req.body).message); return { status: 200 } },
    randomBytes: (n) => Buffer.alloc(n, 7).toString('hex'),
  })
  return { st, corpo, envios }
}

async function criar(body) {
  const c = camada()
  const r = await chamar(CRIAR, c, { body: { title: 'Teste', company_id: 'c1', ...body } })
  const t = c.L.Ticket[0] || {}
  const acoes = c.L.ActivityLog.map((l) => l.action)
  return { ...r, c, t, acoes }
}

async function rodar() {
  let r = await criar({ contact_phone: FONE })
  igual('sem escolha: envia e registra, como antes', [r.st, r.envios.length, r.acoes], [201, 1, ['ticket_created', 'acompanhamento_aviso']])

  r = await criar({ contact_phone: FONE, protocolo_canal: 'nenhum' })
  igual('Nenhum: cria sem enviar e sem evento de envio', [r.st, r.envios.length, r.acoes], [201, 0, ['ticket_created']])
  ok('  e o código é gerado mesmo assim', !!r.t.acomp_codigo && r.t.acomp_whatsapp === '5511988887777', r.t)
  ok('  e a escolha não é gravada no chamado', !('protocolo_canal' in r.t), r.t)
  const reenvio = await chamar(REENVIAR, r.c, { params: { id: r.t.id } })
  igual('  e "Reenviar acompanhamento" envia depois', [reenvio.envios.length, String(reenvio.envios[0] || '').includes(r.t.acomp_codigo)], [1, true])

  r = await criar({ contact_phone: FONE, protocolo_canal: ' NENHUM ' })
  igual('Nenhum com maiúsculas e espaços também não envia', r.envios.length, 0)

  for (const v of ['whatsapp', 'email', '', null]) {
    r = await criar({ contact_phone: FONE, protocolo_canal: v })
    igual(`valor ${JSON.stringify(v)}: envia como antes e não grava o campo`, [r.envios.length, 'protocolo_canal' in r.t], [1, false])
  }

  r = await criar({ protocolo_canal: 'nenhum' })
  igual('sem telefone: nem código nem envio, como antes', [r.st, !!r.t.acomp_codigo, r.envios.length], [201, false, 0])

  // ── As três cópias do texto ───────────────────────────────────────────────
  const tela = await importarTela('lib/tickets/protocolo.ts')
  for (const numero of ['TCK000001', 'A B/1?&']) {
    const c = camada()
    c.L.Ticket.push({ id: 'tx', ticket_number: numero, acomp_whatsapp: '5511988887777', acomp_codigo: 'K7Q2ZP' })
    const re = await chamar(REENVIAR, c, { params: { id: 'tx' } })
    igual(`reenvio igual ao texto da tela (${numero})`, re.envios[0], tela.textoDoProtocolo(numero, 'K7Q2ZP'))
  }
  r = await criar({ contact_phone: FONE })
  igual('abertura igual ao texto da tela', r.envios[0], tela.textoDoProtocolo(r.t.ticket_number, r.t.acomp_codigo))

  // ── A prévia ───────────────────────────────────────────────────────────────
  const trechos = tela.previaDoProtocolo()
  igual('prévia marca 2× o número e 1× o código',
    [trechos.filter((t) => t.marcado && t.texto === tela.ROTULO_NUMERO).length, trechos.filter((t) => t.marcado && t.texto === tela.ROTULO_CODIGO).length], [2, 1])
  const montada = trechos.map((t) => t.marcado ? (t.texto === tela.ROTULO_NUMERO ? 'TCK000123' : 'ABC234') : t.texto).join('')
  igual('prévia preenchida = texto enviado', montada, tela.textoDoProtocolo('TCK000123', 'ABC234'))

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  if (falhas) process.exit(1)
}
rodar().catch((e) => { console.error(e); process.exit(1) })
