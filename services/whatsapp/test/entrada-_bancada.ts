/**
 * Bancada da entrada (485) e do motor: o handler ANTIGO, síncrono, contra o
 * caminho NOVO inteiro — a rota com uma fila falsa que guarda o que foi
 * enfileirado, seguida de `processarEntrada` com o que foi enfileirado.
 *
 * Uma sequência de webhooks por cenário (o estado passa de um para o outro),
 * com o mesmo relógio fixo e a mesma rede falsa dos dois lados. Compara:
 *   - por webhook, a resposta do antigo com a do novo (a da rota, quando ela
 *     decide sem processar; a de `processarEntrada`, quando enfileira);
 *   - as chamadas de rede (Avisa, OpenRouter, mmg), na ordem;
 *   - as notificações; as esperas pedidas pelo card "Atraso";
 *   - o estado final do WhatsApp e da plataforma.
 *
 * Do lado antigo: `setTimeout` instantâneo (registra a espera), o token do
 * agendador no global, e o que ficou em segundo plano (nome do grupo) é
 * esperado antes de ler o estado. Não é arquivo de teste.
 */
import type { Pool } from 'pg'
import { T } from '../src/db/esquema.js'
import { processarEntrada, type DadosEntrada } from '../src/entrada/processar.js'
import { rodarSemResposta } from '../src/motor/sem-resposta.js'
import type { Contexto, FetchInit, FetchResposta, Resposta } from '../src/nucleo/contexto.js'
import { executarRota } from '../src/nucleo/rota.js'
import type { Fila, Trabalho } from '../src/fila/fila.js'
import { rotasDaEntrada } from '../src/rotas/entrada.js'
import { limparBanco, normalizar, idsDe, type Lado, type Linha } from './legado/bancada.js'
import { Camada, MODELS_PLATAFORMA, MODELS_WA } from './legado/camada.js'
import { carregarAntigo, dataFixa } from './legado/carregar.js'

export const MARCA = '485 whatsapp POST /whatsapp/inbound ('
export const ROTA = rotasDaEntrada[0]
export const AGORA = Date.parse('2026-12-15T13:00:00.000Z')
const TOKEN_AGENDADOR = 'tok-agendador-teste'

export type Pedido =
  | { body: unknown; query?: Record<string, unknown> }
  | { tarefa: 'sem-resposta' }

export type CenarioEntrada = {
  semente?: Record<string, Linha[]>
  segredos?: Record<string, string>
  agora?: number
  rede?: (url: string, init: FetchInit) => FetchResposta | Promise<FetchResposta>
  /** Os webhooks do lado antigo e do novo (padrão: os mesmos). */
  pedidos: Pedido[]
  pedidosNovo?: Pedido[]
}

export type LadoEntrada = Lado & { esperas: number[]; enfileirados: Trabalho[]; respostasDaRota: unknown[] }

const NOMES_WA = Object.keys(MODELS_WA) as Array<keyof typeof MODELS_WA>

function json(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}
function corpoDaSaida(init: FetchInit): unknown {
  if (typeof init.body !== 'string') return init.body ?? null
  try { return JSON.parse(init.body) } catch { return init.body }
}
/** A chamada de saída, com o token usado (qual conta respondeu) e o tipo de resposta pedido. */
function saida(url: string, init: FetchInit): Lado['saidas'][number] {
  const h = (init.headers || {}) as Record<string, string>
  return { url, method: (init.method ?? 'GET').toUpperCase(), body: corpoDaSaida(init), auth: h.Authorization ?? null, tipo: init.responseType ?? null } as Lado['saidas'][number]
}
function separar(semente: Record<string, Linha[]> = {}) {
  const wa: Record<string, Linha[]> = {}
  const plat: Record<string, Linha[]> = {}
  for (const [k, v] of Object.entries(semente)) {
    if (k in MODELS_WA) wa[k] = v
    else if (MODELS_PLATAFORMA.includes(k)) plat[k] = v
    else throw new Error(`Model desconhecido na semente: ${k}`)
  }
  return { wa, plat }
}
const assentar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }

