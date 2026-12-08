// O código de acompanhamento do chamado sai só do sorteio criptográfico.
//
// O QUE SE GARANTE:
//   - abertura pelo site (POST /tickets) e pela conversa (POST /whatsapp/:id/ticket):
//     o código tem 6 caracteres do alfabeto sem 0 O 1 I L, vem de `ctx.randomBytes`
//     e não consulta `Math.random`;
//   - sem `ctx.randomBytes` a abertura falha ANTES de gravar qualquer coisa
//     (nem chamado, nem reserva de número, nem histórico); com ele, grava;
//   - o sorteio descarta os bytes acima do último múltiplo do alfabeto (248..255),
//     então cada caractere sai com a mesma chance;
//   - a conferência (POST /tickets/acompanhar) não tem mais gerador próprio.
// Roda com: node codigo-de-acompanhamento-sorteio.test.js
const crypto = require('node:crypto')
const { carregarHandler, carregarContexto, ok, fim, ARQ } = require('./_carregar.js')
const fs = require('node:fs')

const SITE = '398 tickets POST /tickets ('
const CONFERIR = '412 tickets POST /tickets/acompanhar ('
const CONVERSA = '471 whatsapp POST /whatsapp/:id/ticket ('
const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const FORMATO = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/
const SENTINELA = 30
let casos = 0
const caso = (nome, cond, det) => { casos++; ok(nome, cond, det) }
const igual = (nome, a, b) => caso(nome, JSON.stringify(a) === JSON.stringify(b), a)

const hexReal = (n) => crypto.randomBytes(n).toString('hex')

// Conta as chamadas a Math.random durante `fn` (o contexto do vm usa o Math real).
async function contandoMathRandom(fn) {
  const orig = Math.random
  let n = 0
  Math.random = function () { n++; return orig.call(Math) }
  try { return { r: await fn(), n } } finally { Math.random = orig }
}

// Fluxo de bytes fixo, em hex, consumido em ordem pelas chamadas a randomBytes.
function bytesFixos(seq) {
  let i = 0
  return (n) => { let h = ''; for (let k = 0; k < n; k++) { h += seq[i % seq.length].toString(16).padStart(2, '0'); i++ } return h }
}

// Código-fonte do handler sem comentários (o comentário que explica pode citar a palavra).
function codigoSemComentarios(marca) {
  const s = fs.readFileSync(ARQ, 'utf8')
  const i = s.indexOf('// ' + marca)
  if (i < 0) return null
  const j = s.indexOf('compileController(', i)
  const k = s.indexOf('\n', j)
  const lit = s.slice(j + 'compileController('.length, s.lastIndexOf(')', k))
  return JSON.parse(lit).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'\\])\/\/.*$/gm, '$1')
}

function camada(extra) {
  const L = {}
  const escritas = []
  const linhas = (n) => (L[n] = L[n] || [])
  for (const [n, v] of Object.entries(extra || {})) L[n] = v.map((x) => ({ ...x }))
  const models = new Proxy({}, {
    get: (_, n) => ({
      findMany: async () => linhas(n).map((x) => ({ ...x })),
      findById: async (id) => { const r = linhas(n).find((x) => x.id === id); return r ? { ...r } : null },
      create: async (d) => { escritas.push('create ' + n); const r = { id: d.id || n + linhas(n).length, ...d }; linhas(n).push(r); return { ...r } },
      update: async (id, p) => { escritas.push('update ' + n); const r = linhas(n).find((x) => x.id === id); Object.assign(r || {}, p); return r ? { ...r } : null },
      delete: async () => { escritas.push('delete ' + n); return true },
    }),
  })
  return { L, models, escritas }
}

async function chamar(marca, c, o) {
  let st = 200, corpo, erro = null
  const reply = { status(s) { st = s; return this }, send(b) { corpo = b; return b } }
  const ctx = {
    models: c.models, params: o.params || {}, body: o.body || {}, query: {}, headers: {}, user: { id: 'u1' }, reply,
    secrets: { get: async () => 'tok' }, fetch: async () => ({ status: 200, body: '' }), notify: async () => {},
  }
  if (o.randomBytes) ctx.randomBytes = o.randomBytes
  try { await carregarHandler(marca)(ctx) } catch (e) { erro = e }
  return { st, corpo, erro }
}

const PERFIL = [{ id: 'u1', role: 'support', full_name: 'Ana' }]

async function abrirPeloSite(randomBytes) {
  const c = camada({ Profile: PERFIL, Company: [{ id: 'c1', name: 'Cliente' }] })
  const { r, n } = await contandoMathRandom(() => chamar(SITE, c, {
    randomBytes, body: { title: 'Impressora parada', company_id: 'c1', contact_phone: '(19) 99999-8888' },
  }))
  return { ...r, n, c, t: (c.L.Ticket || [])[0] }
}

