// Login da plataforma renovado ANTES de vencer — app/lib/arara/client.ts (request)
//
// O `request` renova o token de acesso quando falta pouco para ele vencer, e
// nunca repete uma chamada por causa de prazo: um 401 não prova que nada foi
// gravado (handlers do portal devolvem 401 eles mesmos).
//
// O QUE SE GARANTE:
//   1. A conta usa a validade do token (`exp - iat`) contada a partir do horário
//      LOCAL em que ele foi gravado (`setJwt` guarda esse horário). Relógio local
//      deslocado não muda nada. Token gravado antes disso (sem horário) usa o
//      relógio local contra o `exp`.
//   2. Margem = min(5 min, validade/4): com 1 h renova nos últimos 5 min; com
//      4 min renova no último minuto, e não logo depois de recebido.
//   3. Renovação compartilhada: três chamadas ao mesmo tempo, um refresh só.
//   4. Se a renovação falha (rede, 5xx, refresh recusado), a chamada vai com o
//      token atual e o token não é apagado.
//   5. 401 e 403 numa chamada não disparam renovação nem repetição com JWT; a
//      ordem JWT → chave de app continua, com no máximo 3 requisições.
//   6. Chamadas sem credencial (`auth: 'none'`) e sem refresh guardado não
//      renovam.
//
// client.ts e auth-storage.ts são carregados DE VERDADE; só fetch, window,
// localStorage e Date.now são falsos.
//
// Roda com: node renova-antes-de-vencer.test.js
// RENOVA_CLIENT_ALVO / RENOVA_STORAGE_ALVO apontam para cópias mutadas.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok, fim } = require('./_carregar.js')

const CLIENT = process.env.RENOVA_CLIENT_ALVO || path.resolve(__dirname, '../../app/lib/arara/client.ts')
const STORAGE = process.env.RENOVA_STORAGE_ALVO || path.resolve(__dirname, '../../app/lib/arara/auth-storage.ts')

registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage') return { url: pathToFileURL(STORAGE).href, shortCircuit: true }
    return proximo(esp, ctx)
  },
})

// ── navegador falso ─────────────────────────────────────────────────────────
const guardado = new Map()
globalThis.window = {}
globalThis.localStorage = {
  getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
  setItem: (k, v) => { guardado.set(k, String(v)) },
  removeItem: (k) => { guardado.delete(k) },
}
process.env.NEXT_PUBLIC_ARARA_API_URL = 'https://api.teste'

let agora = Date.UTC(2026, 11, 8, 12, 0, 0)
Date.now = () => agora
const MIN = 60 * 1000

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
/** Token com iat/exp em SEGUNDOS, no relógio do servidor. */
const token = (nome, iatMs, validadeMs) => `${b64u({ alg: 'HS256' })}.${b64u({ sub: nome, iat: Math.floor(iatMs / 1000), exp: Math.floor((iatMs + validadeMs) / 1000) })}.assinatura-${nome}`

let enviados = []
let refreshResposta = null // função que devolve a resposta do /v1/auth/refresh
let respostaDaChamada = () => 200
globalThis.fetch = async (url, init) => {
  const u = String(url)
  const cab = {}
  new Headers(init && init.headers).forEach((v, k) => { cab[k] = v })
  enviados.push({ url: u, auth: cab.authorization || null, chave: cab['x-api-key'] || null })
  if (u.endsWith('/v1/auth/refresh')) return refreshResposta()
  const s = respostaDaChamada(cab)
  return { ok: s < 300, status: s, json: async () => (s < 300 ? { data: [] } : { error: 'x' }) }
}
const resposta = (status, corpo) => ({ ok: status < 300, status, json: async () => corpo })
const refreshes = () => enviados.filter((e) => e.url.endsWith('/v1/auth/refresh')).length
const chamadas = () => enviados.filter((e) => !e.url.endsWith('/v1/auth/refresh'))