export async function rodarAntigo(c: CenarioEntrada): Promise<LadoEntrada> {
  const agora = c.agora ?? AGORA
  const esperas: number[] = []
  const { handler } = carregarAntigo(MARCA, {
    Date: dataFixa(agora),
    setTimeout: (f: () => void, ms: number) => { esperas.push(ms); f(); return 0 },
    __araraAgendadorToken: TOKEN_AGENDADOR,
  })
  const camada = new Camada(agora)
  const { wa, plat } = separar(c.semente)
  for (const [k, v] of Object.entries({ ...wa, ...plat })) camada.semear(k, v)
  const saidas: Lado['saidas'] = []
  const notificacoes: unknown[] = []
  const respostas: unknown[] = []
  for (const p of c.pedidos) {
    let status = 200
    let enviado: { status: number; body: unknown } | null = null
    const reply = {
      send(value: unknown) { enviado = { status, body: value }; return { status, body: value } },
      status(code: number) { status = code; return this },
    }
    const tarefa = 'tarefa' in p
    const ctx: Record<string, unknown> = {
      method: 'POST', params: {}, query: tarefa ? {} : (p.query ?? {}),
      body: tarefa ? { __tarefa: p.tarefa } : structuredClone(p.body),
      rawBody: null, files: null, filesTruncated: false, headers: {},
      user: tarefa ? { type: 'agendador' } : { type: 'webhook' },
      app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
      models: camada.models([...NOMES_WA, ...MODELS_PLATAFORMA]),
      secrets: { get: async (n: string) => c.segredos?.[n] ?? null },
      fetch: async (url: string, init: FetchInit = {}) => {
        saidas.push(saida(url, init))
        return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
      },
      notify: async (n: unknown) => { notificacoes.push(n); return n },
      reply,
      agendadorInterno: tarefa ? TOKEN_AGENDADOR : undefined,
    }
    let r: { status: number; body: unknown }
    try {
      await handler(ctx)
      r = enviado ?? { status: 200, body: null }
    } catch (err) {
      r = { status: 500, body: { error: `Controller runtime error: ${(err as Error).message}` } }
    }
    await assentar()
    respostas.push({ status: r.status, body: json(r.body) })
  }
  const estado: Record<string, Linha[]> = {}
  for (const k of [...NOMES_WA, ...MODELS_PLATAFORMA]) estado[k] = camada.linhas(k)
  return { status: 0, body: respostas, saidas, notificacoes: json(notificacoes) as unknown[], estado, esperas, enfileirados: [], respostasDaRota: [] }
}

/** Fila falsa: guarda o que foi enfileirado e descarta id repetida, como a de verdade. */
export class FilaFalsa {
  readonly trabalhos: Trabalho[] = []
  readonly ids: Array<string | undefined> = []
  private vistos = new Set<string>()
  async enfileirar(t: Trabalho, idUnico?: string): Promise<'enfileirada' | 'repetida'> {
    if (idUnico) {
      if (this.vistos.has(idUnico)) return 'repetida'
      this.vistos.add(idUnico)
    }
    this.trabalhos.push(JSON.parse(JSON.stringify(t)))
    this.ids.push(idUnico)
    return 'enfileirada'
  }
}

export async function prepararNovo(pool: Pool, c: CenarioEntrada) {
  const agora = c.agora ?? AGORA
  await limparBanco(pool)
  const camada = new Camada(agora)
  const { wa, plat } = separar(c.semente)
  for (const [k, v] of Object.entries(plat)) camada.semear(k, v)
  for (const [k, linhas] of Object.entries(wa)) {
    const t = T[MODELS_WA[k as keyof typeof MODELS_WA]]
    for (const l of linhas) await t.criar(pool, l)
  }
  const saidas: Lado['saidas'] = []
  const notificacoes: unknown[] = []
  const esperas: number[] = []
  const fila = new FilaFalsa()
  const base = (): Contexto => ({
    method: 'POST', params: {}, query: {}, body: null, rawBody: null, files: null, filesTruncated: false, headers: {},
    user: { type: 'webhook' },
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    db: pool,
    plat: {
      models: camada.models(MODELS_PLATAFORMA),
      secrets: { get: async (n: string) => c.segredos?.[n] ?? null },
      notify: async (n) => { notificacoes.push(n); return n },
    },
    rede: {
      fetch: async (url, init = {}) => {
        saidas.push(saida(url, init))
        return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
      },
    },
    relogio: { agora: () => agora },
    log: { info() {}, warn() {}, error() {} },
  })
  const dormir = async (ms: number) => { esperas.push(ms) }
  return { camada, saidas, notificacoes, esperas, fila, base, dormir }
}

