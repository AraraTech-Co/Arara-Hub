// Kanban de Suporte: a coluna Fechado traz os 50 fechados mais recentes e diz
// quantos ficaram de fora em `fechados_ocultos`. `?arquivados=1` devolve todos
// (botão "Arquivados (N)" do quadro).
//
// O QUE SE GARANTE:
//   - handler EXPORTADO de GET /tickets/kanban: 55 fechados → 50 mais recentes e
//     ocultos 5; com `arquivados=1`, os 55 e ocultos 0; outro valor não libera;
//     com 50 fechados nada sai; os abertos nunca saem;
//   - lib/kanban-fechados.ts (o arquivo real): URL, leitura do número e rótulo;
//   - a tela usa a lib, relê ao trocar e mostra o botão.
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

  // ── Lib real ──
  let lib = null
  try { lib = await import(pathToFileURL(LIB).href) } catch (e) { lib = { erro: String(e && e.message) } }
  const r = (fn) => { try { return fn() } catch (e) { return 'ERRO:' + (e && e.message) } }
  caso('lib: URL sem arquivados', r(() => lib.urlDoQuadro(false)) === '/api/tickets/kanban', r(() => lib.urlDoQuadro(false)))
  caso('lib: URL com arquivados', r(() => lib.urlDoQuadro(true)) === '/api/tickets/kanban?arquivados=1', r(() => lib.urlDoQuadro(true)))
  caso('lib: lê fechados_ocultos', r(() => lib.fechadosOcultos({ fechados_ocultos: 319 })) === 319, r(() => lib.fechadosOcultos({ fechados_ocultos: 319 })))
  caso('lib: sem o campo, lixo ou negativo dá 0',
    r(() => [lib.fechadosOcultos({}), lib.fechadosOcultos(null), lib.fechadosOcultos({ fechados_ocultos: 'x' }), lib.fechadosOcultos({ fechados_ocultos: -2 })].join()) === '0,0,0,0',
    r(() => [lib.fechadosOcultos({}), lib.fechadosOcultos(null), lib.fechadosOcultos({ fechados_ocultos: 'x' }), lib.fechadosOcultos({ fechados_ocultos: -2 })].join()))
  caso('lib: botão some sem ocultos', r(() => lib.rotuloDosArquivados(false, 0)) === null, r(() => lib.rotuloDosArquivados(false, 0)))
  caso('lib: botão "Arquivados (N)"', r(() => lib.rotuloDosArquivados(false, 5)) === 'Arquivados (5)', r(() => lib.rotuloDosArquivados(false, 5)))
  caso('lib: aberto mostra "Ocultar arquivados" (o servidor manda ocultos 0)', r(() => lib.rotuloDosArquivados(true, 0)) === 'Ocultar arquivados', r(() => lib.rotuloDosArquivados(true, 0)))

  // ── Tela (texto sem comentários) ──
  const tela = semComentarios(fs.readFileSync(TELA, 'utf8'))
  const um = (t) => tela.split(t).length - 1 === 1
  caso('tela: busca pela URL da lib', um('araraFetch.get<Resposta>(urlDoQuadro(verArquivados))'), 'ausente')
  caso('tela: não busca mais a URL fixa', !tela.includes("araraFetch.get<Resposta>('/api/tickets/kanban')"), 'URL fixa')
  caso('tela: guarda o número do servidor', um('setOcultos(fechadosOcultos(t))'), 'ausente')
  caso('tela: relê ao trocar', um('}, [verArquivados])'), 'dependência')
  caso('tela: botão com o rótulo da lib e alterna', um('rotuloDosArquivados(verArquivados, ocultos)') && um('onClick={() => setVerArquivados((v) => !v)}') && um('{rotuloArquivados && ('), 'botão')

  caso('SENTINELA: total de casos', casos === 25, casos)
  fim()
})().catch((e) => { console.error(e); process.exit(1) })
