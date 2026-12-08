// Campo "Faturamento" em Membros → Editar membro.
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
// client.ts, auth-storage.ts e acesso-faturamento.ts são carregados DE VERDADE;
// só `fetch`, `window` e `localStorage` são falsos.
// Roda com: node acesso-faturamento.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { carregarHandler, reply, ok: okBase, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const CLIENT = process.env.ACESSO_FAT_CLIENT || path.join(APP, 'lib/arara/client.ts')
const STORAGE = path.join(APP, 'lib/arara/auth-storage.ts')
const ACESSO = process.env.ACESSO_FAT_LIB || path.join(APP, 'lib/acesso-faturamento.ts')
const TELA = path.join(APP, '_components/admin/users-manager.tsx')
const CAMPO = path.join(APP, '_components/admin/acesso-faturamento-campo.tsx')

registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './auth-storage' || esp === '@/lib/arara/auth-storage') return { url: pathToFileURL(STORAGE).href, shortCircuit: true }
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
const URL_MEMBROS = 'https://api.teste/v1/apps/faturamento/members'
const lista = (...pares) => ({ status: 200, body: { members: pares.map(([userId, role]) => ({ userId, email: userId + '@x', name: userId, role })) } })
const soJwt = () => enviados.every((e) => e.auth === 'Bearer J1' && e.chave === null)
const gravou = () => enviados.some((e) => e.method === 'POST' || e.method === 'DELETE')

