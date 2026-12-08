// Acompanhamento pelo link — o que a tela manda para o servidor.
//
// As duas chamadas da página /acompanhar (ler o chamado e responder) vão pela
// porta do token público, sem login e sem chave de app: a prova de posse é o
// par número + código, conferido no servidor.
//
// O QUE SE GARANTE:
//   1. `acompanhamentoPublico.consultar` e `.responder` (app/lib/arara/client.ts,
//      carregado DE VERDADE; só fetch, window e localStorage são falsos) mandam
//      exatamente estes cabeçalhos, mesmo com JWT e chave de app guardados:
//        - `content-type`;
//        - `x-portal-sessao`, só quando há sessão (o webhook ignora; está aqui
//          para não aparecer de surpresa depois);
//        - nenhum `authorization`, nenhum `x-api-key`;
//      e a URL leva `?token=` com o token público; um 401 não tenta de novo.
//   2. A página usa essas duas funções e nenhuma outra chamada para esses
//      caminhos.
//   3. No `responder` da página, o campo só é limpo DEPOIS do envio que deu
//      certo, dentro do `try`, e nunca no `catch`: um 400 (texto longo demais)
//      mantém o texto na tela. A leitura é do código sem comentários.
//
// Roda com: node resposta-publica-tela.test.js
// TELA_CLIENT_ALVO / TELA_PAGINA_ALVO apontam para cópias mutadas.
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok, fim } = require('./_carregar.js')

const CLIENT = process.env.TELA_CLIENT_ALVO || path.resolve(__dirname, '../../app/lib/arara/client.ts')
const STORAGE = path.resolve(__dirname, '../../app/lib/arara/auth-storage.ts')
const PAGINA = process.env.TELA_PAGINA_ALVO || path.resolve(__dirname, '../../app/(public)/acompanhar/page.tsx')
const TOKEN = 'portal-suporte-recuperacao-publica'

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

let enviados = []
let statusDaResposta = 200
globalThis.fetch = async (url, init) => {
  const cab = {}
  new Headers(init.headers).forEach((v, k) => { cab[k] = v })
  enviados.push({ url: String(url), metodo: init.method, cabecalhos: cab, corpo: init.body ? JSON.parse(init.body) : null })
  const s = statusDaResposta
  return { ok: s >= 200 && s < 300, status: s, json: async () => (s < 300 ? { data: {} } : { error: 'recusado' }) }
}

function navegador({ sessao }) {
  guardado.clear(); enviados = []; statusDaResposta = 200
  guardado.set('arara_jwt', 'JWT-GUARDADO')
  guardado.set('arara_app_key:portal-suporte', 'sk_live_GUARDADA')
  if (sessao) guardado.set('portal_sessao', 'abc.def')
}

const nomes = (e) => Object.keys(e.cabecalhos).sort().join(',')

/** Código sem comentários de linha e de bloco (a URL `https://` é preservada). */
function semComentarios(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

;(async () => {
  const mod = await import(pathToFileURL(CLIENT).href)
  const pub = mod.acompanhamentoPublico
  ok('client.ts exporta acompanhamentoPublico com consultar e responder',
    !!pub && typeof pub.consultar === 'function' && typeof pub.responder === 'function', Object.keys(mod))
  if (!pub || typeof pub.consultar !== 'function' || typeof pub.responder !== 'function') return fim()

  const casos = [
    ['consultar', () => pub.consultar('TCK000100', 'ABC234'), '/v1/r/portal-suporte/tickets/acompanhar', { numero: 'TCK000100', codigo: 'ABC234' }],
    ['responder', () => pub.responder('TCK000100', 'ABC234', 'oi'), '/v1/r/portal-suporte/tickets/public/reply', { numero: 'TCK000100', codigo: 'ABC234', mensagem: 'oi' }],
  ]
  for (const [nome, chamar, caminho, corpo] of casos) {
    for (const sessao of [false, true]) {
      navegador({ sessao })
      await chamar()
      const e = enviados[0] || { cabecalhos: {}, url: '' }
      const rotulo = `${nome} ${sessao ? 'com' : 'sem'} sessão`
      ok(`${rotulo}: uma requisição POST`, enviados.length === 1 && e.metodo === 'POST', enviados)
      ok(`${rotulo}: cabeçalhos exatos`, nomes(e) === (sessao ? 'content-type,x-portal-sessao' : 'content-type'), e.cabecalhos)
      ok(`${rotulo}: sem authorization e sem x-api-key`, !('authorization' in e.cabecalhos) && !('x-api-key' in e.cabecalhos), e.cabecalhos)
      ok(`${rotulo}: URL com o token público`, e.url === `https://api.teste${caminho}?token=${TOKEN}`, e.url)
      ok(`${rotulo}: corpo`, JSON.stringify(e.corpo) === JSON.stringify(corpo), e.corpo)
    }
    navegador({ sessao: false })
    statusDaResposta = 401
    let erro = null
    try { await chamar() } catch (x) { erro = x }
    ok(`${nome}: 401 vira erro e não tenta de novo`, !!erro && enviados.length === 1, { erro: erro && erro.message, n: enviados.length })
  }

  // ── a página ───────────────────────────────────────────────────────────────
  const pag = semComentarios(fs.readFileSync(PAGINA, 'utf8'))
  const ocorr = (t) => pag.split(t).length - 1
  ok('página chama acompanhamentoPublico.consultar uma vez', ocorr('acompanhamentoPublico.consultar(') === 1, ocorr('acompanhamentoPublico.consultar('))
  ok('página chama acompanhamentoPublico.responder uma vez', ocorr('acompanhamentoPublico.responder(') === 1, ocorr('acompanhamentoPublico.responder('))
  ok('página não monta as URLs das duas rotas por conta própria',
    ocorr('tickets/acompanhar') === 0 && ocorr('tickets/public/reply') === 0 && ocorr('araraFetch') === 0,
    { a: ocorr('tickets/acompanhar'), r: ocorr('tickets/public/reply'), f: ocorr('araraFetch') })

  const ini = pag.indexOf('const responder = async')
  const fimR = pag.indexOf('const enviar =', ini)
  const resp = ini >= 0 && fimR > ini ? pag.slice(ini, fimR) : ''
  ok('achei o responder da página', resp.length > 0)
  const iTry = resp.indexOf('try {')
  const iAwait = resp.indexOf('await acompanhamentoPublico.responder(')
  const iCatch = resp.indexOf('} catch')
  const limpar = "setResposta('')"
  const iLimpa = resp.indexOf(limpar)
  ok('responder limpa o campo uma vez só', resp.split(limpar).length - 1 === 1, resp.split(limpar).length - 1)
  ok('a limpeza vem depois do await do envio, dentro do try',
    iTry >= 0 && iAwait > iTry && iLimpa > iAwait && iCatch > iLimpa, { iTry, iAwait, iLimpa, iCatch })
  ok('o catch não limpa o campo', iCatch >= 0 && resp.slice(iCatch).indexOf(limpar) < 0)

  fim()
})()
