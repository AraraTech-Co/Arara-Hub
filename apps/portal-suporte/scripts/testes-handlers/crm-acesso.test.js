// Usuários do CRM: dar a entrada no app portal-crm sem rebaixar quem já é membro.
// Desenho: docs/portal-suporte/2026-12-08-desenho-crm-vincular-sem-rebaixar.md
//
// O crm.ts é carregado DE VERDADE; só `fetch`, `window` e `localStorage` são
// falsos. O fetch falso guarda as memberships num Map, como a plataforma:
// o POST é upsert (troca o papel de quem já é membro).
// Roda com: node crm-acesso.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok: okBase, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const RAIZ = path.resolve(__dirname, '../../../..')
const CLIENT = path.join(APP, 'lib/arara/client.ts')
const STORAGE = path.join(APP, 'lib/arara/auth-storage.ts')
const CRM = process.env.CRM_ACESSO_LIB || path.join(APP, 'lib/api/crm.ts')
const PAPEIS_API = path.join(RAIZ, 'packages/api/src/lib/canonical-roles.ts')

registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage' || esp === '@/lib/arara/auth-storage') return { url: pathToFileURL(STORAGE).href, shortCircuit: true }
    if (esp === '@/lib/arara/client') return { url: pathToFileURL(CLIENT).href, shortCircuit: true }
    return proximo(esp, ctx)
  },
})

let casos = 0
function ok(nome, cond, detalhe) { casos++; okBase(nome, cond, detalhe) }

const guardado = new Map()
globalThis.window = {}
globalThis.localStorage = {
  getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
  setItem: (k, v) => { guardado.set(k, String(v)) },
  removeItem: (k) => { guardado.delete(k) },
}
guardado.set('arara_jwt', 'J1')
process.env.NEXT_PUBLIC_ARARA_API_URL = 'https://api.teste'

const URL_MEMBROS = 'https://api.teste/v1/apps/portal-crm/members'
const URL_FICHA = 'https://api.teste/v1/r/portal-crm/equipe/membro'
let membros = new Map()
let fichas = []
let enviados = []
let registro = { status: 409, body: { error: 'Email already registered' } } // o 409 real da API (auth/routes.ts:40)
let falhaNoGet = null // { status, body } para a próxima leitura da lista
globalThis.fetch = async (url, init) => {
  const u = String(url), m = (init && init.method) || 'GET'
  const h = new Headers(init && init.headers)
  enviados.push({ url: u, method: m, body: init && init.body })
  const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
  // O register é público: não leva o JWT.
  if (m === 'POST' && u === 'https://api.teste/v1/auth/register') return resp(registro.status, registro.body)
  if (h.get('authorization') !== 'Bearer J1') return resp(401, { error: 'sem jwt' })
  if (m === 'GET' && u === URL_MEMBROS) {
    if (falhaNoGet) { const f = falhaNoGet; falhaNoGet = null; return resp(f.status, f.body) }
    return resp(200, { members: [...membros].map(([userId, role]) => ({ userId, email: userId + '@x', name: userId, role })) })
  }
  if (m === 'POST' && u === URL_MEMBROS) { const b = JSON.parse(init.body); membros.set(b.userId, b.role); return resp(200, { member: b }) }
  if (m === 'POST' && u === URL_FICHA) { fichas.push(JSON.parse(init.body)); return resp(200, {}) }
  return resp(404, { error: 'rota não preparada' })
}
function zerar(inicial) { membros = new Map(Object.entries(inicial || {})); fichas = []; enviados = []; falhaNoGet = null }
const posts = () => enviados.filter((e) => e.method === 'POST' && e.url === URL_MEMBROS)
const metodos = () => enviados.filter((e) => e.url === URL_MEMBROS).map((e) => e.method).join()
async function erroDe(p) { try { await p; return null } catch (e) { return e } }