;(async () => {
  const { arara } = await import(pathToFileURL(CLIENT).href)
  const A = await import(pathToFileURL(ACESSO).href)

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

  zerar(lista(['adm', 'admin']), { status: 200, body: { member: {} } }, lista(['adm', 'admin'], ['u-9f3c', 'user']))
  const lido = await A.lerAcesso(arara, membro.id)
  const depoisDeDar = await A.trocarAcesso(arara, membro.id, true, lido)
  const post = enviados.find((e) => e.method === 'POST')
  ok('A1: POST leva userId = id da linha e papel user', post && post.url === URL_MEMBROS && post.body === JSON.stringify({ userId: 'u-9f3c', role: 'user' }), JSON.stringify(post))
  ok('A1: não usa user_id/userId da linha', post && !post.body.includes('outro-campo'), post && post.body)
  ok('dar: GET, POST e releitura, só com JWT', enviados.map((e) => e.method).join() === 'GET,POST,GET' && soJwt(), JSON.stringify(enviados))
  ok('dar: o estado é o relido', depoisDeDar.estado === 'pronto' && depoisDeDar.papel === 'user', JSON.stringify(depoisDeDar))

  zerar({ status: 200, body: { success: true } }, lista(['adm', 'admin']))
  const depoisDeTirar = await A.trocarAcesso(arara, membro.id, false, depoisDeDar)
  const del = enviados[0]
  ok('A1: DELETE na URL do id da linha', del && del.method === 'DELETE' && del.url === URL_MEMBROS + '/u-9f3c', JSON.stringify(del))
  ok('tirar: DELETE e releitura, só com JWT', enviados.map((e) => e.method).join() === 'DELETE,GET' && soJwt(), JSON.stringify(enviados))
  ok('tirar: o estado é o relido', depoisDeTirar.estado === 'pronto' && depoisDeTirar.papel === null, JSON.stringify(depoisDeTirar))

  // ── 2 e 3. Leitura recusada ou ausente ──
  for (const [st, esperado] of [[403, 'oculto'], [404, 'oculto'], [401, 'erro'], [500, 'erro']]) {
    zerar({ status: st, body: { error: 'x' } })
    const a = await A.lerAcesso(arara, 'u-9f3c')
    ok(`GET ${st} → ${esperado}, uma requisição, sem chave`, a.estado === esperado && enviados.length === 1 && soJwt(), JSON.stringify({ a, enviados }))
    const e = await erroDe(A.trocarAcesso(arara, 'u-9f3c', true, a))
    ok(`GET ${st}: trocar não grava`, e !== null && enviados.length === 1 && !gravou(), JSON.stringify(enviados))
  }
  zerar({ status: 200, body: {} })
  ok('GET sem lista → erro', (await A.lerAcesso(arara, 'u-9f3c')).estado === 'erro')

  // ── 4. Regravar, confirmar, 404 no DELETE, falha do POST ──
  zerar()
  const jaAdmin = { estado: 'pronto', papel: 'admin' }
  const mesmo = await resultado(A.trocarAcesso(arara, 'u-9f3c', true, jaAdmin))
  ok('quem já é membro não é regravado', mesmo === jaAdmin && enviados.length === 0, JSON.stringify(enviados))
  const semAcesso = { estado: 'pronto', papel: null }
  ok('tirar quem não tem: nada enviado', (await resultado(A.trocarAcesso(arara, 'u-9f3c', false, semAcesso))) === semAcesso && enviados.length === 0)
  ok('tirar admin do app pede confirmação', A.pedeConfirmacao(jaAdmin, false) === true)
  ok('tirar user não pede', A.pedeConfirmacao({ estado: 'pronto', papel: 'user' }, false) === false)
  ok('dar não pede', A.pedeConfirmacao(jaAdmin, true) === false && A.pedeConfirmacao(semAcesso, true) === false)

  zerar({ status: 404, body: { error: 'Membership not found' } }, lista())
  const r404 = await resultado(A.trocarAcesso(arara, 'u-9f3c', false, { estado: 'pronto', papel: 'user' }))
  ok('DELETE 404 não é erro; relê', r404.estado === 'pronto' && r404.papel === null && enviados.map((e) => e.method).join() === 'DELETE,GET', JSON.stringify(enviados))

  zerar({ status: 403, body: { error: 'Requires app owner or admin membership' } })
  const eDel = await erroDe(A.trocarAcesso(arara, 'u-9f3c', false, { estado: 'pronto', papel: 'user' }))
  ok('DELETE 403 lança e não tenta de novo', eDel && eDel.status === 403 && enviados.length === 1, JSON.stringify(enviados))

  zerar({ status: 500, body: { error: 'falhou' } })
  const ePost = await erroDe(A.trocarAcesso(arara, 'u-9f3c', true, semAcesso))
  ok('POST 500 lança, sem segunda tentativa', ePost && ePost.status === 500 && enviados.length === 1, JSON.stringify(enviados))

  ok('rótulos', A.rotuloDoAcesso(null) === 'Sem acesso' && A.rotuloDoAcesso('user') === 'Com acesso' && A.rotuloDoAcesso('admin') === 'Com acesso (admin)')
  ok('slug e papel do desenho', A.SLUG_FATURAMENTO === 'faturamento' && A.PAPEL_FATURAMENTO === 'user')

  // ── 5. A2 ──
  ok('A2: desativado com acesso avisa', A.avisoDeDesativado(false, { estado: 'pronto', papel: 'user' }) === 'Ainda tem acesso ao Faturamento')
  ok('A2: desativado admin do app também avisa', A.avisoDeDesativado(false, jaAdmin) === 'Ainda tem acesso ao Faturamento')
  ok('A2: desativado sem acesso não avisa', A.avisoDeDesativado(false, semAcesso) === null)
  ok('A2: ativo ou sem o campo não avisa', A.avisoDeDesativado(true, jaAdmin) === null && A.avisoDeDesativado(undefined, jaAdmin) === null)
  ok('A2: sem leitura não avisa', A.avisoDeDesativado(false, { estado: 'oculto' }) === null && A.avisoDeDesativado(false, { estado: 'erro' }) === null)
  ok('A2: o membro da listagem real está desativado', membro.active === false && A.avisoDeDesativado(membro.active, { estado: 'pronto', papel: 'user' }) !== null)

  // ── 6. A tela (fonte sem comentários, ocorrência única) ──
  const semComentario = (f) => fs.readFileSync(f, 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const tela = semComentario(TELA)
  ok('tela: o campo recebe editUser.id e editUser.active', tela.split('<AcessoFaturamentoCampo membroId={editUser.id} ativo={editUser.active} />').length === 2)
  ok('tela: o campo só aparece para membros da equipe', tela.split('{isTeam && editUser && (\n                  <AcessoFaturamentoCampo').length === 2)
  // Posição (v3): dentro do bloco de master de "Permissões extras", depois das
  // caixas dos grants e antes do fim do bloco.
  const iBloco = tela.indexOf('{isMaster && (\n            <div className="space-y-1.5">\n              <Label>Permissões extras</Label>')
  const iMap = tela.indexOf('{FEATURE_GRANTS.map(', iBloco)
  const iFimBloco = tela.indexOf('\n            )}', iMap)
  const iCampo = tela.indexOf('<AcessoFaturamentoCampo')
  ok('tela: o campo fica dentro da lista "Permissões extras", depois dos grants',
    iBloco > 0 && iMap > iBloco && iFimBloco > iMap && iCampo > iMap && iCampo < iFimBloco,
    JSON.stringify({ iBloco, iMap, iCampo, iFimBloco }))
  ok('tela: a senha usa o mesmo editUser.id', tela.split('arara.redefinirSenhaDoMembro(editUser.id, resetSenha)').length === 2)
  const salvar = tela.slice(tela.indexOf('async function handleEdit()'), tela.indexOf('async function handleDesativar()'))
  ok('tela: o Salvar não leva o Faturamento', salvar.length > 100 && !/faturamento|AcessoApp|membrosDoApp/i.test(salvar), salvar.length)
  const campo = semComentario(CAMPO)
  // O cartão tem o mesmo visual das caixas dos grants: as classes saem da tela.
  const classeDe = (txt, marca) => { const m = txt.match(new RegExp(marca + '[\\s\\S]*?className="([^"]+)"')); return m && m[1] }
  const labelTela = classeDe(tela.slice(iMap), '<label'), labelCampo = classeDe(campo, '<label')
  ok('campo: cartão com as classes das caixas dos grants', !!labelTela && labelTela === labelCampo, JSON.stringify({ labelTela, labelCampo }))
  const inputTela = classeDe(tela.slice(iMap), '<input'), inputCampo = classeDe(campo, '<input')
  ok('campo: caixa com as classes das caixas dos grants', !!inputTela && inputTela === inputCampo, JSON.stringify({ inputTela, inputCampo }))
  ok('campo: com leitura oculta não monta', campo.split("if (acesso.estado === 'oculto') return null").length === 2)
  ok('campo: lê e troca pelo cliente real', campo.includes('lerAcesso(arara, membroId)') && campo.includes('trocarAcesso(arara, membroId, querAcesso, acesso)') && campo.includes('onChange={(e) => trocar(e.target.checked)}'))
  ok('campo: confirma antes de tirar admin', campo.includes('pedeConfirmacao(acesso, querAcesso)') && campo.includes('window.confirm('))
  ok('campo: é uma caixa de marcar', campo.split('type="checkbox"').length === 2 && !campo.includes('<Select'))
  ok('campo: marcada só com acesso lido', campo.split('const marcado = pronto && papel !== null').length === 2 && campo.split('checked={marcado}').length === 2)
  ok('campo: desabilitado sem leitura e enquanto grava', campo.split('disabled={!pronto || salvando}').length === 2)
  const DESC = 'Dá acesso ao app de Faturamento pelo Hub, inclusive emitir nota fiscal em nome da empresa. Grava na hora, fora do Salvar.'
  ok('campo: descrição do desenho', campo.split(`'${DESC}'`).length === 2 && campo.split('{DESCRICAO_FATURAMENTO}').length === 2)
  ok('campo: mostra o estado da leitura', campo.includes("acesso.estado === 'conferindo' && (") && campo.includes('Conferindo…') && campo.includes("acesso.estado === 'erro' && (") && campo.includes('Não foi possível ler o acesso ao Faturamento.'))

  ok('sentinela: total de casos', casos === 50, casos)
  fim()
})().catch((e) => { console.log('FALHA  erro fora de caso: ' + (e && e.stack || e)); process.exit(1) })
