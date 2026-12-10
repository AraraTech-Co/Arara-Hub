const fs = require('node:fs')
const path = require('node:path')
const { ok, fim } = require('./_carregar.js')
const { registrarTS, importarTela, semComentarios, APP } = require('./_tela.js')

registrarTS([])

const CAMINHO = path.join(APP, 'lib/auth/feature-grants.ts')
const REL = 'lib/auth/feature-grants.ts'

const QUEM = {
  'master':             { role: 'master',    featureGrants: [] },
  'admin':              { role: 'admin',     featureGrants: [] },
  'developer':          { role: 'developer', featureGrants: [] },
  'developer+projetos': { role: 'developer', featureGrants: ['projetos'] },
  'support+qa':         { role: 'support',   featureGrants: ['qa'] },
  'support+planejamento': { role: 'support', featureGrants: ['planejamento'] },
  'support':            { role: 'support',   featureGrants: [] },
  'user+projetos':      { role: 'user',      featureGrants: ['projetos'] },
  'support+projetos':   { role: 'support',   featureGrants: ['projetos'] },
  'user+planejamento':  { role: 'user',      featureGrants: ['planejamento'] },
  'user':               { role: 'user',      featureGrants: [] },
  'sem-grants':         { role: 'user' },
}

;(async () => {
const G = await importarTela(REL)

// ── 1. O campo existe e é concedível (compatibilidade) ──────────────────────
{
  const chaves = G.FEATURE_GRANTS.map((g) => g.key)
  ok('catalogo-tem-o-campo-projetos', chaves.includes('projetos'), chaves)
  const entrada = G.FEATURE_GRANTS.find((g) => g.key === 'projetos')
  ok('campo-tem-rotulo-e-explicacao',
    !!entrada && entrada.label === 'Projetos' && (entrada.description || '').length > 40, entrada)
  ok('gravacao-aceita-o-campo', G.sanitizeGrants(['projetos']).includes('projetos'),
    G.sanitizeGrants(['projetos']))
  ok('gravacao-continua-descartando-chave-desconhecida',
    G.sanitizeGrants(['projetos', 'inventado']).join(',') === 'projetos',
    G.sanitizeGrants(['projetos', 'inventado']))
  ok('planejamento-continua-sendo-outro-campo', chaves.includes('planejamento'), chaves)
  ok('planejamento-e-projetos-sao-chaves-distintas',
    chaves.filter((k) => k === 'projetos' || k === 'planejamento').length === 2, chaves)
}

// ── 2. A régua da tela: equipe inteira vê ───────────────────────────────────
//
// Toda a equipe (support+) vê o módulo. Cliente fica de fora, mesmo com caixa.
// A caixa "Projetos" não é mais a porta.
{
  const fonte = fs.readFileSync(CAMINHO, 'utf8')
  ok('a-constante-da-transicao-nao-existe-mais',
    !fonte.includes('PORTA_ANTIGA_DE_PROJETOS'), null)

  const esperado = {
    'master': true, 'admin': true,
    'user+projetos': false, 'support+projetos': true, 'developer+projetos': true,
    'developer': true, 'support+qa': true,
    'support+planejamento': true,
    'support': true, 'user': false, 'sem-grants': false,
  }
  const vistos = {}
  for (const quem of Object.keys(esperado)) vistos[quem] = G.canVerProjetos(QUEM[quem])
  for (const quem of Object.keys(esperado)) {
    ok(`tela:${quem}=${esperado[quem]}`, vistos[quem] === esperado[quem], vistos)
  }
  // O nível é a causa: mesma ausência de grant, só o cargo muda.
  ok('o-nivel-e-a-causa-da-diferenca-na-tela',
    G.canVerProjetos(QUEM['user']) === false
    && G.canVerProjetos(QUEM['support']) === true, null)
  // A caixa sozinha não abre o módulo para cliente.
  ok('caixa-nao-abre-para-cliente',
    G.canVerProjetos(QUEM['user+projetos']) === false, null)
}

// ── 3. Ver não é planejar ───────────────────────────────────────────────────
{
  ok('campo-projetos-nao-libera-planejar',
    G.canVerProjetos(QUEM['support+projetos']) === true
    && G.canPlanejar(QUEM['support+projetos']) === false, {
      ve: G.canVerProjetos(QUEM['support+projetos']),
      planeja: G.canPlanejar(QUEM['support+projetos']),
    })
  const planeja = {
    'master': true, 'admin': true, 'support+planejamento': true,
    'user+planejamento': false,
    'support+projetos': false, 'developer': false, 'user': false,
  }
  for (const quem of Object.keys(planeja)) {
    ok(`planeja:${quem}=${planeja[quem]}`,
      G.canPlanejar(QUEM[quem]) === planeja[quem], G.canPlanejar(QUEM[quem]))
  }
  ok('o-nivel-e-a-causa-da-diferenca-ao-planejar',
    G.canPlanejar(QUEM['user+planejamento']) === false
    && G.canPlanejar(QUEM['support+planejamento']) === true, null)

  const soPlanejamento = { role: 'support', featureGrants: ['planejamento'] }
  ok('quem-planeja-tambem-ve',
    G.canPlanejar(soPlanejamento) === true && G.canVerProjetos(soPlanejamento) === true, {
      planeja: G.canPlanejar(soPlanejamento),
      ve: G.canVerProjetos(soPlanejamento),
    })
  // Support sem grant vê, mas não planeja.
  ok('equipe-ve-sem-planejar',
    G.canVerProjetos(QUEM['support']) === true
    && G.canPlanejar(QUEM['support']) === false, null)
}

// ── 4. Tela e servidor dizem a mesma coisa ──────────────────────────────────
{
  const servidor = {
    'master': true, 'admin': true, 'user+projetos': false, 'developer+projetos': true,
    'developer': true, 'support+qa': true, 'support': true, 'user': false,
    'support+planejamento': true,
  }
  const divergem = Object.keys(servidor)
    .filter((quem) => G.canVerProjetos(QUEM[quem]) !== servidor[quem])
  ok('tela-e-servidor-nao-divergem', divergem.length === 0, divergem)
}

// ── 4b. O espelho do catálogo nos handlers de arquivos ──────────────────────
{
  const gerado = fs.readFileSync(
    path.resolve(__dirname, '../../../../packages/api/src/apps/portal-suporte/routes.generated.ts'),
    'utf8')
  const achados = [...gerado.matchAll(/var GRANTS_VALIDOS = \[([^\]]*)\]/g)]
    .map((m) => m[1].split(',').map((s) => s.trim().replace(/\\?"/g, '')))
  ok('achou-os-espelhos-nos-handlers-de-arquivos', achados.length === 4, achados.length)
  const doCatalogo = G.FEATURE_GRANTS.map((g) => g.key).sort().join(',')
  const divergentes = achados
    .map((lista, i) => [i, lista.slice().sort().join(',')])
    .filter(([, lista]) => lista !== doCatalogo)
  ok('o-espelho-do-servidor-tem-as-mesmas-chaves-do-catalogo',
    divergentes.length === 0, { doCatalogo, divergentes })
}

// ── 5. O menu usa a régua, e não uma cópia dela ─────────────────────────────
{
  const semComentario = semComentarios('_components/admin/admin-sidebar.tsx')

  const linha = semComentario.split('\n').find((l) => l.includes("href: '/admin/projetos'"))
  ok('o-item-de-projetos-existe-no-menu', !!linha, linha)
  ok('o-item-usa-canVerProjetos', !!linha && linha.includes('pode: canVerProjetos'), linha)
  ok('o-item-nao-tem-mais-porta-propria',
    !!linha && !linha.includes('minLevel') && !linha.includes('grant:'), linha)
  ok('o-filtro-honra-a-regra-propria',
    semComentarios('_components/admin/menu-visivel.ts').includes('if (item.pode) return item.pode(')
    && semComentario.includes('itemVisivel(item, role, grants)'), null)
  ok('o-menu-importa-a-regra-do-catalogo',
    semComentario.includes("canVerProjetos") && semComentario.includes("auth/feature-grants"), null)

  const hook = semComentarios('_hooks/use-meu-acesso.ts')
  ok('o-hook-expoe-podeVerProjetos', /podeVerProjetos:\s*canVerProjetos\(/.test(hook), null)
  ok('o-hook-nao-reimplementa-a-regra',
    !hook.includes("includes('projetos')") && !hook.includes('_PORTA_ANTIGA'), null)
}

fim()
})()
