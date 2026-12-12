// Link direto do Kanban Dev (?cardId=) e volta ao endereço pedido depois do login.
const fs = require('node:fs')
const path = require('node:path')
const { ok, fim } = require('./_carregar.js')
const { registrarTS, importarTela } = require('./_tela.js')

registrarTS([])
const APP = path.resolve(__dirname, '../../app')
// `@/lib/x` é atalho do tsconfig; o Node não conhece.
require('node:module').registerHooks({
  resolve(esp, ctx, proximo) {
    if (!esp.startsWith('@/lib/')) return proximo(esp, ctx)
    return { url: require('node:url').pathToFileURL(path.join(APP, 'lib', esp.slice(6) + '.ts')).href, shortCircuit: true }
  },
})
const semComentario = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const ler = (r) => semComentario(fs.readFileSync(path.join(APP, r), 'utf8'))

;(async () => {
  const { cardIdDaUrl, cardIdNaUrl, passoDoLink } = await importarTela('lib/dev-link.ts')
  const { destinoInterno, loginComRetorno } = await importarTela('lib/destino-interno.ts')
  const { filtrosNaUrl, filtrosDaUrl } = await importarTela('lib/dev-filtros.ts')

  // ── endereço ──
  ok('le-o-id', cardIdDaUrl('?q=abc&cardId=%20c1%20') === 'c1', cardIdDaUrl('?q=abc&cardId=%20c1%20'))
  ok('sem-id-vazio', cardIdDaUrl('?q=DEV-00194') === '' && cardIdDaUrl('') === '')
  ok('id-de-100-passa-101-nao', cardIdDaUrl('?cardId=' + 'x'.repeat(100)).length === 100 && cardIdDaUrl('?cardId=' + 'x'.repeat(101)) === '')
  ok('poe-preservando-filtros', cardIdNaUrl('?q=abc&prio=high', 'c 1') === '?q=abc&prio=high&cardId=c+1', cardIdNaUrl('?q=abc&prio=high', 'c 1'))
  ok('troca-sem-duplicar', cardIdNaUrl('?cardId=a&q=x', 'b') === '?q=x&cardId=b', cardIdNaUrl('?cardId=a&q=x', 'b'))
  ok('fechar-tira-so-o-cartao', cardIdNaUrl('?q=x&cardId=a', null) === '?q=x' && cardIdNaUrl('?cardId=a', null) === '')
  {
    const s = filtrosNaUrl('?cardId=a', { ...filtrosDaUrl(''), busca: 'zz' })
    ok('filtro-nao-tira-o-cartao', cardIdDaUrl(s) === 'a' && s.includes('q=zz'), s)
  }

  // ── o que fazer com o pedido ──
  const cards = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]
  const quadro = (m = {}) => ({ cards, comArquivados: false, ocultos: 0, ...m })
  ok('acha-o-cartao-certo', passoDoLink('b', quadro()).card === cards[1])
  ok('sem-pedido-nada', passoDoLink('', quadro({ ocultos: 3 })).tipo === 'nada')
  ok('antes-de-carregar-nada', passoDoLink('a', null).tipo === 'nada')
  ok('busca-arquivados-se-ha-ocultos', passoDoLink('z', quadro({ ocultos: 1 })).tipo === 'buscar_arquivados')
  ok('com-ocultos-abre-direto-o-visivel', passoDoLink('a', quadro({ ocultos: 1 })).tipo === 'abrir')
  ok('nao-achou-sem-ocultos', passoDoLink('z', quadro()).tipo === 'nao_encontrado')
  ok('nao-achou-nem-nos-arquivados', passoDoLink('z', quadro({ comArquivados: true, ocultos: 4 })).tipo === 'nao_encontrado')
  ok('id-parecido-nao-serve', passoDoLink('A', quadro()).tipo === 'nao_encontrado')

  // ── volta depois do login ──
  const P = '/padrao/'
  const casos = {
    '/admin/kanban-dev/?cardId=c1&q=x': '/admin/kanban-dev/?cardId=c1&q=x',
    '/admin/tickets/view?id=t1#fim': '/admin/tickets/view/?id=t1#fim',
    '/admin': '/admin/',
    '/arquivo.pdf': '/arquivo.pdf',
    '/admin/?volta=https://fora.test/': '/admin/?volta=https://fora.test/',
  }
  for (const [de, para] of Object.entries(casos)) ok('destino ' + de, destinoInterno(de, P) === para, destinoInterno(de, P))
  for (const ruim of [null, undefined, '', 'admin', 'https://fora.test/', '//fora.test/', '/\\fora.test/', '/\t/fora.test/', '/x/..//fora.test/', '/.//fora.test', 'javascript:alert(1)', '/auth/login/?next=/admin/', '/auth', '/sso/?c=1']) {
    ok('destino-padrao ' + JSON.stringify(ruim), destinoInterno(ruim, P) === P, destinoInterno(ruim, P))
  }
  ok('rota-parecida-com-auth-passa', destinoInterno('/authors/', P) === '/authors/')
  const login = loginComRetorno({ pathname: '/admin/kanban-dev/', search: '?cardId=c1&q=a b', hash: '#x' })
  ok('login-leva-a-busca-inteira', login.startsWith('/auth/login/?') && new URLSearchParams(login.split('?')[1]).get('next') === '/admin/kanban-dev/?cardId=c1&q=a b#x', login)

  // ── ligação com as telas ──
  const guarda = ler('lib/arara/RequireAuth.tsx')
  ok('guarda-usa-o-retorno', /router\.replace\(loginComRetorno\(window\.location\)\)/.test(guarda) && !guarda.includes('next='))
  const telaLogin = ler('(auth)/auth/login/page.tsx')
  ok('login-usa-a-regra-nas-duas-entradas', telaLogin.split('destinoInterno(').length - 1 === 2 && !telaLogin.includes("startsWith('/')"))
  const sso = ler('(public)/sso/client.tsx')
  ok('sso-usa-a-mesma-regra', sso.includes("destinoInterno(params?.get('destino')") && !sso.includes('function destinoSeguro'))
  const tela = ler('(admin)/admin/kanban-dev/page.tsx')
  ok('quadro-le-o-endereco', tela.includes('cardIdDaUrl(window.location.search)'))
  ok('quadro-escreve-o-endereco', tela.includes('cardIdNaUrl(window.location.search'))
  ok('quadro-sem-atalho-que-pula-o-endereco', !/setDetalhe\b/.test(tela) && !/onAbrir=\{setDetalhe/.test(tela))
  ok('fechar-o-painel-passa-pelo-endereco', /<PainelDetalhe card=\{detalhe\}[^>]*onFechar=\{\(\) => abrirDetalhe\(null\)\}/.test(tela))
  ok('busca-arquivados-liga-o-recorte', /passo\.tipo === 'buscar_arquivados'\) setVerArquivados\(true\)/.test(tela))
  ok('quadro-sabe-com-que-recorte-foi-lido', /setLido\(\{ comArquivados: verArquivados, ocultos: Number\(r\.aplicados_ocultos\)/.test(tela))
  ok('quadro-avisa-quando-nao-acha', tela.includes('Cartão não encontrado ou sem acesso'))

  fim()
})()
