/**
 * Diagnóstico da integração com a Avisa e instrumentos de conserto.
 *
 * Tradução de 443, 444, 445, 446, 447, 448, 449, 476, 477, 478, 479, 480 e
 * 481. Sete delas são stubs desativados (410) e continuam respondendo igual
 * (mudança 4). As que falam com a Avisa usam SEMPRE o `whatsapp_token` da
 * conta default, como hoje (enviam fora do contexto de uma conversa).
 */
import { T } from '../db/esquema.js'
import { falha, ok, resposta, type Contexto, type Resposta } from '../nucleo/contexto.js'
import { RANK, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { numeroCanonico } from '../conversas/telefone.js'
import { DIAGNOSTICO, PADRAO, SO_SESSAO } from './_comum.js'

type Obj = Record<string, any>

const AVISA = 'https://www.avisaapi.com.br/api'

/** `u.id || u.userId || _sessaoDoPortal(ctx)`, a identidade que estas rotas conferem por dentro. */
async function quem(ctx: Contexto): Promise<string | null> {
  const u = (ctx.user || {}) as Obj
  return u.id || u.userId || (await sessaoDoPortal(ctx))
}

/**
 * O `canonico` de 476 e 481: a tabela de apelidos SEM `vendedor` (que lá cai
 * em "" e fica abaixo de admin do mesmo jeito). Leitura do perfil que falha
 * LANÇA (lá não havia try).
 */
async function soAdmin(ctx: Contexto, q: string): Promise<Resposta | null> {
  const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(q)) as Obj | null) : null
  const v = String((perfil ? perfil.role : '') || '').trim().toLowerCase()
  const APELIDOS: Record<string, string> = { master: 'admin', gerente: 'admin', member: 'support', agent: 'support' }
  const c = RANK[v] !== undefined ? v : APELIDOS[v] || ''
  if ((RANK[c] || 0) < RANK.admin) return falha(403, 'Sem permissão')
  return null
}

/** O corpo da Avisa: texto vira JSON quando dá; senão fica o texto. */
function corpoDe(r: { body?: unknown } | null | undefined): unknown {
  let corpo: unknown = r && r.body
  if (typeof corpo === 'string') {
    try { corpo = JSON.parse(corpo) } catch { /* fica o texto */ }
  }
  return corpo
}

