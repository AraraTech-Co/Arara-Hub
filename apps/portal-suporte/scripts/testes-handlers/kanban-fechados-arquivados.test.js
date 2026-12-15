// Kanban de Suporte: a coluna Fechado traz os 50 fechados mais recentes e diz
// quantos ficaram de fora em `fechados_ocultos`. `?arquivados=1` devolve todos
// (botão "Arquivados (N)" do quadro).
//
// O QUE SE GARANTE:
//   - handler EXPORTADO de GET /tickets/kanban: 55 fechados → 50 mais recentes e
//     ocultos 5; com `arquivados=1`, os 55 e ocultos 0; outro valor não libera;
//     com 50 fechados nada sai; os abertos nunca saem;
//   - lib/kanban-fechados.ts (o arquivo real): leitura do número e rótulo; o
//     botão do quadro é um link para /admin/tickets/arquivados;
//   - lib/chamados-arquivados.ts (o arquivo real): lê todos os fechados em lotes
//     (passa dos 500), separa o Suporte, ordena, marca os 50 do quadro e busca;
//   - a página usa a lib.
// MUTAÇÕES: aplicadas uma vez cada no handler, reprovadas pela bateria.
//
// Roda com: node kanban-fechados-arquivados.test.js
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { pathToFileURL } = require('url')
const { reply, ok, fim, ARQ } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const LIB = process.env.KANBAN_FECHADOS_LIB || path.join(APP, 'lib/kanban-fechados.ts')
const TELA = process.env.KANBAN_FECHADOS_TELA || path.join(APP, '(admin)/admin/kanban/page.tsx')
const PAG_LIB = process.env.ARQUIVADOS_LIB || path.join(APP, 'lib/chamados-arquivados.ts')
const PAG = process.env.ARQUIVADOS_PAG || path.join(APP, '(admin)/admin/tickets/arquivados/page.tsx')

function codigoDe(marca) {
  const s = fs.readFileSync(ARQ, 'utf8')
  const at = s.indexOf(marca)
  if (at < 0) throw new Error('rota ausente: ' + marca)
  const re = /compileController\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g
  re.lastIndex = at
  return JSON.parse('"' + re.exec(s)[1] + '"')
}
const KANBAN = codigoDe('GET /tickets/kanban (')

const AGORA = Date.UTC(2026, 11, 15, 15, 0, 0)
const MIN = 60 * 1000

function compilar(codigo) {
  const c = {
    console, Date, JSON, String, Number, Object, Array, Math, Promise, parseInt, parseFloat, isNaN, isFinite,
    RegExp, Buffer, Error, TypeError, encodeURIComponent, decodeURIComponent, Intl, URL, URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval, module: { exports: {} },
  }
  c.exports = c.module.exports; c.globalThis = c
  vm.createContext(c); vm.runInContext(codigo, c)
  return c.module.exports.handler
}

// f00 é o mais recente; f54 o mais antigo. Os 5 mais antigos (f50–f54) saem.
function tabela(nFechados) {
  const t = []
  for (let i = 0; i < nFechados; i++) {
    const id = 'f' + String(i).padStart(2, '0')
    t.push({ id, quadro: null, status: 'fechado', updated_at: new Date(AGORA - i * MIN).toISOString(), ticket_number: 'TCK-' + i })
  }
  t.push({ id: 'aberto', quadro: null, status: 'em_atendimento', updated_at: new Date(AGORA - 900 * MIN).toISOString(), ticket_number: 'TCK-A' })
  t.push({ id: 'novo', quadro: null, status: 'novos_chamados', updated_at: new Date(AGORA - 999 * MIN).toISOString(), ticket_number: 'TCK-N' })
  return t
}

function ctxDe(query, nFechados) {
  const tudo = tabela(nFechados)
  const vazio = { findMany: async () => [], findById: async () => null }
  const models = {
    Ticket: {
      findMany: async (arg) => {
        const ks = Object.keys(arg || {}).filter((k) => k !== 'limit' && k !== 'offset')
        const achou = tudo.filter((t) => ks.every((k) => String(t[k] ?? '') === String(arg[k])))
        const off = Number((arg && arg.offset) || 0)
        const lim = Number((arg && arg.limit) || 500)
        return achou.slice(off, off + lim)
      },
      findById: async (id) => tudo.find((t) => t.id === id) || null,
    },
    Sessao: { findById: async () => null },
    Profile: {
      findById: async (id) => ({ id, role: 'admin', full_name: 'Admin' }),
      findMany: async () => [{ id: 'u1', role: 'admin', full_name: 'Admin' }],
    },
    TicketCoAssignee: vazio, TicketMessage: vazio, Unit: vazio, SLATracking: vazio, Company: vazio,
  }
  return { params: {}, query, body: {}, headers: {}, user: { id: 'u1' }, models, reply: reply() }
}