;(async () => {
  const st = await import(pathToFileURL(STORAGE).href)
  const cl = await import(pathToFileURL(CLIENT).href)
  const { araraFetch } = cl

  /** Grava o token pelo caminho real (setJwt) no instante local `quando`. */
  function cenario({ tok, quando = agora, refresh = 'R1', semHorario = false, chave = null }) {
    guardado.clear(); enviados = []
    respostaDaChamada = () => 200
    const antes = agora
    agora = quando
    st.setJwt(tok)
    agora = antes
    if (semHorario) for (const k of [...guardado.keys()]) if (k !== 'arara_jwt') guardado.delete(k)
    if (refresh) guardado.set('arara_refresh', refresh)
    if (chave) guardado.set('arara_app_key:portal-suporte', chave)
  }
  const NOVO = () => token('NOVO', agora, 60 * MIN)
  refreshResposta = () => resposta(200, { token: NOVO(), refreshToken: 'R2' })

  // 0. setJwt guarda o horário local; setJwt(null) apaga os dois.
  cenario({ tok: token('A', agora, 60 * MIN) })
  const chavesComToken = [...guardado.keys()].filter((k) => k !== 'arara_refresh')
  ok('setJwt guarda o token e mais um registro (o horário de recebimento)', chavesComToken.length === 2 && guardado.get('arara_jwt'), chavesComToken)
  st.setJwt(null)
  ok('setJwt(null) apaga o token e o horário', [...guardado.keys()].filter((k) => k !== 'arara_refresh').length === 0, [...guardado.keys()])

  const T0 = agora

  // 1. token novo: não renova
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
  agora = T0 + 1 * MIN
  await araraFetch.get('/api/tickets')
  ok('token recém-recebido: nenhum refresh', refreshes() === 0, enviados)
  ok('token recém-recebido: a chamada leva o token atual', chamadas().length === 1 && /assinatura-A$/.test(chamadas()[0].auth || ''), chamadas())

  // 2. 1 h, faltando 4 min: renova uma vez e usa o novo
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
  agora = T0 + 56 * MIN
  await araraFetch.post('/api/tickets/x/messages', { m: 'oi' })
  ok('faltando 4 min de 60: um refresh', refreshes() === 1, enviados.map((e) => e.url))
  ok('faltando 4 min de 60: a chamada vai com o token novo, uma vez', chamadas().length === 1 && /assinatura-NOVO$/.test(chamadas()[0].auth || ''), chamadas())
  ok('o refresh vem ANTES da chamada', enviados[0] && enviados[0].url.endsWith('/v1/auth/refresh'), enviados.map((e) => e.url))
  ok('o token novo fica guardado', /assinatura-NOVO$/.test(guardado.get('arara_jwt') || ''), guardado.get('arara_jwt'))

  // 3. 1 h, faltando 6 min: não renova
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
  agora = T0 + 54 * MIN
  await araraFetch.get('/api/tickets')
  ok('faltando 6 min de 60: nenhum refresh', refreshes() === 0, enviados.map((e) => e.url))

  // 4. relógio local deslocado: o token foi emitido 3 h "antes" no relógio local
  //    (o servidor está atrasado), mas acabou de chegar. Não pode renovar.
  cenario({ tok: token('A', T0 - 180 * MIN, 60 * MIN), quando: T0 })
  agora = T0 + 1 * MIN
  await araraFetch.get('/api/tickets')
  ok('relógio deslocado, token recém-recebido: nenhum refresh', refreshes() === 0, enviados.map((e) => e.url))
  agora = T0 + 57 * MIN
  enviados = []
  await araraFetch.get('/api/tickets')
  ok('relógio deslocado, perto do fim da validade contada do recebimento: renova', refreshes() === 1, enviados.map((e) => e.url))

  // 4b. token antigo, sem horário de recebimento: usa o relógio local contra o exp
  cenario({ tok: token('A', T0 - 58 * MIN, 60 * MIN), quando: T0, semHorario: true })
  agora = T0
  await araraFetch.get('/api/tickets')
  ok('sem horário de recebimento e exp a 2 min no relógio local: renova', refreshes() === 1, enviados.map((e) => e.url))
  cenario({ tok: token('A', T0 - 30 * MIN, 60 * MIN), quando: T0, semHorario: true })
  agora = T0
  await araraFetch.get('/api/tickets')
  ok('sem horário de recebimento e exp a 30 min: nenhum refresh', refreshes() === 0, enviados.map((e) => e.url))

  // 5. validade curta (4 min): margem de 1 min
  cenario({ tok: token('A', T0, 4 * MIN), quando: T0 })
  agora = T0 + 10 * 1000
  await araraFetch.get('/api/tickets')
  ok('validade de 4 min, 10 s depois de recebido: nenhum refresh', refreshes() === 0, enviados.map((e) => e.url))
  agora = T0 + 2 * MIN + 50 * 1000
  enviados = []
  await araraFetch.get('/api/tickets')
  ok('validade de 4 min, faltando 70 s: nenhum refresh', refreshes() === 0, enviados.map((e) => e.url))
  agora = T0 + 3 * MIN + 10 * 1000
  enviados = []
  await araraFetch.get('/api/tickets')
  ok('validade de 4 min, faltando 50 s: renova', refreshes() === 1, enviados.map((e) => e.url))

  // 6. três chamadas ao mesmo tempo perto do fim: um refresh só
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
  agora = T0 + 58 * MIN
  await Promise.all([araraFetch.get('/api/a'), araraFetch.get('/api/b'), araraFetch.get('/api/c')])
  ok('três chamadas simultâneas: um refresh', refreshes() === 1, enviados.map((e) => e.url))
  ok('três chamadas simultâneas: todas com o token novo', chamadas().length === 3 && chamadas().every((c) => /assinatura-NOVO$/.test(c.auth || '')), chamadas())

  // 7. renovação que falha não bloqueia nem apaga o token
  for (const [nome, falha] of [
    ['rede', () => { throw new Error('rede caiu') }],
    ['5xx', () => resposta(503, {})],
    ['refresh recusado', () => resposta(401, { error: 'x' })],
  ]) {
    refreshResposta = falha
    cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
    agora = T0 + 58 * MIN
    let erro = null
    try { await araraFetch.post('/api/tickets/x/messages', { m: 'oi' }) } catch (e) { erro = e }
    ok(`renovação falhou (${nome}): a chamada vai, com o token atual`, !erro && chamadas().length === 1 && /assinatura-A$/.test(chamadas()[0].auth || ''), { erro: erro && erro.message, chamadas: chamadas() })
    ok(`renovação falhou (${nome}): o token atual continua guardado`, /assinatura-A$/.test(guardado.get('arara_jwt') || ''), guardado.get('arara_jwt'))
  }
  refreshResposta = () => resposta(200, { token: NOVO(), refreshToken: 'R2' })

  // 8. 401 e 403 numa chamada não renovam nem repetem com JWT
  for (const s of [401, 403]) {
    cenario({ tok: token('A', T0, 60 * MIN), quando: T0, chave: 'sk_live_K' })
    agora = T0 + 10 * MIN
    respostaDaChamada = (cab) => (cab.authorization ? s : 200)
    await araraFetch.post('/api/tickets/x/messages', { m: 'oi' })
    ok(`${s} longe do vencimento: nenhum refresh`, refreshes() === 0, enviados.map((e) => e.url))
    ok(`${s}: JWT uma vez, depois a chave de app, como hoje`, chamadas().length === 2 && chamadas()[0].auth && chamadas()[1].chave === 'sk_live_K' && !chamadas()[1].auth, chamadas())
  }

  // 9. teto: perto do fim + 401 com chave de app = 3 requisições
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0, chave: 'sk_live_K' })
  agora = T0 + 58 * MIN
  respostaDaChamada = (cab) => (cab.authorization ? 401 : 200)
  await araraFetch.post('/api/tickets/x/messages', { m: 'oi' })
  ok('perto do fim e 401: no máximo 3 requisições (refresh, JWT, chave)', enviados.length === 3 && refreshes() === 1, enviados.map((e) => e.url))

  // 10. sem credencial e sem refresh guardado: não renova
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0 })
  agora = T0 + 58 * MIN
  await cl.arara.register('a@b.c', 'x', 'y').catch(() => null)
  ok("auth 'none' perto do fim: nenhum refresh", refreshes() === 0, enviados.map((e) => e.url))
  cenario({ tok: token('A', T0, 60 * MIN), quando: T0, refresh: null })
  agora = T0 + 58 * MIN
  await araraFetch.get('/api/tickets')
  ok('sem refresh guardado: nenhum refresh e a chamada vai', refreshes() === 0 && chamadas().length === 1, enviados.map((e) => e.url))

  // 11. token que não é JWT (testes antigos, valor estranho): não renova e não quebra
  cenario({ tok: 'nao-e-jwt', quando: T0 })
  agora = T0 + 600 * MIN
  let erro = null
  try { await araraFetch.get('/api/tickets') } catch (e) { erro = e }
  ok('token ilegível: nenhum refresh e a chamada vai', !erro && refreshes() === 0 && chamadas().length === 1, { erro: erro && erro.message })

  fim()
})()