// ── O que o diagnóstico mostra do endereço do webhook (449, 481) ──────────
// A resposta do provedor NÃO é repassada: dela sai só a lista de endereços, e
// de cada endereço só a origem e o caminho (consulta, fragmento e
// usuário:senha cortados; segmento que parece segredo vira "…").
export function semSegredo(u: string): string {
  const m = String(u).match(/^(https?):\/\/([^/?#]*)([^?#]*)/i)
  if (!m) return '(endereço ilegível)'
  const host = m[2].replace(/^[^@]*@/, '')
  const caminho = m[3].split('/').map((seg) => (/^[A-Za-z0-9_-]{24,}$/.test(seg) ? '…' : seg)).join('/')
  return m[1].toLowerCase() + '://' + host + caminho
}
export function textoSemSegredo(texto: unknown): string {
  return String(texto == null ? '' : texto).replace(/https?:\/\/[^\s"'\\<>]+/gi, (u) => semSegredo(u))
}
export function enderecosDe(corpo: unknown): string[] {
  let texto = ''
  try { texto = typeof corpo === 'string' ? corpo : (JSON.stringify(corpo === undefined ? null : corpo) as string) } catch { texto = '' }
  const achados = String(texto || '').match(/https?:\/\/[^\s"'\\<>]+/gi) || []
  const vistos: Record<string, 1> = {}
  const saida: string[] = []
  for (const a of achados) {
    const e = semSegredo(a)
    if (!vistos[e]) { vistos[e] = 1; saida.push(e) }
  }
  return saida
}

/** Os stubs: respondem o mesmo 410 de hoje, atrás da mesma guarda. */
function desativada(metodo: 'GET' | 'POST', caminho: string, marca: string, erro: string): Rota {
  return { metodo, caminho, marca, guardas: SO_SESSAO, async executar() { return falha(410, erro) } }
}

export const rotasDeDiagnostico: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/diagnostico', marca: '443 whatsapp GET /whatsapp/diagnostico (',
    guardas: DIAGNOSTICO,
    async executar(ctx) {
      if (!(await quem(ctx))) return falha(403, 'Requer sessão de usuário')
      const r: Obj = { cofre: null, rede: null, sessao: null }
      let token: string | null = null
      try {
        token = await ctx.plat.secrets.get('whatsapp_token')
        r.cofre = token ? { ok: true, digital: '••••' + String(token).slice(-4) } : { ok: false, erro: 'whatsapp_token não encontrado' }
      } catch (e) {
        r.cofre = { ok: false, erro: String((e && (e as Error).message) || e).slice(0, 160) }
      }
      // O `ctx.fetch` ausente ("ctx.fetch indisponível") não existe aqui: a rede está sempre montada.
      if (!token) {
        r.rede = { ok: false, erro: 'sem token para autenticar na Avisa' }
      } else {
        try {
          const resp = await ctx.rede.fetch(AVISA + '/instance/status', { method: 'GET', headers: { Authorization: 'Bearer ' + token } })
          r.rede = { ok: true, status: resp && resp.status }
          r.sessao = corpoDe(resp) || null
        } catch (e) {
          r.rede = { ok: false, erro: String((e && (e as Error).message) || e).slice(0, 160) }
        }
      }
      return ok(r)
    },
  },
  desativada('GET', '/whatsapp/diagnostico/acervo', '444 whatsapp GET /whatsapp/diagnostico/acervo (', 'Rota desativada'),
  desativada('GET', '/whatsapp/diagnostico/apagar-conversa', '445 whatsapp GET /whatsapp/diagnostico/apagar-conversa (', 'Rota desativada'),
  {
    metodo: 'GET', caminho: '/whatsapp/diagnostico/chegadas', marca: '446 whatsapp GET /whatsapp/diagnostico/chegadas (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      // Hoje: `findMany({})` (a janela de 500) e o filtro `diag_` em memória.
      // Sem teto (mudança 3) a leitura é completa; o filtro vai para o SQL.
      const meus = await eventosDiag(ctx)
      meus.sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))
      const porTipo: Record<string, number> = {}
      for (const m of meus) {
        const k = String(m.kind || '?')
        porTipo[k] = (porTipo[k] || 0) + 1
      }
      const q = (ctx.query || {}) as Obj
      const tipo = String(q.kind || q.tipo || '').trim()
      const escolhidos = tipo ? meus.filter((x) => String(x.kind || '') === tipo) : meus
      if (q.purgar) {
        let n = 0
        for (const e of escolhidos) {
          try { if (await T.eventos.apagar(ctx.db, String(e.id))) n++ } catch { /* segue */ }
        }
        return ok({ apagados: n, tipo: tipo || 'todos' })
      }
      let limite = parseInt(String(q.limite || q.limit || '15'), 10)
      if (!isFinite(limite) || limite < 1) limite = 15
      if (limite > 200) limite = 200
      return ok({ total: meus.length, por_tipo: porTipo, filtro: tipo || null, mostrando: Math.min(limite, escolhidos.length), ultimas: escolhidos.slice(0, limite) })
    },
  },
  desativada('GET', '/whatsapp/diagnostico/interno', '447 whatsapp GET /whatsapp/diagnostico/interno (', 'Rota de diagnóstico desativada'),
  {
    metodo: 'GET', caminho: '/whatsapp/diagnostico/midia', marca: '448 whatsapp GET /whatsapp/diagnostico/midia (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const avp: Obj = { total: 0, enviado: 0, nao_enviado: 0, http: {}, por_dia: {}, primeiro: null, ultimo: null, max_conversas: 0, truncado: false, leitura: 'ok' }
      try {
        const av = (await T.eventos.buscar(ctx.db, { kind: 'aviso_plantao' })).filter((x) => x.kind === 'aviso_plantao')
        // `truncado` era "a leitura bateu nos 500". Sem teto (mudança 3) a
        // leitura é completa; o campo segue a mesma conta, para a tela não mudar.
        avp.truncado = av.length >= 500
        for (const e of av) {
          let p: Obj = {}
          try { p = JSON.parse(String(e.payload || '{}')) || {} } catch { p = {} }
          avp.total++
          if (p.enviado) avp.enviado++
          else avp.nao_enviado++
          const h = String(p.http == null ? 'sem' : p.http)
          avp.http[h] = (avp.http[h] || 0) + 1
          const d = String(e.created_at || '').slice(0, 10)
          if (d) avp.por_dia[d] = (avp.por_dia[d] || 0) + 1
          const c = String(e.created_at || '')
          if (c && (!avp.primeiro || c < avp.primeiro)) avp.primeiro = c
          if (c && (!avp.ultimo || c > avp.ultimo)) avp.ultimo = c
          if (Number(p.conversas) > avp.max_conversas) avp.max_conversas = Number(p.conversas)
        }
      } catch {
        avp.leitura = 'falhou'
      }
      return ok({ avisos_plantao: avp })
    },
  },
  {
    metodo: 'GET', caminho: '/whatsapp/diagnostico/webhook', marca: '449 whatsapp GET /whatsapp/diagnostico/webhook (',
    guardas: DIAGNOSTICO,
    async executar(ctx) {
      if (!(await quem(ctx))) return falha(403, 'Requer sessão')
      const token = await ctx.plat.secrets.get('whatsapp_token')
      if (!token) return falha(503, 'Sem token')
      const r = await ctx.rede.fetch(AVISA + '/webhook', { method: 'GET', headers: { Authorization: 'Bearer ' + token } })
      return ok({ http: r && r.status, webhook: { enderecos: enderecosDe(corpoDe(r)) } })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/diagnostico/webhook', marca: '481 whatsapp POST /whatsapp/diagnostico/webhook (',
    guardas: PADRAO,
    async executar(ctx) {
      const q = await quem(ctx)
      if (!q) return falha(403, 'Requer sessão')
      const barrado = await soAdmin(ctx, q)
      if (barrado) return barrado
      const url = String(((ctx.body || {}) as Obj).webhook || '')
      const token = await ctx.plat.secrets.get('whatsapp_token')
      if (!token) return falha(503, 'Sem token')
      const r = await ctx.rede.fetch(AVISA + '/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ webhook: url }),
      })
      const corpo = corpoDe(r) as Obj
      const msg = corpo && typeof corpo === 'object' ? corpo.message || corpo.error || corpo.msg || null : null
      return ok({ http: r && r.status, resposta: { enderecos: enderecosDe(corpo), mensagem: typeof msg === 'string' ? textoSemSegredo(msg).slice(0, 200) : null } })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/diagnostico/enviar', marca: '476 whatsapp POST /whatsapp/diagnostico/enviar (',
    guardas: PADRAO,
    async executar(ctx) {
      const q = await quem(ctx)
      if (!q) return falha(403, 'Requer sessão')
      const barrado = await soAdmin(ctx, q)
      if (barrado) return barrado
      const body = (ctx.body || {}) as Obj
      const numero = numeroCanonico(body.number)
      if (!numero) return falha(400, 'Informe number')
      const texto = String(body.message || 'Teste do Portal de Suporte da Arara.')
      const token = await ctx.plat.secrets.get('whatsapp_token')
      if (!token) return falha(503, 'Token não cadastrado')
      const r = await ctx.rede.fetch(AVISA + '/actions/sendMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ number: numero, message: texto }),
      })
      return resposta(200, { success: true, data: { httpProvedor: r && r.status, resposta: corpoDe(r), numero } })
    },
  },
  desativada('POST', '/whatsapp/diagnostico/espelho', '477 whatsapp POST /whatsapp/diagnostico/espelho (', 'Rota de diagnóstico desativada'),
  desativada('POST', '/whatsapp/diagnostico/limpar-teste', '478 whatsapp POST /whatsapp/diagnostico/limpar-teste (', 'Rota de diagnóstico desativada'),
  desativada('POST', '/whatsapp/diagnostico/multipart', '479 whatsapp POST /whatsapp/diagnostico/multipart (', 'Rota desativada'),
  desativada('POST', '/whatsapp/diagnostico/sonda-avisa', '480 whatsapp POST /whatsapp/diagnostico/sonda-avisa (', 'Sonda desativada'),
]

/**
 * Os eventos `diag_*`, na ordem do findMany de hoje (mais nova gravação
 * primeiro): o `sort` de 446 parte dela e não é estável em empate de
 * `created_at` sem ela.
 */
async function eventosDiag(ctx: Contexto): Promise<Obj[]> {
  // `kind` que não é texto fica em `extras` (coluna NULL): entra na leitura e
  // passa pelo mesmo teste de hoje, `String(kind).indexOf("diag_") === 0`.
  const r = await ctx.db.query(`SELECT * FROM eventos WHERE kind LIKE 'diag\\_%' OR (kind IS NULL AND extras ? 'kind') ORDER BY seq DESC`)
  return r.rows
    .map((row) => comApelidoDeRegistro(T.eventos.paraObjeto(row)))
    .filter((x) => String(x.kind || '').indexOf('diag_') === 0)
}

/**
 * A linha crua sai na resposta de 446 (`ultimas`). A camada antiga juntava a
 * ela `createdAt`/`updatedAt` do REGISTRO; aqui o registro é a linha, e o
 * evento não tem `updated_at`: `updatedAt` repete `createdAt` (o evento só
 * muda de dono em 490f, e nesse caso a hora do registro antigo se perde).
 */
function comApelidoDeRegistro(l: Obj): Obj {
  return { ...l, updatedAt: l.updatedAt ?? l.createdAt ?? null }
}
