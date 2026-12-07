// O nível que a tela usa vem do Profile do portal; os papéis da sessão são só
// a reserva enquanto ele não chega.
//
// Matriz Profile × papel da sessão, pelo hook de verdade (useNivelDoPortal) e
// pelo useMeuAcesso, com o menu calculado pela regra que a tela usa
// (menu-visivel.ts) sobre o NAV_GROUPS do próprio admin-sidebar.tsx.
//
// COMO O HOOK RODA SEM REACT: `registerHooks` troca o import de `react` por um
// mínimo com `useState` e `useEffect` seguindo a regra do array de
// dependências (mesma técnica de trocar-conversa-sem-espera.test.js). `useAuth`
// e `api` também são trocados, para a sessão e a leitura do Profile serem a
// massa do caso. Prova o comportamento do hook sob essa regra; não prova o
// React de verdade, que o portal não tem como rodar aqui.
//
// `user.roles` na tela é o `userComNivel` do AuthProvider: o papel do portal
// (quando já conhecido) na frente, depois os papéis da plataforma.
//
// Roda com: node nivel-do-portal-tela.test.js
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')

const APP = path.resolve(__dirname, '../../app')
let passou = 0
let falhas = 0
function ok(nome, condicao, detalhe) {
  if (condicao) passou++
  else falhas++
  console.log((condicao ? 'ok   ' : 'FALHA') + ' ' + nome + (condicao ? '' : '  -> ' + JSON.stringify(detalhe)))
}

// ── React mínimo, com a regra do array de dependências ─────────────────────
const reagir = { efeitos: [], estados: [], i: 0 }
globalThis.__reagir = reagir
globalThis.__sessao = { user: null }
globalThis.__api = { get: async () => [] }

const STUBS = {
  react: `
    const r = globalThis.__reagir;
    export function useState(inicial) {
      const i = r.i++;
      if (!(i in r.estados)) r.estados[i] = typeof inicial === 'function' ? inicial() : inicial;
      return [r.estados[i], (v) => { r.estados[i] = typeof v === 'function' ? v(r.estados[i]) : v; }];
    }
    export function useEffect(fn, deps) {
      const i = r.i++;
      const ant = r.efeitos[i];
      const mudou = !ant || !deps || deps.length !== ant.deps.length || deps.some((d, k) => !Object.is(d, ant.deps[k]));
      if (!mudou) return;
      if (ant && typeof ant.limpar === 'function') ant.limpar();
      r.efeitos[i] = { deps, limpar: undefined, fn };
      r.pendentes.push(i);
    }
  `,
  '@/lib/arara/AuthProvider': 'export function useAuth() { return globalThis.__sessao }',
  '@/lib/api/client': 'export const api = { get: (...a) => globalThis.__api.get(...a) }',
}

const ALIAS = [
  ['@/hooks/', path.join(APP, '_hooks') + '/'],
  ['@/components/', path.join(APP, '_components') + '/'],
  ['@/', APP + '/'],
]

