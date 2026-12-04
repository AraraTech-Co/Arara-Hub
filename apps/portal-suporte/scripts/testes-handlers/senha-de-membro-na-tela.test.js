// Redefinir senha pelas telas Membros e Usuários do CRM (0b).
//
// O que este teste prova:
// 1. Membros chama POST /admin/membros/:id/senha do Suporte e Usuários do CRM
//    chama POST /equipe/membro/:id/senha do CRM, os dois só com o JWT: uma
//    recusa (401/403) NÃO gera segunda requisição com a chave do app.
// 2. O corpo enviado é só { senha }.
// 3. A tela mostra a frase que o servidor devolve. As respostas do `fetch`
//    falso são montadas CHAMANDO os handlers reais (rota 519 e senha-equipe.ts).
// 4. Os dois handlers: corpo fora da regra → 400; erro interno → 502 sem o
//    texto interno; 'not allowed' → 403; 'user not found' → 404.
//
// client.ts, auth-storage.ts, crm.ts e senha-equipe.ts são carregados DE
// VERDADE; só `fetch`, `window` e `localStorage` são falsos.
// Roda com: node senha-de-membro-na-tela.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { carregarHandler, reply, ok, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const CLIENT = process.env.SENHA_TELA_CLIENT || path.join(APP, 'lib/arara/client.ts')
const CRM = process.env.SENHA_TELA_CRM || path.join(APP, 'lib/api/crm.ts')
const STORAGE = path.join(APP, 'lib/arara/auth-storage.ts')
const SENHA_CRM = path.resolve(__dirname, '../../../../packages/api/src/apps/portal-crm/senha-equipe.ts')
const TELA = path.join(APP, '_components/admin/users-manager.tsx')

registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage' || esp === '@/lib/arara/auth-storage') return { url: pathToFileURL(STORAGE).href, shortCircuit: true }
    if (esp === '@/lib/arara/client') return { url: pathToFileURL(CLIENT).href, shortCircuit: true }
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
  enviados.push({ url: String(url), method: init && init.method, auth: h.get('authorization'), chave: h.get('x-api-key'), body: init && init.body })
  const r = respostas.shift() || { status: 500, body: { error: 'sem resposta preparada' } }
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body }
}
function zerar(...rs) {
  enviados = []; respostas = rs
  guardado.clear()
  guardado.set('arara_jwt', 'J1')
  guardado.set('arara_app_key:portal-suporte', 'K-sup')
  guardado.set('portal_sessao', 'S.v')
}
async function erroDe(p) { try { await p; return null } catch (e) { return e } }

// ctx falso para os handlers; setPassword faz o que o caso pedir.
function ctxDe({ body, papel = 'admin', setPassword, user = { id: 'adm' }, alvoPerfil = null, alvoFalha = false }) {
  const chamadas = []
  return {
    chamadas,
    ctx: {
      user, params: { id: 'alvo-1' }, body, headers: {}, query: {},
      models: { Profile: { findById: async (id) => {
        if (id === 'adm') return { id, role: papel }
        if (alvoFalha) throw new Error('banco fora')
        return alvoPerfil
      } } },
      users: { setPassword: async (id, s) => { chamadas.push([id, s]); if (setPassword) await setPassword() } },
      reply: reply(),
    },
  }
}