async function rodar(codigo, query, nFechados) {
  const r = await compilar(codigo)(ctxDe(query, nFechados))
  const b = r.body || {}
  const lista = b.tickets || Object.values(b.data || {}).flat()
  const ids = lista.map((t) => t.id)
  return { status: r.status, ids, fechados: ids.filter((i) => i.startsWith('f')).sort(), ocultos: b.fechados_ocultos }
}

const MAIS_RECENTES_50 = Array.from({ length: 50 }, (_, i) => 'f' + String(i).padStart(2, '0'))
const TODOS_55 = Array.from({ length: 55 }, (_, i) => 'f' + String(i).padStart(2, '0'))

async function bateria(codigo) {
  const f = []
  const p = await rodar(codigo, {}, 55)
  if (p.status !== 200) f.push('padrão:status=' + p.status)
  if (p.fechados.join() !== MAIS_RECENTES_50.join()) f.push('padrão:fechados=' + p.fechados.length + ':' + p.fechados.slice(-3).join('|'))
  if (p.ocultos !== 5) f.push('padrão:ocultos=' + p.ocultos)
  if (!p.ids.includes('aberto') || !p.ids.includes('novo')) f.push('padrão:abertos')
  const a = await rodar(codigo, { arquivados: '1' }, 55)
  if (a.fechados.join() !== TODOS_55.join()) f.push('arquivados:fechados=' + a.fechados.length)
  if (a.ocultos !== 0) f.push('arquivados:ocultos=' + a.ocultos)
  if (!a.ids.includes('aberto') || !a.ids.includes('novo')) f.push('arquivados:abertos')
  const x = await rodar(codigo, { arquivados: 'true' }, 55)
  if (x.fechados.length !== 50 || x.ocultos !== 5) f.push('outro-valor:' + x.fechados.length + '/' + x.ocultos)
  const c = await rodar(codigo, {}, 50)
  if (c.fechados.length !== 50 || c.ocultos !== 0) f.push('50-fechados:' + c.fechados.length + '/' + c.ocultos)
  return { f, p, a, x, c }
}

function semComentarios(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
}

