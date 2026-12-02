// Renovação do login da plataforma — app/lib/arara/client.ts (renovarSessaoPlataforma)
//
// O refresh é de uso único: renovar com ele devolve um novo e mata o antigo.
// Duas renovações ao mesmo tempo com o mesmo refresh = uma aceita, a outra 401.
// O que este teste prova:
//
// 1. Na mesma aba, renovações simultâneas fazem UMA requisição e todas recebem
//    o mesmo resultado; a promessa compartilhada é liberada no fim, inclusive
//    depois de falha.
// 2. 401 com o refresh guardado JÁ trocado (outra aba renovou primeiro): não
//    apaga o novo e devolve true, porque o JWT novo já está no armazenamento.
// 3. 401 com o refresh guardado ainda igual ao enviado: apaga e devolve false.
// 4. O 401 da perdedora chega ANTES da vencedora gravar: a perdedora apaga, a
//    vencedora grava depois, e o estado final é o token novo.
// 5. Rede caída não apaga o refresh.
//
// O client.ts e o auth-storage.ts são carregados DE VERDADE; só `fetch`,
// `window` e `localStorage` são falsos.
//
// Roda com: node renovacao-de-login.test.js
// RENOVACAO_ALVO aponta para uma cópia mutada do client.ts.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok, fim } = require('./_carregar.js')

const CLIENT = process.env.RENOVACAO_ALVO || path.resolve(__dirname, '../../app/lib/arara/client.ts')
const STORAGE = path.resolve(__dirname, '../../app/lib/arara/auth-storage.ts')

// O fonte importa './auth-storage' sem extensão, como o bundler aceita.
registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage') return { url: pathToFileURL(STORAGE).href, shortCircuit: true }
    return proximo(esp, ctx)
  },
})

// ── navegador falso ─────────────────────────────────────────────────────────
const guardado = new Map()
// O JWT que estava guardado no instante em que cada refresh foi gravado: outra
// aba que vê o refresh novo lê o JWT nesse instante.
const jwtQuandoGravouRefresh = []
globalThis.window = {}
globalThis.localStorage = {
  getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
  setItem: (k, v) => {
    if (k === 'arara_refresh') jwtQuandoGravouRefresh.push(guardado.get('arara_jwt'))
    guardado.set(k, String(v))
  },
  removeItem: (k) => { guardado.delete(k) },
}
process.env.NEXT_PUBLIC_ARARA_API_URL = 'https://api.teste'

// Cada requisição fica pendurada até o teste decidir a resposta.
let pendentes = []
let enviados = []
globalThis.fetch = (url, init) => {
  if (!String(url).endsWith('/v1/auth/refresh')) throw new Error('url inesperada: ' + url)
  enviados.push(JSON.parse(init.body).refreshToken)
  return new Promise((resolve, reject) => pendentes.push({ resolve, reject }))
}
const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo })
const tique = () => new Promise((r) => setImmediate(r))
function zerar(refresh, jwt) {
  guardado.clear(); pendentes = []; enviados = []
  if (refresh) guardado.set('arara_refresh', refresh)
  if (jwt) guardado.set('arara_jwt', jwt)
}

;(async () => {
  const { renovarSessaoPlataforma: renovar } = await import(pathToFileURL(CLIENT).href)

  // 1. simultâneas na mesma aba
  zerar('R1', 'J-velho')
  const [a, b, c] = [renovar(), renovar(), renovar()]
  await tique()
  ok('simultâneas: uma requisição só', enviados.length === 1, `enviados=${enviados.length}`)
  pendentes.forEach((p) => p.resolve(resposta(200, { token: 'J2', refreshToken: 'R2' })))
  const res1 = await Promise.all([a, b, c])
  ok('simultâneas: todas recebem true', res1.every((x) => x === true), JSON.stringify(res1))
  ok('simultâneas: guarda o refresh novo', guardado.get('arara_refresh') === 'R2', guardado.get('arara_refresh'))
  ok('simultâneas: guarda o JWT novo', guardado.get('arara_jwt') === 'J2', guardado.get('arara_jwt'))
  ok('ordem: quando o refresh novo é gravado, o JWT novo já está guardado',
    jwtQuandoGravouRefresh.length === 1 && jwtQuandoGravouRefresh[0] === 'J2', JSON.stringify(jwtQuandoGravouRefresh))

  // 1b. depois do fim, uma nova renovação faz nova requisição
  enviados = []; pendentes = []
  const d = renovar(); await tique()
  ok('liberada depois do sucesso: nova requisição com o refresh novo', enviados.length === 1 && enviados[0] === 'R2', JSON.stringify(enviados))
  pendentes[0].resolve(resposta(200, { token: 'J3', refreshToken: 'R3' })); await d

  // 2. 401, mas outra aba já trocou o refresh e o JWT
  zerar('R1', 'J-velho')
  const e = renovar(); await tique()
  guardado.set('arara_refresh', 'R2'); guardado.set('arara_jwt', 'J2') // a outra aba gravou
  pendentes[0].resolve(resposta(401, { error: 'Invalid or expired refresh token' }))
  const res2 = await e
  ok('outra aba renovou: não apaga o refresh novo', guardado.get('arara_refresh') === 'R2', String(guardado.get('arara_refresh')))
  ok('outra aba renovou: devolve true', res2 === true, String(res2))
  ok('outra aba renovou: mantém o JWT novo', guardado.get('arara_jwt') === 'J2', String(guardado.get('arara_jwt')))

  // 3. 401 com o mesmo refresh guardado
  zerar('R1', 'J-velho')
  const f = renovar(); await tique()
  pendentes[0].resolve(resposta(401, { error: 'Invalid or expired refresh token' }))
  const res3 = await f
  ok('401 com o mesmo refresh: apaga', !guardado.has('arara_refresh'), String(guardado.get('arara_refresh')))
  ok('401 com o mesmo refresh: devolve false', res3 === false, String(res3))

  // 4. a perdedora recebe 401 antes da vencedora (outra aba) gravar
  zerar('R1', 'J-velho')
  const g = renovar(); await tique()
  pendentes[0].resolve(resposta(401, {}))
  const res4 = await g
  guardado.set('arara_refresh', 'R2'); guardado.set('arara_jwt', 'J2') // a vencedora grava depois
  ok('perdedora antes da vencedora: devolve false', res4 === false, String(res4))
  ok('perdedora antes da vencedora: estado final é o token novo', guardado.get('arara_refresh') === 'R2' && guardado.get('arara_jwt') === 'J2', `${guardado.get('arara_refresh')} ${guardado.get('arara_jwt')}`)

  // 5. rede caída
  zerar('R1', 'J-velho')
  const h = renovar(); await tique()
  pendentes[0].reject(new TypeError('Failed to fetch'))
  const res5 = await h
  ok('rede caída: não apaga o refresh', guardado.get('arara_refresh') === 'R1', String(guardado.get('arara_refresh')))
  ok('rede caída: devolve false', res5 === false, String(res5))

  // 6. depois de falha, a promessa foi liberada
  enviados = []; pendentes = []
  const i = renovar(); await tique()
  ok('liberada depois da falha: nova requisição', enviados.length === 1, `enviados=${enviados.length}`)
  pendentes.forEach((p) => p.resolve(resposta(200, { token: 'J9', refreshToken: 'R9' }))); await i

  // 7. sem refresh guardado: nem chama
  zerar(null, null)
  const res7 = await renovar()
  ok('sem refresh: não chama e devolve false', enviados.length === 0 && res7 === false, `${enviados.length} ${res7}`)

  fim()
})().catch((e) => { console.error(e); process.exit(1) })