;(async () => {
  const h519 = carregarHandler('519 profiles POST /admin/membros/:id/senha')
  const { redefinirSenhaDoMembro: hCrm } = await import(pathToFileURL(SENHA_CRM).href)
  const { arara } = await import(pathToFileURL(CLIENT).href)
  const { crmApi } = await import(pathToFileURL(CRM).href)
  const recusa = () => { throw new Error('users.setPassword: not allowed') }

  // ── 1–3. Telas, com o corpo real dos handlers ──
  const sup403 = await h519(ctxDe({ body: { senha: 'senha-nova-1' }, setPassword: recusa }).ctx)
  ok('519: recusa do núcleo vira 403', sup403.status === 403, JSON.stringify(sup403))
  zerar(sup403)
  const e1 = await erroDe(arara.redefinirSenhaDoMembro('u 1', 'senha-nova-1'))
  ok('Membros: uma requisição só na recusa', enviados.length === 1, JSON.stringify(enviados))
  ok('Membros: URL da rota do Suporte', enviados[0] && enviados[0].url === 'https://api.teste/v1/r/portal-suporte/admin/membros/u%201/senha', enviados[0] && enviados[0].url)
  ok('Membros: POST com JWT e sem chave', enviados[0] && enviados[0].method === 'POST' && enviados[0].auth === 'Bearer J1' && enviados[0].chave === null, JSON.stringify(enviados[0]))
  ok('Membros: corpo só { senha }', enviados[0] && enviados[0].body === JSON.stringify({ senha: 'senha-nova-1' }), enviados[0] && enviados[0].body)
  ok('Membros: a tela recebe a frase do servidor', e1 && e1.message === sup403.body.error, e1 && e1.message)

  const sup200 = await h519(ctxDe({ body: { senha: 'senha-nova-1' } }).ctx)
  zerar(sup200)
  const r1 = await arara.redefinirSenhaDoMembro('u1', 'senha-nova-1')
  ok('Membros: 200 resolve', sup200.status === 200 && r1 && r1.success === true && enviados.length === 1, JSON.stringify(r1))

  zerar({ status: 401, body: { error: 'Entre novamente para redefinir senha' } })
  await erroDe(arara.redefinirSenhaDoMembro('u1', 'senha-nova-1'))
  ok('Membros: 401 também não tenta a chave', enviados.length === 1 && enviados[0].chave === null, JSON.stringify(enviados))

  const crm403 = await hCrm(ctxDe({ body: { senha: 'senha-nova-1' }, setPassword: recusa }).ctx)
  ok('CRM: recusa do núcleo vira 403', crm403.status === 403, JSON.stringify(crm403))
  zerar(crm403)
  const e2 = await erroDe(crmApi.redefinirSenha('u1', 'senha-nova-1'))
  ok('CRM: uma requisição só na recusa', enviados.length === 1, JSON.stringify(enviados))
  ok('CRM: URL da rota do CRM', enviados[0] && enviados[0].url === 'https://api.teste/v1/r/portal-crm/equipe/membro/u1/senha', enviados[0] && enviados[0].url)
  ok('CRM: POST com JWT e sem chave', enviados[0] && enviados[0].method === 'POST' && enviados[0].auth === 'Bearer J1' && enviados[0].chave === null, JSON.stringify(enviados[0]))
  ok('CRM: corpo só { senha }', enviados[0] && enviados[0].body === JSON.stringify({ senha: 'senha-nova-1' }), enviados[0] && enviados[0].body)
  ok('CRM: a tela recebe a frase do servidor', e2 && e2.message === crm403.body.error, e2 && e2.message)

  const crm200 = await hCrm(ctxDe({ body: { senha: 'senha-nova-1' } }).ctx)
  zerar(crm200)
  const e3 = await erroDe(crmApi.redefinirSenha('u1', 'senha-nova-1'))
  ok('CRM: 200 resolve', crm200.status === 200 && e3 === null && enviados.length === 1, String(e3))

  // A tela Membros usa o cliente (fonte sem comentários, ocorrência única).
  const fonte = fs.readFileSync(TELA, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  ok('Membros: chama arara.redefinirSenhaDoMembro uma vez', fonte.split('arara.redefinirSenhaDoMembro(editUser.id, resetSenha)').length === 2)
  ok('Membros: não chama mais /v1/users/:id/password', !fonte.includes('/password`'))

  // ── 4. Os dois handlers, mesmas regras ──
  for (const [nome, h] of [['519', h519], ['CRM', hCrm]]) {
    for (const [caso, body] of [
      ['7 caracteres', { senha: '1234567' }],
      ['número', { senha: 12345678 }],
      ['objeto', { senha: { a: 1 } }],
      ['sem senha (só password)', { password: 'senha-nova-1' }],
      ['37 × ã = 74 bytes', { senha: 'ã'.repeat(37) }],
      ['73 bytes', { senha: 'a'.repeat(73) }],
    ]) {
      const c = ctxDe({ body })
      const r = await h(c.ctx)
      ok(`${nome}: ${caso} → 400 sem gravar`, r.status === 400 && c.chamadas.length === 0, JSON.stringify(r))
    }
    for (const [caso, senha] of [['8 caracteres', '12345678'], ['72 bytes', 'a'.repeat(72)], ['36 × ã = 72 bytes', 'ã'.repeat(36)]]) {
      const c = ctxDe({ body: { senha, password: 'outra-senha-9' } })
      const r = await h(c.ctx)
      ok(`${nome}: ${caso} → 200, grava só a senha`, r.status === 200 && c.chamadas.length === 1 && c.chamadas[0][0] === 'alvo-1' && c.chamadas[0][1] === senha, JSON.stringify(r))
    }
    const c404 = ctxDe({ body: { senha: 'senha-nova-1' }, setPassword: () => { throw new Error('users.setPassword: user not found') } })
    const r404 = await h(c404.ctx)
    ok(`${nome}: conta inexistente → 404`, r404.status === 404, JSON.stringify(r404))
    const c502 = ctxDe({ body: { senha: 'senha-nova-1' }, setPassword: () => { throw new Error('conexao 10.0.0.9 caiu: segredo-interno') } })
    const r502 = await h(c502.ctx)
    ok(`${nome}: erro interno → 502 sem o texto interno`, r502.status === 502 && !JSON.stringify(r502.body).includes('segredo-interno'), JSON.stringify(r502))
    const sem = ctxDe({ body: { senha: 'senha-nova-1' }, user: { type: 'apiKey', appSlug: 'portal-suporte', scopes: [] } })
    const rs = await h(sem.ctx)
    ok(`${nome}: chave sem pessoa → 401 sem gravar`, rs.status === 401 && sem.chamadas.length === 0, JSON.stringify(rs))
  }

  // Só o 519 confere o nível dentro do handler; no CRM é a lista ROTAS_SO_ADMIN.
  for (const papel of ['support', 'developer', 'user', '']) {
    const c = ctxDe({ body: { senha: 'senha-nova-1' }, papel })
    const r = await h519(c.ctx)
    ok(`519: perfil ${papel || 'vazio'} → 403 sem gravar`, r.status === 403 && c.chamadas.length === 0, JSON.stringify(r))
  }
  const cm = ctxDe({ body: { senha: 'senha-nova-1' }, papel: 'master' })
  const rm = await h519(cm.ctx)
  ok('519: perfil master (apelido de admin) → 200', rm.status === 200 && cm.chamadas.length === 1, JSON.stringify(rm))

  // Master do portal: só outro master redefine a senha dele.
  for (const [caso, papel, alvoRole, esperado] of [
    ['admin → master', 'admin', 'master', 403],
    ['admin → " Master " (cru normalizado)', 'admin', ' Master ', 403],
    ['gerente → master', 'gerente', 'master', 403],
    ['master → master', 'master', 'master', 200],
    ['admin → admin', 'admin', 'admin', 200],
  ]) {
    const c = ctxDe({ body: { senha: 'senha-nova-1' }, papel, alvoPerfil: { id: 'alvo-1', role: alvoRole } })
    const r = await h519(c.ctx)
    ok(`519: ${caso} → ${esperado}`, r.status === esperado && c.chamadas.length === (esperado === 200 ? 1 : 0), JSON.stringify(r))
  }
  const cf = ctxDe({ body: { senha: 'senha-nova-1' }, alvoFalha: true })
  const rf = await h519(cf.ctx)
  ok('519: perfil do alvo ilegível → 503 sem gravar', rf.status === 503 && cf.chamadas.length === 0, JSON.stringify(rf))

  fim()
})().catch((e) => { console.error(e); process.exit(1) })