;(async () => {
  const C = await import(pathToFileURL(CRM).href)
  const { crmApi } = C

  // ── 1. Quem não é membro recebe o POST, com o papel calculado ──
  zerar({ outro: 'admin' })
  await crmApi.darAcesso('u1', 'user')
  ok('1 não membro + user: relê e faz o POST', metodos() === 'GET,POST' && membros.get('u1') === 'user', metodos())
  zerar()
  await crmApi.vincular({ id: 'u2', email: 'u2@x', nome: 'U2', role: 'admin' })
  ok('1 não membro + Novo usuário admin: ficha gravada e POST admin', fichas.length === 1 && posts().length === 1 && membros.get('u2') === 'admin', JSON.stringify({ fichas, m: [...membros] }))

  // ── 2. Membro admin nunca é rebaixado ──
  zerar({ u3: 'admin' })
  await crmApi.darAcesso('u3', C.papelDePlataforma('vendedor'))
  ok('2 admin + Liberar como vendedor: nenhum POST, continua admin', posts().length === 0 && membros.get('u3') === 'admin' && metodos() === 'GET', metodos())
  zerar({ u3: 'admin' })
  await crmApi.vincular({ id: 'u3', email: 'u3@x', nome: 'U3', role: 'vendedor' })
  ok('2 admin + Novo usuário vendedor: ficha gravada, membership intacta', fichas.length === 1 && posts().length === 0 && membros.get('u3') === 'admin', JSON.stringify([...membros]))
  zerar({ u3: 'admin' })
  await crmApi.darAcesso('u3', 'admin')
  ok('2 admin + pedido admin: nenhum POST (igual não regrava)', posts().length === 0 && membros.get('u3') === 'admin')

  // ── 3. Membro user + Novo usuário admin sobe (decisão do Leonardo, 08/12) ──
  zerar({ u4: 'user' })
  await crmApi.vincular({ id: 'u4', email: 'u4@x', nome: 'U4', role: 'admin' })
  ok('3 user + Novo usuário admin: POST admin', posts().length === 1 && membros.get('u4') === 'admin', JSON.stringify([...membros]))

  // ── 4. Papel maior que o pedido ──
  zerar({ u5: 'support' })
  await crmApi.darAcesso('u5', 'user')
  ok('4 support + pedido user: nenhum POST', posts().length === 0 && membros.get('u5') === 'support')
  zerar({ u5: 'developer' })
  await crmApi.darAcesso('u5', 'user')
  ok('4 developer + pedido user: nenhum POST', posts().length === 0 && membros.get('u5') === 'developer')
  zerar({ u5: 'support' })
  await crmApi.darAcesso('u5', 'admin')
  ok('4 support + pedido admin: sobe', posts().length === 1 && membros.get('u5') === 'admin')

  // ── 5. Apelido normalizado; desconhecido conta como o maior ──
  zerar({ u6: 'vendedor' })
  await crmApi.darAcesso('u6', 'admin')
  ok('5 apelido vendedor + pedido admin: POST admin', posts().length === 1 && membros.get('u6') === 'admin', JSON.stringify([...membros]))
  zerar({ u6: 'owner' })
  await crmApi.darAcesso('u6', 'user')
  ok('5 apelido owner + pedido user: nenhum POST', posts().length === 0 && membros.get('u6') === 'owner')
  zerar({ u6: ' Vendedor ' })
  await crmApi.darAcesso('u6', 'admin')
  ok('5 apelido com espaço e maiúscula: normaliza (vendedor = user) e sobe para admin', posts().length === 1 && membros.get('u6') === 'admin')
  zerar({ u6: 'vendedor' })
  await crmApi.darAcesso('u6', 'user')
  ok('5 apelido vendedor + pedido user: nenhum POST (mesmo papel)', posts().length === 0 && membros.get('u6') === 'vendedor')
  zerar({ u7: 'papel-estranho' })
  await crmApi.darAcesso('u7', 'admin')
  ok('5 papel desconhecido + pedido admin: nenhum POST', posts().length === 0 && membros.get('u7') === 'papel-estranho')
  for (const herdado of ['constructor', 'toString', '__proto__']) {
    zerar({ u7: herdado })
    await crmApi.darAcesso('u7', 'admin')
    ok(`5 papel "${herdado}" (propriedade herdada) conta como desconhecido: nenhum POST`, posts().length === 0 && membros.get('u7') === herdado)
  }
  zerar({ u7: '' })
  await crmApi.darAcesso('u7', 'admin')
  ok('5 papel vazio conta como desconhecido: nenhum POST', posts().length === 0)

  // ── 6. Releitura com erro não grava ──
  for (const [st, nome] of [[403, 'SemAcessoAoCrm'], [500, 'Error']]) {
    zerar(); falhaNoGet = { status: st, body: { error: 'x' } }
    const e = await erroDe(crmApi.darAcesso('u8', 'user'))
    ok(`6 releitura ${st}: lança ${nome} e não grava`, e && e.name === nome && posts().length === 0 && !membros.has('u8'), String(e))
  }
  zerar(); falhaNoGet = { status: 200, body: {} }
  const eLista = await erroDe(crmApi.darAcesso('u8', 'user'))
  ok('6 releitura sem lista: lança e não grava', eLista !== null && posts().length === 0, String(eLista))
  zerar(); falhaNoGet = { status: 200, body: { members: 'x' } }
  ok('6 lista que não é array: lança e não grava', (await erroDe(crmApi.darAcesso('u8', 'user'))) !== null && posts().length === 0)
  zerar(); falhaNoGet = { status: 500, body: {} }
  const eVinc = await erroDe(crmApi.vincular({ id: 'u8', email: 'u8@x', nome: 'U8', role: 'vendedor' }))
  ok('6 vincular com releitura 500: ficha gravada, membership não, e lança', eVinc !== null && fichas.length === 1 && posts().length === 0)

  // ── 7. O id procurado é o userId da linha ──
  zerar({ 'u9-outro': 'admin' })
  await crmApi.darAcesso('u9', 'user')
  ok('7 outro membro na lista não conta: POST para u9', posts().length === 1 && membros.get('u9') === 'user' && membros.get('u9-outro') === 'admin')
  zerar({ u9: 'admin' })
  ok('7 papelNoCrm devolve o papel cru da linha', (await crmApi.papelNoCrm('u9')) === 'admin' && (await crmApi.papelNoCrm('ninguem')) === null)

  // ── 7b. A cópia da tabela de apelidos é igual à da API ──
  const textoApi = fs.readFileSync(PAPEIS_API, 'utf8')
  const bloco = textoApi.split('const ALIASES: Record<string, CanonicalRole> = {')
  ok('7b a tabela da API existe uma vez', bloco.length === 2, bloco.length)
  const daApi = {}
  for (const l of (bloco[1] || '').split('\n}')[0].split('\n')) {
    const m = l.match(/^\s*([a-z]+):\s*'([a-z]+)',\s*$/)
    if (m) daApi[m[1]] = m[2]
  }
  const copia = C.APELIDOS_DE_PAPEL
  const chaves = [...new Set([...Object.keys(daApi), ...Object.keys(copia)])].sort()
  const diferentes = chaves.filter((k) => daApi[k] !== copia[k])
  ok('7b cópia = API, chave a chave', Object.keys(daApi).length >= 15 && diferentes.length === 0, JSON.stringify({ n: Object.keys(daApi).length, diferentes }))
  ok('7b ranks', C.rankDoPapel('user') < C.rankDoPapel('support') && C.rankDoPapel('support') < C.rankDoPapel('developer') && C.rankDoPapel('developer') < C.rankDoPapel('admin') && C.rankDoPapel('xyz') > C.rankDoPapel('admin'))

  // ── 8. Novo usuário com e-mail que já tem conta (409 sem id) ──
  zerar({ u10: 'admin' })
  const e409 = await erroDe(crmApi.criar({ email: 'ja@x', nome: 'Já', senha: 'senha-123', role: 'vendedor' }))
  const msg = e409 ? e409.message : ''
  ok('8 409: lança sem gravar ficha nem membership', e409 !== null && fichas.length === 0 && posts().length === 0, JSON.stringify({ msg, enviados }))
  ok('8 409: aponta o caminho que existe na tela', msg.includes('Equipe → Membros → Editar Membro → Permissões extras → Aplicativos → CRM') && !msg.includes('Vincular conta existente'), msg)
  registro = { status: 201, body: {} }
  zerar()
  const eSemId = await erroDe(crmApi.criar({ email: 'n@x', nome: 'N', senha: 'senha-123', role: 'vendedor' }))
  ok('8 201 sem id: outra mensagem, sem gravar', eSemId && !eSemId.message.includes('Aplicativos') && fichas.length === 0 && posts().length === 0, eSemId && eSemId.message)
  registro = { status: 409, body: { error: 'Email already registered' } }

  // Os rótulos do caminho existem na tela (fonte sem comentários).
  const sem = (f) => fs.readFileSync(path.join(APP, f), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const menu = sem('_components/admin/admin-sidebar.tsx')
  const tela = sem('_components/admin/users-manager.tsx')
  const sub = sem('_components/admin/aplicativos-do-membro.tsx')
  ok('8 rótulos: menu Equipe → Membros', menu.includes("label: 'Equipe',") && menu.includes("{ href: '/admin/team-members',  label: 'Membros',"))
  ok('8 rótulos: Editar Membro e Permissões extras', tela.includes("<DialogTitle>Editar {isTeam ? 'Membro' : 'Usuário'}</DialogTitle>") && tela.includes('<Label>Permissões extras</Label>'))
  ok('8 rótulos: Aplicativos e a caixa CRM', /\n\s*Aplicativos\n/.test(sub) && (await import(pathToFileURL(path.join(APP, 'lib/acesso-app.ts')).href)).APLICATIVOS.some((a) => a.slug === 'portal-crm' && a.nome === 'CRM'))

  ok('sentinela: total de casos', casos === 34, casos)
  fim()
})().catch((e) => { console.log('FALHA  erro fora de caso: ' + (e && e.stack || e)); process.exit(1) })