function arquivoTs(base) {
  for (const c of [base, base + '.ts', path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

registerHooks({
  resolve(esp, ctx, proximo) {
    if (STUBS[esp] !== undefined) return { url: 'stub:' + esp, shortCircuit: true }
    for (const [de, para] of ALIAS) {
      if (esp.startsWith(de)) {
        const alvo = arquivoTs(para + esp.slice(de.length))
        if (alvo) return { url: pathToFileURL(alvo).href, shortCircuit: true }
      }
    }
    if (/^\.{1,2}\//.test(esp) && ctx.parentURL && ctx.parentURL.startsWith('file:')) {
      const base = path.resolve(path.dirname(decodeURIComponent(new URL(ctx.parentURL).pathname)), esp)
      const alvo = esp.endsWith('.json') ? base : arquivoTs(base)
      if (alvo && fs.existsSync(alvo)) return { url: pathToFileURL(alvo).href, shortCircuit: true }
    }
    return proximo(esp, ctx)
  },
  load(url, ctx, proximo) {
    if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true }
    if (url.endsWith('.json')) {
      const texto = fs.readFileSync(decodeURIComponent(new URL(url).pathname), 'utf8')
      return { format: 'module', source: 'export default ' + texto, shortCircuit: true }
    }
    return proximo(url, ctx)
  },
})

const importar = (rel) => import(pathToFileURL(path.join(APP, rel)).href)
const esperar = () => new Promise((r) => setImmediate(r))

// Renderiza o hook como o React faria: render, efeitos pendentes, e de novo.
async function rodar(hook, { roles, profiles, falha, semId }) {
  reagir.efeitos = []; reagir.estados = []; reagir.pendentes = []
  const chamadas = []
  globalThis.__sessao = { user: semId ? { roles } : { id: 'u1', email: 'p@x.test', roles } }
  globalThis.__api = {
    get: (rota) => { chamadas.push(rota); return falha ? Promise.reject(new Error('rede')) : Promise.resolve({ data: profiles }) },
  }
  const render = () => {
    reagir.i = 0
    const v = hook()
    const pend = reagir.pendentes.splice(0)
    for (const i of pend) { const e = reagir.efeitos[i]; e.limpar = e.fn() }
    return v
  }
  render()
  const reserva = render()
  await esperar(); await esperar()
  const final = render()
  return { reserva, final, chamadas }
}

// ── O menu: NAV_GROUPS do próprio admin-sidebar.tsx, pela regra da tela ─────
function navGroups(canVerProjetos) {
  const fonte = fs.readFileSync(path.join(APP, '_components/admin/admin-sidebar.tsx'), 'utf8')
  const ini = fonte.indexOf('const NAV_GROUPS: NavGroup[] = ')
  const fimLit = fonte.indexOf('\n]\n', ini)
  if (ini < 0 || fimLit < 0) throw new Error('NAV_GROUPS não encontrado')
  const literal = fonte.slice(ini + 'const NAV_GROUPS: NavGroup[] = '.length, fimLit + 2)
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
    .replace(/icon:\s*[A-Za-z0-9_]+\s*,?/g, '')
  return new Function('canVerProjetos', 'return ' + literal)(canVerProjetos)
}

;(async () => {
  const { useNivelDoPortal } = await importar('_hooks/use-nivel-do-portal.ts')
  const { useMeuAcesso } = await importar('_hooks/use-meu-acesso.ts')
  const { itemVisivel, grupoVisivel } = await importar('_components/admin/menu-visivel.ts')
  const { canVerProjetos } = await importar('lib/auth/feature-grants.ts')
  const GRUPOS = navGroups(canVerProjetos)
  ok('NAV_GROUPS lido: 6 grupos, com Kanban Dev e Doc de Apoio', GRUPOS.length === 6
    && GRUPOS.flatMap((g) => g.items).some((i) => i.href === '/admin/kanban-dev')
    && GRUPOS.flatMap((g) => g.items).some((i) => i.href === '/admin/doc-de-apoio'), GRUPOS.length)

  const menu = (nivel, grants) => GRUPOS.filter((g) => grupoVisivel(g, nivel))
    .flatMap((g) => g.items.filter((i) => itemVisivel(i, nivel, grants)).map((i) => i.href))
  const perfil = (role, extra = {}) => [{ id: 'outra', role: 'admin' }, { id: 'u1', role, ...extra }]
  const sessao = (profile, global) => (profile && profile !== global ? [profile, global] : [global])

  // ── Matriz Profile × papel global ──────────────────────────────────────────
  const CASOS = [
    // [nome, profile, global, nível final esperado]
    ['support × user', 'support', 'user', 'developer'],
    ['support × developer (hoje)', 'support', 'developer', 'developer'],
    ['developer × user', 'developer', 'user', 'developer'],
    ['admin × user', 'admin', 'user', 'admin'],
    ['master × user', 'master', 'user', 'master'],
    ['user × developer (cliente antigo)', 'user', 'developer', 'user'],
    ['user × user', 'user', 'user', 'user'],
  ]
  const finais = {}
  for (const [nome, profile, global, esperado] of CASOS) {
    const r = await rodar(useNivelDoPortal, { roles: sessao(profile, global), profiles: perfil(profile) })
    finais[nome] = r.final
    ok(`hook ${nome}: nível ${esperado}`, r.final.nivel === esperado, r.final)
    ok(`hook ${nome}: leu /api/profiles e terminou de carregar`, r.chamadas.length === 1 && r.final.carregando === false, r)
    const m = await rodar(useMeuAcesso, { roles: sessao(profile, global), profiles: perfil(profile) })
    ok(`useMeuAcesso ${nome}: nível ${esperado}`, m.final.nivel === esperado, m.final.nivel)
    ok(`useMeuAcesso ${nome}: temNivel('developer') = ${esperado !== 'user'}`,
      m.final.temNivel('developer') === (esperado !== 'user'), m.final.nivel)
  }

  // ── O menu de hoje ─────────────────────────────────────────────────────────
  const mSupUser = menu(finais['support × user'].nivel, [])
  const mSupDev = menu(finais['support × developer (hoje)'].nivel, [])
  const mDevUser = menu(finais['developer × user'].nivel, [])
  ok('menu support × user = menu support × developer (hoje)', JSON.stringify(mSupUser) === JSON.stringify(mSupDev), { mSupUser, mSupDev })
  ok('menu support × user = menu developer × user', JSON.stringify(mSupUser) === JSON.stringify(mDevUser), { mSupUser, mDevUser })
  ok('menu support × user tem Kanban Dev e Doc de Apoio',
    mSupUser.includes('/admin/kanban-dev') && mSupUser.includes('/admin/doc-de-apoio'), mSupUser)
  const mCliente = menu(finais['user × developer (cliente antigo)'].nivel, [])
  ok('menu user × developer não tem Kanban Dev nem Doc de Apoio',
    !mCliente.includes('/admin/kanban-dev') && !mCliente.includes('/admin/doc-de-apoio'), mCliente)
  ok('menu user × developer = menu user × user', JSON.stringify(mCliente) === JSON.stringify(menu(finais['user × user'].nivel, [])), mCliente)
  ok('menu admin × user tem Membros; menu developer × user não',
    menu(finais['admin × user'].nivel, []).includes('/admin/team-members') && !mDevUser.includes('/admin/team-members'))
  // `master` é apelido de `admin` na régua da tela (access-control.json): mesmo menu.
  ok('menu master × user = menu admin × user, com Configurações; developer × user sem ela',
    JSON.stringify(menu(finais['master × user'].nivel, [])) === JSON.stringify(menu(finais['admin × user'].nivel, []))
    && menu(finais['master × user'].nivel, []).includes('/admin/settings') && !mDevUser.includes('/admin/settings'))

  // Grant continua liberando item por fora do nível.
  const comQa = await rodar(useNivelDoPortal, { roles: ['user'], profiles: perfil('user', { feature_grants: ['qa'] }) })
  ok('grant qa carregado do Profile', JSON.stringify(comQa.final.grants) === '["qa"]', comQa.final)
  ok('user com grant qa vê Kanban Dev; sem o grant, não',
    menu(comQa.final.nivel, comQa.final.grants).includes('/admin/kanban-dev') && !menu('user', []).includes('/admin/kanban-dev'))

  // ── Item escondido, grupo com nível, regra própria do item ─────────────────
  const ESCONDIDOS = ['/admin/import', '/admin/webhooks', '/admin/api-docs', '/admin/ia']
  for (const nivel of ['admin', 'master']) {
    const m = menu(nivel, [])
    ok(`menu ${nivel} não tem os itens hidden`, ESCONDIDOS.every((h) => !m.includes(h)), m)
  }
  const grupoAdmin = { minLevel: 'admin' }
  ok('grupoVisivel: developer não vê grupo minLevel admin', grupoVisivel(grupoAdmin, 'developer') === false)
  ok('grupoVisivel: admin vê grupo minLevel admin', grupoVisivel(grupoAdmin, 'admin') === true)
  ok('grupoVisivel: sem nível não vê grupo com minLevel', grupoVisivel(grupoAdmin, null) === false)
  ok('grupoVisivel: grupo sem minLevel aparece para todos', grupoVisivel({}, null) === true && grupoVisivel({}, 'user') === true)
  // Projetos decide pelo canVerProjetos: admin+, ou da equipe com o grant `projetos`.
  ok('Projetos: developer com o grant projetos vê; sem o grant, não',
    menu('developer', ['projetos']).includes('/admin/projetos') && !menu('developer', []).includes('/admin/projetos'))
  ok('Projetos: user com o grant projetos não vê (não é da equipe)', !menu('user', ['projetos']).includes('/admin/projetos'))
  ok('Projetos: admin vê sem grant', menu('admin', []).includes('/admin/projetos'))

  // ── Profile achado pelo e-mail quando o id não bate ───────────────────────
  const peloEmail = await rodar(useNivelDoPortal, { roles: ['user'], profiles: [{ id: 'outra-chave', email: 'P@X.test', role: 'support' }] })
  ok('Profile com outro id e o mesmo e-mail (outra caixa) vale: developer', peloEmail.final.nivel === 'developer', peloEmail.final)
  const outroEmail = await rodar(useNivelDoPortal, { roles: ['user'], profiles: [{ id: 'outra-chave', email: 'q@x.test', role: 'support' }] })
  ok('contraste: outro id e outro e-mail cai na reserva user', outroEmail.final.nivel === 'user', outroEmail.final)

  // ── Reserva: Profile ausente, leitura que falha, papel desconhecido ────────
  for (const [nome, global] of [['developer', 'developer'], ['user', 'user']]) {
    const aus = await rodar(useNivelDoPortal, { roles: [global], profiles: [{ id: 'outra', role: 'admin' }] })
    ok(`Profile ausente × ${nome}: reserva ${global}`, aus.final.nivel === global, aus.final)
    const fal = await rodar(useNivelDoPortal, { roles: [global], falha: true })
    ok(`leitura que falha × ${nome}: reserva ${global}`, fal.final.nivel === global && fal.final.carregando === false, fal.final)
  }
  const desc = await rodar(useNivelDoPortal, { roles: ['xyz', 'developer'], profiles: perfil('xyz') })
  ok('Profile com papel desconhecido × developer: reserva developer', desc.final.nivel === 'developer', desc.final)
  const reservaCliente = await rodar(useNivelDoPortal, { roles: ['user', 'developer'], profiles: perfil('user') })
  ok('user × developer: reserva developer antes do Profile, user depois',
    reservaCliente.reserva.nivel === 'developer' && reservaCliente.final.nivel === 'user', reservaCliente)
  const semId = await rodar(useNivelDoPortal, { roles: ['developer'], semId: true })
  ok('sem id nem e-mail: não lê o Profile, fica na reserva', semId.chamadas.length === 0 && semId.final.nivel === 'developer' && semId.final.carregando === false, semId)

  // ── isStaff: o papel do portal decide (operador novo cai em /admin) ─────────
  const mem = new Map()
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
  globalThis.window = globalThis
  const st = await importar('lib/arara/auth-storage.ts')
  mem.set('arara_app_role', 'support')
  ok('isStaff: Profile support × global user = staff', st.isStaff({ id: 'u1', roles: ['user'] }) === true)
  mem.set('arara_app_role', 'user')
  ok('isStaff: Profile user × global developer = não staff', st.isStaff({ id: 'u1', roles: ['developer'] }) === false)

  // ── O menu lateral usa este hook (leitura do texto, sem comentários) ────────
  const sb = fs.readFileSync(path.join(APP, '_components/admin/admin-sidebar.tsx'), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n')
  ok('admin-sidebar: o role vem de useNivelDoPortal, uma vez, sem cópia própria da reserva',
    sb.split('useNivelDoPortal()').length === 2 && !sb.includes('fromPlatformRoles') && !sb.includes("roles.includes('developer')"))

  ok('sentinela: o arquivo rodou até o fim', true)
  console.log(`\ntotal ${passou + falhas} · ok ${passou} · falhas ${falhas}`)
  process.exit(falhas ? 1 : 0)
})().catch((e) => { console.log('FALHA erro de carga: ' + (e && e.stack || e)); process.exit(1) })
