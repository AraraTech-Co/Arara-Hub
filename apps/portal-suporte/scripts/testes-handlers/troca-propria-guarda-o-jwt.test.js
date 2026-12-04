// Troca da própria senha (Minha conta): o JWT devolvido é gravado antes de qualquer outro pedido.
//
// A senha nova invalida o JWT anterior no servidor; a rota 160 devolve um novo em `token`
// (provado pela API real em packages/api/scripts/testes/login-depois-da-senha-real.test.mjs).
// Aqui: minha-senha.ts, arara-api-fetch.ts, client.ts e auth-storage.ts são carregados DE
// VERDADE; só `fetch`, `window` e `localStorage` são falsos.
// 1. Um pedido só, ao /v1/r/portal-suporte/auth/change-password, com o refresh no corpo.
// 2. Sucesso com `token`: gravado antes de devolver; o pedido seguinte sai com ele.
// 3. Recusa: lança a frase do servidor e não mexe no JWT guardado.
// 4. As duas telas de Minha conta usam trocarMinhaSenha e não chamam a rota por fora.
// Roda com: node troca-propria-guarda-o-jwt.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok: okNome, fim } = require('./_carregar.js')
const ok = (condicao, nome) => okNome(nome, Boolean(condicao))

const APP = path.resolve(__dirname, '../../app')
const ARARA = path.join(APP, 'lib/arara')
const MINHA = process.env.TROCA_PROPRIA_MINHA || path.join(ARARA, 'minha-senha.ts')

registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage' || esp === '@/lib/arara/auth-storage') return { url: pathToFileURL(path.join(ARARA, 'auth-storage.ts')).href, shortCircuit: true }
    if (esp === '@/lib/arara/client') return { url: pathToFileURL(path.join(ARARA, 'client.ts')).href, shortCircuit: true }
    if (esp === './arara-api-fetch') return { url: pathToFileURL(path.join(ARARA, 'arara-api-fetch.ts')).href, shortCircuit: true }
    return proximo(esp, ctx)
  },
})

const guardado = new Map()
globalThis.window = {}
globalThis.localStorage = {
  getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
  setItem: (k, v) => { guardado.set(k, String(v)) },
  removeItem: (k) => { guardado.delete(k) },
}
process.env.NEXT_PUBLIC_ARARA_API_URL = 'https://api.teste'

let enviados = []
let respostas = []
globalThis.fetch = async (url, init) => {
  const h = new Headers(init && init.headers)
  enviados.push({ url: String(url), auth: h.get('authorization'), chave: h.get('x-api-key'), jwtNaHora: guardado.get('arara_jwt'), body: init && init.body })
  const r = respostas.shift() || { status: 500, body: { error: 'sem resposta preparada' } }
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body }
}
function zerar(...rs) {
  enviados = []; respostas = rs
  guardado.clear()
  guardado.set('arara_jwt', 'J1')
  guardado.set('arara_refresh', 'R1')
  guardado.set('arara_app_key:portal-suporte', 'K-sup')
  guardado.set('portal_sessao', 'S.v')
}
async function erroDe(p) { try { await p; return null } catch (e) { return e } }
const semComentario = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

;(async () => {
  const { trocarMinhaSenha } = await import(pathToFileURL(MINHA).href)
  const { araraApiFetch } = await import(pathToFileURL(path.join(ARARA, 'arara-api-fetch.ts')).href)

  // 1 e 2. Sucesso com token.
  zerar({ status: 200, body: { success: true, token: 'J2' } })
  const r = await trocarMinhaSenha('atual-123', 'nova-12345')
  ok(enviados.length === 1, 'sucesso: um pedido só')
  ok(enviados[0].url === 'https://api.teste/v1/r/portal-suporte/auth/change-password', 'sucesso: rota 160 (' + enviados[0].url + ')')
  ok(enviados[0].auth === 'Bearer J1', 'sucesso: o pedido sai com o JWT de antes')
  ok(JSON.stringify(JSON.parse(enviados[0].body)) === JSON.stringify({ current_password: 'atual-123', new_password: 'nova-12345', refresh_token: 'R1' }), 'sucesso: corpo com o refresh')
  ok(guardado.get('arara_jwt') === 'J2', 'sucesso: grava o JWT devolvido')
  ok(r.success === true, 'sucesso: devolve a resposta')
  respostas = [{ status: 200, body: {} }]
  await araraApiFetch('/api/auth/me')
  ok(enviados[1].auth === 'Bearer J2', 'sucesso: o pedido seguinte sai com o JWT novo')

  // Sem token na resposta (servidor de antes): segue como antes, sem apagar o JWT.
  zerar({ status: 200, body: { success: true } })
  await trocarMinhaSenha('atual-123', 'nova-12345')
  ok(guardado.get('arara_jwt') === 'J1', 'sem token: o JWT guardado fica')

  // 3. Recusa: a chave de reserva entra no 401/403, e nenhuma resposta grava JWT.
  zerar({ status: 400, body: { success: false, error: 'A nova senha deve ser diferente da atual', token: 'JX' } })
  const e = await erroDe(trocarMinhaSenha('a', 'a'))
  ok(e && e.message === 'A nova senha deve ser diferente da atual', 'recusa: lança a frase do servidor')
  ok(guardado.get('arara_jwt') === 'J1', 'recusa: não troca o JWT')
  ok(enviados.length === 1, 'recusa 400: um pedido só')
  zerar({ status: 403, body: { error: 'x' } }, { status: 403, body: { error: 'Senha atual incorreta' } })
  const e2 = await erroDe(trocarMinhaSenha('a', 'b'))
  ok(e2 && e2.message === 'Senha atual incorreta' && guardado.get('arara_jwt') === 'J1', 'recusa 403: frase da última resposta, JWT intacto')

  // 4. As telas.
  for (const tela of ['(admin)/admin/minha-conta/page.tsx', '(client)/dashboard/minha-conta/page.tsx']) {
    const s = semComentario(fs.readFileSync(path.join(APP, tela), 'utf8'))
    ok((s.match(/trocarMinhaSenha\(/g) || []).length === 1, tela + ': chama trocarMinhaSenha uma vez')
    ok(!s.includes('change-password'), tela + ': não chama a rota por fora')
  }
  fim()
})().catch((e) => { console.error(e); process.exit(1) })