export async function rodarNovo(c: CenarioEntrada, pool: Pool): Promise<LadoEntrada> {
  const n = await prepararNovo(pool, c)
  const respostas: unknown[] = []
  const respostasDaRota: unknown[] = []
  for (const p of c.pedidosNovo ?? c.pedidos) {
    let r: Resposta
    if ('tarefa' in p) {
      r = await rodarSemResposta({ ...n.base(), user: { type: 'agendador' }, agendadorInterno: true }, n.dormir)
    } else {
      const ctx = { ...n.base(), query: p.query ?? {}, body: structuredClone(p.body), fila: n.fila as unknown as Fila }
      const antes = n.fila.trabalhos.length
      const daRota = await executarRota(ROTA, ctx)
      respostasDaRota.push(json(daRota))
      r = daRota
      // O worker: o que a rota enfileirou, na ordem, com o ctx interno.
      for (const t of n.fila.trabalhos.slice(antes)) {
        const ctxW = { ...n.base(), user: { type: 'agendador' }, body: t.dados, agendadorInterno: true }
        const rw = await processarEntrada(ctxW, t.dados as DadosEntrada, { dormir: n.dormir })
        // Reação: a rota já respondeu o que o antigo respondia.
        if ((t.dados as DadosEntrada).tipo !== 'reacao') r = rw
      }
    }
    respostas.push(json({ status: r.status, body: r.body }))
  }
  const estado: Record<string, Linha[]> = {}
  for (const k of NOMES_WA) estado[k] = await T[MODELS_WA[k]].buscar(pool, {}, { ordem: 'seq asc' })
  for (const k of MODELS_PLATAFORMA) estado[k] = n.camada.linhas(k)
  return {
    status: 0, body: respostas, saidas: n.saidas, notificacoes: json(n.notificacoes) as unknown[], estado,
    esperas: n.esperas, enfileirados: n.fila.trabalhos, respostasDaRota,
  }
}

/**
 * Ids gerados que aparecem DENTRO de um texto (`/inbox?c=wac_…` do push, o
 * `href` da notificação) não são trocados pelo `normalizar`, que só troca o
 * valor inteiro. Troca aqui, por ordem de aparição, por `<prefixo>_@n`.
 */
function idsDentroDoTexto(l: LadoEntrada): Lado {
  const mapa = new Map<string, string>()
  const texto = JSON.stringify({ ...l, esperas: undefined, enfileirados: undefined, respostasDaRota: undefined })
    .replace(/([?=\/])([a-z]{2,6})_([0-9a-z]{12,15})\b/g, (_m, antes: string, pre: string, resto: string) => {
      const id = pre + '_' + resto
      if (!mapa.has(id)) mapa.set(id, pre + '_@' + (mapa.size + 1))
      return antes + mapa.get(id)
    })
  return JSON.parse(texto)
}

/** Os dois lados, normalizados para `deepEqual`. */
export async function osDois(c: CenarioEntrada, pool: Pool) {
  const antigo = await rodarAntigo(c)
  const novo = await rodarNovo(c, pool)
  const ids = idsDe(c.semente)
  const na = { ...normalizar(idsDentroDoTexto(antigo), ids), esperas: antigo.esperas }
  const nn = { ...normalizar(idsDentroDoTexto(novo), ids), esperas: novo.esperas }
  return { antigo, novo, na, nn }
}

// ── Payloads ────────────────────────────────────────────────────────────────

export const SEGREDO = 'segredo-webhook'

/** Um webhook no formato da Avisa (`jsonData` do whatsmeow), com o segredo na URL. */
export function avisa(info: Record<string, unknown>, message: Record<string, unknown>, query: Record<string, unknown> = {}): Pedido {
  return { body: { jsonData: JSON.stringify({ event: { Info: info, Message: message } }), token: 'token-da-instancia' }, query: { token: SEGREDO, ...query } }
}

let seqId = 0
/** Mensagem de texto de um cliente (1:1, `Chat` = telefone). */
export function textoDoCliente(tel: string, texto: string, extra: Record<string, unknown> = {}): Pedido {
  return avisa({ Chat: tel + '@s.whatsapp.net', Sender: tel + '@s.whatsapp.net', PushName: 'Maria Cliente', ID: 'MSG' + (++seqId), IsFromMe: false, ...extra }, { conversation: texto })
}
