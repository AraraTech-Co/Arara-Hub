// Subseção "Aplicativos" em Membros → Editar membro → Permissões extras.
// Cada regra é provada para CADA app da lista (Faturamento e CRM).
//
// O que este teste prova:
// 1. (A1) O `userId` que vai ao POST e ao DELETE de /v1/apps/faturamento/members
//    é o `id` da linha que a LISTAGEM REAL de membros devolve (handler 278,
//    GET /profiles, carregado de verdade) — o mesmo valor que a redefinição de
//    senha (519) recebe. Nenhum objeto de membro inventado.
// 2. As três chamadas vão só com o JWT: recusa não gera segunda tentativa com a
//    chave do app.
// 3. 403 ou 404 na leitura → o campo não monta, e nenhum POST ou DELETE sai.
//    Outro erro → campo indisponível, também sem gravar.
// 4. Quem já é membro nunca é regravado (o POST é upsert e rebaixaria um admin);
//    tirar um admin do app pede confirmação; tirar quem já saiu (404) não é erro;
//    depois de gravar, o que vale é a releitura.
// 5. (A2) Membro desativado com acesso → "Ainda tem acesso ao Faturamento".
// 6. O Salvar do diálogo não leva o Faturamento. A caixa fica dentro da lista
//    "Permissões extras" (v3), com o visual das caixas dos grants.
//
// client.ts, auth-storage.ts e acesso-app.ts são carregados DE VERDADE;
// só `fetch`, `window` e `localStorage` são falsos.
// Roda com: node acesso-app.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { carregarHandler, reply, ok: okBase, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const CLIENT = process.env.ACESSO_FAT_CLIENT || path.join(APP, 'lib/arara/client.ts')
const STORAGE = path.join(APP, 'lib/arara/auth-storage.ts')
const ACESSO = process.env.ACESSO_FAT_LIB || path.join(APP, 'lib/acesso-app.ts')
const TELA = path.join(APP, '_components/admin/users-manager.tsx')
const CAMPO = path.join(APP, '_components/admin/acesso-app-campo.tsx')
const SUB = path.join(APP, '_components/admin/aplicativos-do-membro.tsx')
const CRM = process.env.ACESSO_APP_CRM || path.join(APP, 'lib/api/crm.ts')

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
process.env.NEXT_PUBLIC_ARARA_API_URL = 'https://api.teste'