;(async () => {
  let casos = 0
  const caso = (...a) => { casos++; ok(...a) }

  // ── Servidor ──
  const { f, p, a, x, c } = await bateria(KANBAN)
  caso('TRAVA: o quadro de Suporte responde 200', p.status === 200, p.status)
  caso('sem parâmetro: os 50 fechados mais recentes', p.fechados.join() === MAIS_RECENTES_50.join(), p.fechados.length)
  caso('sem parâmetro: fechados_ocultos = 5', p.ocultos === 5, p.ocultos)
  caso('?arquivados=1: os 55 fechados e ocultos 0', a.fechados.join() === TODOS_55.join() && a.ocultos === 0, [a.fechados.length, a.ocultos])
  caso('?arquivados=true não libera', x.fechados.length === 50 && x.ocultos === 5, [x.fechados.length, x.ocultos])
  caso('com 50 fechados nada sai', c.fechados.length === 50 && c.ocultos === 0, [c.fechados.length, c.ocultos])
  caso('abertos aparecem nos dois modos', p.ids.includes('aberto') && a.ids.includes('novo'), [p.ids.length, a.ids.length])
  caso('a bateria passa limpa', f.length === 0, f)

  const MUTACOES = [
    ['?arquivados=1 ignorado', 'if (!_todosOsFechados && _fechados.length > 50) {', 'if (_fechados.length > 50) {'],
    ['qualquer valor libera', 'var _todosOsFechados = String((ctx.query && ctx.query.arquivados) || "") === "1";', 'var _todosOsFechados = !!(ctx.query && ctx.query.arquivados);'],
    ['libera sempre', 'var _todosOsFechados = String((ctx.query && ctx.query.arquivados) || "") === "1";', 'var _todosOsFechados = true;'],
    ['teto vira 49', 'for (var _f = 0; _f < 50; _f++)', 'for (var _f = 0; _f < 49; _f++)'],
    ['não conta os ocultos', '_fechadosOcultos = _fechados.length - 50;', '_fechadosOcultos = 0;'],
  ]
  for (const [nome, de, para] of MUTACOES) {
    const n = KANBAN.split(de).length - 1
    if (n !== 1) { caso(`mutação "${nome}" aplica exatamente uma vez`, false, n); continue }
    let fm
    try { fm = (await bateria(KANBAN.replace(de, () => para))).f } catch (e) { fm = ['explodiu: ' + String(e && e.message)] }
    caso(`mutação "${nome}" é pega (${fm.slice(0, 1).join('')})`, fm.length > 0, 'sobreviveu')
  }

  // ── Lib do botão (arquivo real) ──
  let lib = null
  try { lib = await import(pathToFileURL(LIB).href) } catch (e) { lib = { erro: String(e && e.message) } }
  const r = (fn) => { try { return fn() } catch (e) { return 'ERRO:' + (e && e.message) } }
  caso('botão: lê fechados_ocultos', r(() => lib.fechadosOcultos({ fechados_ocultos: 319 })) === 319, r(() => lib.fechadosOcultos({ fechados_ocultos: 319 })))
  caso('botão: sem o campo, lixo ou negativo dá 0',
    r(() => [lib.fechadosOcultos({}), lib.fechadosOcultos(null), lib.fechadosOcultos({ fechados_ocultos: 'x' }), lib.fechadosOcultos({ fechados_ocultos: -2 })].join()) === '0,0,0,0',
    r(() => [lib.fechadosOcultos({}), lib.fechadosOcultos(null), lib.fechadosOcultos({ fechados_ocultos: 'x' }), lib.fechadosOcultos({ fechados_ocultos: -2 })].join()))
  caso('botão: some sem ocultos', r(() => lib.rotuloDosArquivados(0)) === null, r(() => lib.rotuloDosArquivados(0)))
  caso('botão: "Arquivados (N)"', r(() => lib.rotuloDosArquivados(5)) === 'Arquivados (5)', r(() => lib.rotuloDosArquivados(5)))
  caso('botão: leva à página dos arquivados', r(() => lib.PAGINA_DOS_ARQUIVADOS) === '/admin/tickets/arquivados', r(() => lib.PAGINA_DOS_ARQUIVADOS))

  // ── Quadro (texto sem comentários) ──
  const tela = semComentarios(fs.readFileSync(TELA, 'utf8'))
  const um = (t) => tela.split(t).length - 1 === 1
  caso('quadro: busca a URL de sempre', um('araraFetch.get<Resposta>(URL_DO_QUADRO)'), 'ausente')
  caso('quadro: guarda o número do servidor', um('setOcultos(fechadosOcultos(t))'), 'ausente')
  caso('quadro: o botão é um link para a página', um('href={PAGINA_DOS_ARQUIVADOS}') && um('{rotuloArquivados && (') && um('rotuloDosArquivados(ocultos)'), 'link')

  // ── Página "Chamados arquivados" (lib real) ──
  let pg = null
  try { pg = await import(pathToFileURL(PAG_LIB).href) } catch (e) { pg = { erro: String(e && e.message) } }
  // 450 linhas na tabela, mais novas primeiro (como a plataforma devolve):
  // 430 fechados do Suporte, 10 fechados do Dev e 10 abertos. Lotes de 200.
  const BANCO = []
  for (let k = 0; k < 450; k++) {
    const tipo = k % 45 === 7 ? 'dev' : k % 45 === 8 ? 'aberto' : 'sup'
    BANCO.push({
      id: 'c' + k, ticket_number: 'TCK' + String(k).padStart(4, '0'),
      title: k === 3 ? 'Nota fiscal não sai' : 'Chamado ' + k, company_name: k === 3 ? 'Padaria São João' : 'Empresa',
      contact_email: k === 4 ? 'Maria@Exemplo.com' : null,
      status: tipo === 'aberto' ? 'em_atendimento' : 'fechado', quadro: tipo === 'dev' ? 'dev' : null,
      updated_at: new Date(AGORA - ((k * 7919) % 450) * MIN).toISOString(),
    })
  }
  const pedidos = []
  async function getFake(url) {
    pedidos.push(url)
    const q = new URL('http://x' + url).searchParams
    // O servidor filtra só pelo que vem na query (status); quadro=todos não filtra.
    let rows = BANCO.filter((t) => !q.get('status') || t.status === q.get('status'))
    const off = Number(q.get('offset') || 0), lim = Math.min(500, Number(q.get('limit') || 500))
    return { data: rows.slice(off, off + lim) }
  }
  const SUP_FECHADOS = BANCO.filter((t) => t.status === 'fechado' && !t.quadro).length
  let lidos = null
  try { lidos = await pg.lerFechados(getFake) } catch (e) { lidos = 'ERRO:' + (e && e.message) }
  caso('página: lê todos os fechados do Suporte, passando dos lotes', Array.isArray(lidos) && lidos.length === SUP_FECHADOS && SUP_FECHADOS > 400, [Array.isArray(lidos) ? lidos.length : lidos, SUP_FECHADOS])
  caso('página: pede status=fechado e quadro=todos, em lotes de 200 até o lote curto',
    pedidos.join('|') === [0, 200, 400].map((o) => `/api/tickets?status=fechado&quadro=todos&limit=200&offset=${o}`).join('|'), pedidos)
  caso('página: deixa de fora fechados do Dev e abertos', Array.isArray(lidos) && lidos.every((t) => t.status === 'fechado' && !t.quadro), 'misturou')
  let lotesFake = 0
  const r2 = await pg.lerFechados(async () => { lotesFake++; return { data: Array.from({ length: 200 }, (_, n) => ({ id: 'z' + lotesFake + '-' + n, status: 'fechado' })) } }).then(() => 'voltou', (e) => 'lançou')
  caso('página: lote sempre cheio para no limite e avisa', r2 === 'lançou' && lotesFake === 50, [r2, lotesFake])
  const r3 = await pg.lerFechados(async () => ({ erro: 'x' })).then((x) => x.length, (e) => 'lançou')
  caso('página: resposta sem lista dá vazio, sem laço', r3 === 0, r3)
  const ord = Array.isArray(lidos) ? pg.ordenar(lidos) : []
  const datas = ord.map((t) => t.updated_at)
  caso('página: mais recente primeiro', datas.length > 0 && datas.every((d, n) => n === 0 || datas[n - 1] >= d), datas.slice(0, 3))
  const nq = pg.idsNoQuadro(ord)
  caso('página: marca os 50 primeiros como no quadro', nq.size === 50 && ord.slice(0, 50).every((t) => nq.has(t.id)) && !nq.has(ord[50].id), nq.size)
  caso('página: busca sem acento e sem maiúscula no título e na empresa',
    pg.filtrar(ord, 'nota fiscal nao').map((t) => t.id).join() === 'c3' && pg.filtrar(ord, 'SAO JOAO').map((t) => t.id).join() === 'c3', pg.filtrar(ord, 'nota fiscal nao').length)
  caso('página: busca por número e e-mail', pg.filtrar(ord, 'tck0004').map((t) => t.id).join() === 'c4' && pg.filtrar(ord, 'maria@exemplo').map((t) => t.id).join() === 'c4', 'número/e-mail')
  caso('página: busca vazia devolve tudo', pg.filtrar(ord, '  ').length === ord.length, 'vazio')
  caso('página: link da ficha do chamado', pg.linkDoChamado('a b') === '/admin/tickets/view/?id=a%20b', pg.linkDoChamado('a b'))

  const pag = semComentarios(fs.readFileSync(PAG, 'utf8'))
  const umP = (t) => pag.split(t).length - 1 === 1
  caso('página: usa a lib para ler, ordenar e marcar', umP('lerFechados((url) => araraFetch.get<{ data?: unknown }>(url))') && umP('setLista(ordenar(r))') && umP('idsNoQuadro(lista || [])'), 'lib')
  caso('página: a busca filtra a tabela e cada linha abre a ficha', umP('filtrar(lista || [], termo)') && pag.split('href={linkDoChamado(String(t.id))}').length - 1 === 2, 'busca/link')

  caso('SENTINELA: total de casos', casos === 34, casos)
  fim()
})().catch((e) => { console.error(e); process.exit(1) })