async function abrirPelaConversa(randomBytes) {
  const c = camada({
    Profile: PERFIL,
    WhatsAppConversation: [{ id: 'c1', remote_jid: '5519999998888@s.whatsapp.net', contact_name: 'Contato', ticket_id: null }],
    WhatsAppMessage: [{ id: 'm1', conversation_id: 'c1', direction: 'inbound', created_at: '2026-12-08T13:00:00Z' }],
  })
  const { r, n } = await contandoMathRandom(() => chamar(CONVERSA, c, {
    randomBytes, params: { id: 'c1' }, body: { title: 'Erro no PDV', description: 'Terminal sem conexão' },
  }))
  return { ...r, n, c, t: (c.L.Ticket || [])[0] }
}

;(async () => {
  for (const [nome, abrir] of [['site', abrirPeloSite], ['conversa', abrirPelaConversa]]) {
    const k = nome + ': '
    // Com sorteio criptográfico: grava, e o código tem o formato.
    let r = await abrir(hexReal)
    caso(k + 'com randomBytes abre o chamado', !r.erro && r.st === 201 && !!r.t, [r.st, r.erro && r.erro.message])
    caso(k + 'código com 6 caracteres do alfabeto', FORMATO.test((r.t || {}).acomp_codigo || ''), (r.t || {}).acomp_codigo)
    // O código sai dos bytes entregues: bytes fixos 10..15 → "CDEFGH".
    r = await abrir(bytesFixos([10, 11, 12, 13, 14, 15]))
    igual(k + 'o código vem de ctx.randomBytes', (r.t || {}).acomp_codigo, 'CDEFGH')
    // Bytes 248..255 são descartados: sem o descarte, sairia "234567".
    r = await abrir(bytesFixos([248, 249, 250, 251, 252, 253, 10, 11, 12, 13, 14, 15]))
    igual(k + 'bytes de 248 a 255 são descartados', (r.t || {}).acomp_codigo, 'CDEFGH')
    // Sem sorteio criptográfico: falha antes de gravar qualquer coisa.
    r = await abrir(undefined)
    caso(k + 'sem randomBytes a abertura falha', !!r.erro || r.st >= 500, [r.st, r.corpo])
    igual(k + 'sem randomBytes nada é gravado', r.c.escritas, [])
    igual(k + 'sem randomBytes não consulta Math.random', r.n, 0)
    // Contraste: a mesma massa com randomBytes grava.
    r = await abrir(hexReal)
    caso(k + 'contraste: com randomBytes grava', r.c.escritas.includes('create Ticket'), r.c.escritas)
  }

  // Muitos códigos com o sorteio real: nenhum Math.random e nenhum repetido.
  const site = carregarContexto(SITE)
  const conversa = carregarContexto(CONVERSA)
  for (const [nome, gerar] of [['site', (c) => site._gerarCodigoSite(c)], ['conversa', (c) => conversa._gerarCodigoAcomp(c)]]) {
    const { r: lista, n } = await contandoMathRandom(() => Array.from({ length: 2000 }, () => gerar({ randomBytes: hexReal })))
    igual(nome + ': 2000 códigos sem consultar Math.random', n, 0)
    caso(nome + ': 2000 códigos todos no formato', lista.every((x) => FORMATO.test(x)), lista.find((x) => !FORMATO.test(x)))
    caso(nome + ': 2000 códigos com no máximo 1 repetido', new Set(lista).size >= 1999, new Set(lista).size)
  }

  // Cada caractere sai com a mesma chance: um fluxo que começa em 248 e percorre
  // todos os 256 valores deve dar exatamente 8 de cada (248 / 31).
  const fluxo = []
  for (let v = 248; v < 256; v++) fluxo.push(v)
  for (let v = 0; v < 256; v++) fluxo.push(v)
  for (const [nome, sortear] of [['site', site._sorteioSeguro], ['conversa', conversa._sorteioSeguroAcomp]]) {
    const s = sortear({ randomBytes: bytesFixos(fluxo) }, 248, ALFABETO)
    const cont = {}
    for (const ch of s || '') cont[ch] = (cont[ch] || 0) + 1
    igual(nome + ': distribuição exata, 8 de cada caractere', ALFABETO.split('').map((ch) => cont[ch] || 0), ALFABETO.split('').map(() => 8))
  }

  // A conferência não gera código, e nenhum dos três usa Math.random no código.
  const conferir = carregarContexto(CONFERIR)
  igual('conferência: sem gerador próprio', [typeof conferir._sorteio, typeof conferir._gerarCodigo], ['undefined', 'undefined'])
  const fonteSite = codigoSemComentarios(SITE), fonteConferir = codigoSemComentarios(CONFERIR), fonteConversa = codigoSemComentarios(CONVERSA)
  igual('fontes encontradas', [!!fonteSite, !!fonteConferir, !!fonteConversa], [true, true, true])
  igual('abertura pelo site: nenhum Math.random', (fonteSite || '').split('Math.random').length - 1, 0)
  igual('conferência: nenhum Math.random', (fonteConferir || '').split('Math.random').length - 1, 0)
  const geradorConversa = String(conversa._gerarCodigoAcomp) + String(conversa._sorteioSeguroAcomp)
  igual('conversa: o gerador não usa Math.random', geradorConversa.includes('Math.random'), false)

  caso('sentinela: o arquivo rodou até o fim', casos === SENTINELA - 1, casos)
  console.log(`total ${casos}`)
  fim()
})().catch((e) => { ok('exceção', false, e && e.stack); fim() })