let enviados = []
let respostas = []
globalThis.fetch = async (url, init) => {
  const h = new Headers(init && init.headers)
  enviados.push({ url: String(url), method: (init && init.method) || 'GET', auth: h.get('authorization'), chave: h.get('x-api-key'), body: init && init.body })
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
async function resultado(p) { try { return await p } catch (e) { return { lancou: e } } }
const urlMembros = (slug) => `https://api.teste/v1/apps/${slug}/members`
const lista = (...pares) => ({ status: 200, body: { members: pares.map(([userId, role]) => ({ userId, email: userId + '@x', name: userId, role })) } })
const soJwt = () => enviados.every((e) => e.auth === 'Bearer J1' && e.chave === null)
const gravou = () => enviados.some((e) => e.method === 'POST' || e.method === 'DELETE')


const SLUGS = ['faturamento', 'portal-crm', 'portal-horas', 'central-gestao', 'portal-cursos']

;(async () => {
  const { arara } = await import(pathToFileURL(CLIENT).href)
  const A = await import(pathToFileURL(ACESSO).href)

  // ── 0. A lista de apps ──
  ok('lista: Faturamento, CRM, Horas, Central e Aprendizado, nessa ordem, e nada mais', JSON.stringify(A.APLICATIVOS.map((a) => a.slug)) === JSON.stringify(SLUGS), JSON.stringify(A.APLICATIVOS.map((a) => a.slug)))
  const fat = A.APLICATIVOS.find((a) => a.slug === 'faturamento')
  ok('lista: descrição do Faturamento do desenho', fat && fat.nome === 'Faturamento' && fat.descricao === 'Dá acesso ao app de Faturamento pelo Hub, inclusive emitir nota fiscal em nome da empresa. Grava na hora, fora do Salvar.')
  ok('lista: toda descrição avisa que grava fora do Salvar', A.APLICATIVOS.every((a) => a.descricao.endsWith('Grava na hora, fora do Salvar.')))
  ok('papel de entrada é user', A.PAPEL_DE_ENTRADA === 'user')
  const SEM_CAIXA = ['Suporte', 'AraraTech']
  ok('sem caixa: os 2 apps do Hub, na ordem', Array.isArray(A.APPS_SEM_CAIXA) && JSON.stringify(A.APPS_SEM_CAIXA.map((a) => a.nome)) === JSON.stringify(SEM_CAIXA), JSON.stringify((A.APPS_SEM_CAIXA || []).map((a) => a.nome)))
  ok('sem caixa: nenhum app com caixa repetido aqui', (A.APPS_SEM_CAIXA || []).every((x) => !A.APLICATIVOS.some((c) => c.nome === x.nome || x.nome === 'CRM')))
  ok('sem caixa: todo app tem motivo', (A.APPS_SEM_CAIXA || []).every((x) => typeof x.motivo === 'string' && x.motivo.length > 10 && x.motivo.endsWith('.')))
  const horas = A.APLICATIVOS.find((a) => a.slug === 'portal-horas')
  const central = A.APLICATIVOS.find((a) => a.slug === 'central-gestao')
  ok('lista: Central com o nome do Hub, o nível membro e o que dá para mexer', !!central && central.nome === 'Central de Gestão' && /entra como membro/.test(central.descricao) && /quadro de decisões, no resumo e no marketing/.test(central.descricao))
  const cursos = A.APLICATIVOS.find((a) => a.slug === 'portal-cursos')
  ok('lista: Aprendizado avisa que quem entra edita e apaga cursos', !!cursos && cursos.nome === 'Aprendizado' && /criar, editar e apagar cursos e aulas/.test(cursos.descricao))
  ok('lista: Horas com o nome do Hub e a descrição do nível mais baixo', !!horas && horas.nome === 'Gestão de Horas' && /nível mais baixo/.test(horas.descricao) && /Usuários do Horas/.test(horas.descricao))

  // ── 1. A1: o membro vem da listagem real ──
  const h278 = carregarHandler('278 profiles GET /profiles (')
  const linhas = [
    { id: 'adm', email: 'adm@x', full_name: 'Adm', role: 'admin', password_hash: 'h' },
    { id: 'u-9f3c', email: 'ana@x', full_name: 'Ana', role: 'support', active: false, user_id: 'outro-campo', userId: 'outro-campo-2' },
  ]
  const listagem = await h278({
    user: { id: 'adm' }, headers: {}, query: {}, params: {},
    models: { Profile: { findById: async (id) => linhas.find((l) => l.id === id) || null, findMany: async () => linhas } },
    reply: reply(),
  })
  ok('listagem real responde 200', listagem.status === 200 && Array.isArray(listagem.body.data), JSON.stringify(listagem))
  const membro = listagem.body.data.find((l) => l.email === 'ana@x')
  ok('listagem real traz a Ana, sem o hash', membro && membro.id === 'u-9f3c' && !('password_hash' in membro), JSON.stringify(membro))

  zerar({ status: 200, body: { success: true } })
  await arara.redefinirSenhaDoMembro(membro.id, 'senha-nova-1')
  const urlSenha = enviados[0] && enviados[0].url
  ok('A1: a 519 recebe o id da linha', urlSenha === 'https://api.teste/v1/r/portal-suporte/admin/membros/u-9f3c/senha', urlSenha)

  for (const slug of SLUGS) {
    const URL_MEMBROS = urlMembros(slug)
    zerar(lista(['adm', 'admin']), lista(['adm', 'admin']), { status: 200, body: { member: {} } }, lista(['adm', 'admin'], ['u-9f3c', 'user']))
    const lido = await A.lerAcesso(arara, slug, membro.id)
    const depoisDeDar = await A.trocarAcesso(arara, slug, membro.id, true, lido)
    const post = enviados.find((e) => e.method === 'POST')
    ok(`${slug} A1: POST no app certo, userId = id da linha e papel user`, post && post.url === URL_MEMBROS && post.body === JSON.stringify({ userId: 'u-9f3c', role: 'user' }), JSON.stringify(post))
    ok(`${slug} A1: não usa user_id/userId da linha`, post && !post.body.includes('outro-campo'), post && post.body)
    ok(`${slug} dar: GET, releitura antes do POST, POST e releitura no app certo, só com JWT`, enviados.map((e) => e.method).join() === 'GET,GET,POST,GET' && enviados.every((e) => e.url.startsWith(URL_MEMBROS)) && soJwt(), JSON.stringify(enviados))
    ok(`${slug} dar: o estado é o relido`, depoisDeDar.estado === 'pronto' && depoisDeDar.papel === 'user', JSON.stringify(depoisDeDar))

    zerar({ status: 200, body: { success: true } }, lista(['adm', 'admin']))
    const depoisDeTirar = await resultado(A.trocarAcesso(arara, slug, membro.id, false, { estado: 'pronto', papel: 'user' }))
    const del = enviados[0]
    ok(`${slug} A1: DELETE na URL do id da linha`, del && del.method === 'DELETE' && del.url === URL_MEMBROS + '/u-9f3c', JSON.stringify(del))
    ok(`${slug} tirar: DELETE e releitura, só com JWT`, enviados.map((e) => e.method).join() === 'DELETE,GET' && soJwt(), JSON.stringify(enviados))
    ok(`${slug} tirar: o estado é o relido`, depoisDeTirar.estado === 'pronto' && depoisDeTirar.papel === null, JSON.stringify(depoisDeTirar))

    // ── 2 e 3. Leitura recusada ou ausente ──
    for (const [st, esperado] of [[403, 'oculto'], [404, 'oculto'], [401, 'erro'], [500, 'erro']]) {
      zerar({ status: st, body: { error: 'x' } })
      const a = await A.lerAcesso(arara, slug, 'u-9f3c')
      ok(`${slug} GET ${st} → ${esperado}, uma requisição, sem chave`, a.estado === esperado && enviados.length === 1 && soJwt(), JSON.stringify({ a, enviados }))
      const e = await erroDe(A.trocarAcesso(arara, slug, 'u-9f3c', true, a))
      ok(`${slug} GET ${st}: trocar não grava`, e !== null && enviados.length === 1 && !gravou(), JSON.stringify(enviados))
    }
    zerar({ status: 200, body: {} })
    ok(`${slug} GET sem lista → erro`, (await A.lerAcesso(arara, slug, 'u-9f3c')).estado === 'erro')

    // ── 4. Regravar, 404 no DELETE, falhas ──
    zerar()
    const jaAdmin = { estado: 'pronto', papel: 'admin' }
    const mesmo = await resultado(A.trocarAcesso(arara, slug, 'u-9f3c', true, jaAdmin))
    ok(`${slug} quem já é membro não é regravado`, mesmo === jaAdmin && enviados.length === 0, JSON.stringify(enviados))
    const semAcesso = { estado: 'pronto', papel: null }
    ok(`${slug} tirar quem não tem: nada enviado`, (await resultado(A.trocarAcesso(arara, slug, 'u-9f3c', false, semAcesso))) === semAcesso && enviados.length === 0)

    zerar({ status: 404, body: { error: 'Membership not found' } }, lista())
    const r404 = await resultado(A.trocarAcesso(arara, slug, 'u-9f3c', false, { estado: 'pronto', papel: 'user' }))
    ok(`${slug} DELETE 404 não é erro; relê`, r404.estado === 'pronto' && r404.papel === null && enviados.map((e) => e.method).join() === 'DELETE,GET', JSON.stringify(enviados))

    zerar({ status: 403, body: { error: 'Requires app owner or admin membership' } })
    const eDel = await erroDe(A.trocarAcesso(arara, slug, 'u-9f3c', false, { estado: 'pronto', papel: 'user' }))
    ok(`${slug} DELETE 403 lança e não tenta de novo`, eDel && eDel.status === 403 && enviados.length === 1, JSON.stringify(enviados))

    zerar(lista(), { status: 500, body: { error: 'falhou' } })
    const ePost = await erroDe(A.trocarAcesso(arara, slug, 'u-9f3c', true, semAcesso))
    ok(`${slug} POST 500 lança, sem segunda tentativa`, ePost && ePost.status === 500 && enviados.map((e) => e.method).join() === 'GET,POST', JSON.stringify(enviados))

    // Leitura da tela velha: abriu "sem acesso", e antes de marcar alguém deu admin.
    zerar(lista(['u-9f3c', 'admin']))
    const velho = await resultado(A.trocarAcesso(arara, slug, 'u-9f3c', true, semAcesso))
    ok(`${slug} leitura velha: admin dado no meio-tempo não é rebaixado (nenhum POST)`, !gravou() && enviados.map((e) => e.method).join() === 'GET' && soJwt(), JSON.stringify(enviados))
    ok(`${slug} leitura velha: devolve o papel relido`, velho.estado === 'pronto' && velho.papel === 'admin', JSON.stringify(velho))
    for (const st of [403, 500]) {
      zerar({ status: st, body: { error: 'x' } })
      const eRel = await erroDe(A.trocarAcesso(arara, slug, 'u-9f3c', true, semAcesso))
      ok(`${slug} releitura ${st} antes do POST: lança e não grava`, eRel !== null && enviados.length === 1 && !gravou(), JSON.stringify(enviados))
    }
  }

  const jaAdmin = { estado: 'pronto', papel: 'admin' }
  const semAcesso = { estado: 'pronto', papel: null }
  ok('tirar admin do app pede confirmação', A.pedeConfirmacao(jaAdmin, false) === true)
  ok('tirar user não pede', A.pedeConfirmacao({ estado: 'pronto', papel: 'user' }, false) === false)
  ok('dar não pede', A.pedeConfirmacao(jaAdmin, true) === false && A.pedeConfirmacao(semAcesso, true) === false)
  ok('títulos', A.tituloDaCaixa('CRM', null) === 'CRM' && A.tituloDaCaixa('CRM', 'user') === 'CRM' && A.tituloDaCaixa('CRM', 'admin') === 'CRM (admin)')

  // ── 5. A2 ──
  ok('A2: desativado com acesso avisa, com o nome do app', A.avisoDeDesativado(false, { estado: 'pronto', papel: 'user' }, 'CRM') === 'Ainda tem acesso ao CRM')
  ok('A2: desativado admin do app também avisa', A.avisoDeDesativado(false, jaAdmin, 'Faturamento') === 'Ainda tem acesso ao Faturamento')
  ok('A2: desativado sem acesso não avisa', A.avisoDeDesativado(false, semAcesso, 'CRM') === null)
  ok('A2: ativo ou sem o campo não avisa', A.avisoDeDesativado(true, jaAdmin, 'CRM') === null && A.avisoDeDesativado(undefined, jaAdmin, 'CRM') === null)
  ok('A2: sem leitura não avisa', A.avisoDeDesativado(false, { estado: 'oculto' }, 'CRM') === null && A.avisoDeDesativado(false, { estado: 'erro' }, 'CRM') === null)
  ok('A2: o membro da listagem real está desativado', membro.active === false && A.avisoDeDesativado(membro.active, { estado: 'pronto', papel: 'user' }, 'CRM') !== null)


  // ── 5b. CRM: a caixa e Usuários do CRM gravam a MESMA membership ──
  // fetch falso com estado: as memberships de portal-crm vivem num Map único,
  // e cada caminho lê o que o outro gravou.
  const { crmApi } = await import(pathToFileURL(CRM).href)
  const fetchAntes = globalThis.fetch
  const URL_CRM = urlMembros('portal-crm')
  const membros = new Map()
  globalThis.fetch = async (url, init) => {
    const u = String(url), m = (init && init.method) || 'GET'
    const h = new Headers(init && init.headers)
    const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
    if (h.get('authorization') !== 'Bearer J1') return resp(401, { error: 'sem jwt' })
    if (m === 'GET' && u === URL_CRM) return resp(200, { members: [...membros].map(([userId, role]) => ({ userId, role })) })
    if (m === 'POST' && u === URL_CRM) { const b = JSON.parse(init.body); membros.set(b.userId, b.role); return resp(200, { member: b }) }
    if (m === 'DELETE' && u.startsWith(URL_CRM + '/')) { const id = decodeURIComponent(u.slice(URL_CRM.length + 1)); return membros.delete(id) ? resp(200, { success: true }) : resp(404, { error: 'Membership not found' }) }
    return resp(404, { error: 'App not found' })
  }
  guardado.set('arara_jwt', 'J1')
  try {
    const caixa = () => A.lerAcesso(arara, 'portal-crm', 'u-9f3c')
    ok('CRM: começa sem acesso nos dois caminhos', (await caixa()).papel === null && !(await crmApi.acessos()).has('u-9f3c'))
    const eDar = await erroDe(crmApi.darAcesso('u-9f3c'))
    ok('CRM: Usuários do CRM libera sem erro', eDar === null, String(eDar))
    const lidoNaCaixa = await caixa()
    ok('CRM: liberado em Usuários do CRM aparece liberado na caixa', lidoNaCaixa.estado === 'pronto' && lidoNaCaixa.papel === 'user', JSON.stringify(lidoNaCaixa))
    const tiradoPelaCaixa = await A.trocarAcesso(arara, 'portal-crm', 'u-9f3c', false, lidoNaCaixa)
    ok('CRM: tirado pela caixa some de Usuários do CRM', tiradoPelaCaixa.papel === null && !(await crmApi.acessos()).has('u-9f3c'))
    const dadoPelaCaixa = await A.trocarAcesso(arara, 'portal-crm', 'u-9f3c', true, tiradoPelaCaixa)
    ok('CRM: liberado pela caixa aparece em Usuários do CRM', dadoPelaCaixa.papel === 'user' && (await crmApi.acessos()).has('u-9f3c'))
    const eTirar = await erroDe(crmApi.tirarAcesso('u-9f3c'))
    ok('CRM: Usuários do CRM tira sem erro', eTirar === null, String(eTirar))
    const depois = await caixa()
    ok('CRM: tirado em Usuários do CRM aparece sem acesso na caixa', depois.estado === 'pronto' && depois.papel === null, JSON.stringify(depois))
    membros.set('u-9f3c', 'admin')
    const admin = await caixa()
    ok('CRM: admin dado em Usuários do CRM não é regravado pela caixa', (await A.trocarAcesso(arara, 'portal-crm', 'u-9f3c', true, admin)) === admin && membros.get('u-9f3c') === 'admin')
  } finally {
    globalThis.fetch = fetchAntes
  }

  // ── 6. A tela (fonte sem comentários, ocorrência única) ──
  const semComentario = (f) => fs.readFileSync(f, 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const tela = semComentario(TELA)
  const TAG = '<AplicativosDoMembro key={editUser.id} membroId={editUser.id} ativo={editUser.active} />'
  ok('tela: a subseção recebe editUser.id e editUser.active', tela.split(TAG).length === 2)
  ok('tela: a subseção só aparece para membros da equipe', tela.split('{isTeam && editUser && (\n                ' + TAG).length === 2)
  const iBloco = tela.indexOf('{isMaster && (\n            <div className="space-y-1.5">\n              <Label>Permissões extras</Label>')
  const iMap = tela.indexOf('{FEATURE_GRANTS.map(', iBloco)
  const iFimLista = tela.indexOf('\n              </div>', iMap)
  const iFimBloco = tela.indexOf('\n            )}', iMap)
  const iSub = tela.indexOf('<AplicativosDoMembro')
  ok('tela: a subseção fica no bloco "Permissões extras", depois da lista dos grants',
    iBloco > 0 && iMap > iBloco && iFimLista > iMap && iSub > iFimLista && iSub < iFimBloco,
    JSON.stringify({ iBloco, iMap, iFimLista, iSub, iFimBloco }))
  ok('tela: nenhum campo de app solto na tela', !tela.includes('<AcessoAppCampo') && !tela.includes('AcessoFaturamentoCampo'))
  ok('tela: a senha usa o mesmo editUser.id', tela.split('arara.redefinirSenhaDoMembro(editUser.id, resetSenha)').length === 2)
  const salvar = tela.slice(tela.indexOf('async function handleEdit()'), tela.indexOf('async function handleDesativar()'))
  ok('tela: o Salvar não leva os apps', salvar.length > 100 && !/faturamento|portal-crm|AcessoApp|membrosDoApp|APLICATIVOS/i.test(salvar), salvar.length)

  const sub = semComentario(SUB)
  ok('subseção: começa fechada', sub.split('const [aberto, setAberto] = useState(false)').length === 2)
  ok('subseção: as caixas só montam aberta', sub.split('{aberto && (').length === 2 && sub.indexOf('{aberto && (') < sub.indexOf('<AcessoAppCampo'))
  ok('subseção: uma caixa por app da lista', sub.includes('APLICATIVOS.map((app) => (') && sub.split('<AcessoAppCampo key={app.slug} app={app} membroId={membroId} ativo={ativo} aoLer={aoLer} />').length === 2)
  const iAberto = sub.indexOf('{aberto && ('), iCaixas = sub.indexOf('<AcessoAppCampo'), iSem = sub.indexOf('APPS_SEM_CAIXA.map((app) => (')
  ok('subseção: os apps sem caixa aparecem, abertos e depois das caixas', sub.split('APPS_SEM_CAIXA.map((app) => (').length === 2 && iAberto > 0 && iCaixas > iAberto && iSem > iCaixas, JSON.stringify({ iAberto, iCaixas, iSem }))
  ok('subseção: cada app sem caixa mostra nome e motivo', sub.split('{app.nome}</span>: {app.motivo}').length === 2)
  ok('subseção: seta que abre e fecha', sub.includes('onClick={() => setAberto((v) => !v)}') && sub.includes('aria-expanded={aberto}') && sub.includes('ChevronDown') && sub.includes('ChevronRight'))

  const campo = semComentario(CAMPO)
  const classeDe = (txt, marca) => { const m = txt.match(new RegExp(marca + '[\\s\\S]*?className="([^"]+)"')); return m && m[1] }
  const labelTela = classeDe(tela.slice(iMap), '<label'), labelCampo = classeDe(campo, '<label')
  ok('campo: cartão com as classes das caixas dos grants', !!labelTela && labelTela === labelCampo, JSON.stringify({ labelTela, labelCampo }))
  const inputTela = classeDe(tela.slice(iMap), '<input'), inputCampo = classeDe(campo, '<input')
  ok('campo: caixa com as classes das caixas dos grants', !!inputTela && inputTela === inputCampo, JSON.stringify({ inputTela, inputCampo }))
  ok('campo: com leitura oculta não monta', campo.split("if (acesso.estado === 'oculto') return null").length === 2)
  ok('campo: lê e troca pelo cliente real, no slug do app', campo.split('lerAcesso(arara, ').length === 3 && campo.split('lerAcesso(arara, app.slug, membroId)').length === 3 && campo.split('trocarAcesso(arara, ').length === 2 && campo.split('trocarAcesso(arara, app.slug, membroId, querAcesso, acesso)').length === 2 && !/'(faturamento|portal-crm)'/.test(campo) && campo.includes('onChange={(e) => trocar(e.target.checked)}'))
  ok('campo: confirma antes de tirar admin', campo.includes('pedeConfirmacao(acesso, querAcesso)') && campo.includes('window.confirm('))
  ok('campo: é uma caixa de marcar', campo.split('type="checkbox"').length === 2 && !campo.includes('<Select'))
  ok('campo: marcada só com acesso lido', campo.split('const marcado = pronto && papel !== null').length === 2 && campo.split('checked={marcado}').length === 2)
  ok('campo: desabilitado sem leitura e enquanto grava', campo.split('disabled={!pronto || salvando}').length === 2)
  ok('campo: título e descrição do app', campo.includes('{tituloDaCaixa(app.nome, papel)}') && campo.split('{app.descricao}').length === 2)
  ok('campo: mostra o estado da leitura', campo.includes("acesso.estado === 'conferindo' && (") && campo.includes('Conferindo…') && campo.includes("acesso.estado === 'erro' && ("))

  ok('sentinela: total de casos', casos === 178, casos)
  fim()
})().catch((e) => { console.log('FALHA  erro fora de caso: ' + (e && e.stack || e)); process.exit(1) })
