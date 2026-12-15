/**
 * Bancada de paridade: roda o handler ANTIGO (string do routes.generated.ts,
 * sobre a camada de models em memória) e a rota NOVA (Postgres de teste) com
 * a mesma semente, o mesmo relógio e a mesma Avisa falsa, e devolve o que
 * cada lado produziu:
 *   - a resposta HTTP (status e corpo, serializados como a API serializa);
 *   - as chamadas de saída (Avisa, OpenRouter…), na ordem;
 *   - as notificações;
 *   - o estado final dos models do WhatsApp e da plataforma.
 *
 * O teste compara com `assert.deepEqual` depois de `normalizar`, que troca os
 * ids gerados (aleatórios) por `<prefixo>_#n` na ordem em que aparecem.
 */
import type { Pool } from 'pg'
import { T } from '../../src/db/esquema.js'
import { type Contexto, type FetchInit, type FetchResposta } from '../../src/nucleo/contexto.js'
import { executarRota, type Rota } from '../../src/nucleo/rota.js'
import { Camada, MODELS_PLATAFORMA, MODELS_WA } from './camada.js'
import { carregarAntigo, dataFixa } from './carregar.js'

export type Linha = Record<string, unknown>

export type Cenario = {
  marca: string
  rota: Rota
  /** Instante dos dois lados (ms). Padrão: 2026-12-15T13:00:00Z. */
  agora?: number
  /** Linhas por nome de model de hoje (WhatsAppConversation, Profile…), em ordem de criação. */
  semente?: Record<string, Linha[]>
  req: {
    method?: string
    params?: Record<string, string>
    query?: Record<string, unknown>
    body?: unknown
    headers?: Record<string, string>
    user?: unknown
  }
  /** Resposta da rede falsa. Padrão: 200 `{}`. */
  rede?: (url: string, init: FetchInit) => FetchResposta | Promise<FetchResposta>
  segredos?: Record<string, string>
}

export type Lado = {
  status: number
  body: unknown
  saidas: Array<{ url: string; method: string; body: unknown }>
  notificacoes: unknown[]
  estado: Record<string, Linha[]>
}

export const AGORA_PADRAO = Date.parse('2026-12-15T13:00:00.000Z')

const NOMES_WA = Object.keys(MODELS_WA) as Array<keyof typeof MODELS_WA>

function serializar(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}

function corpoDaSaida(init: FetchInit): unknown {
  if (typeof init.body !== 'string') return init.body ?? null
  try { return JSON.parse(init.body) } catch { return init.body }
}

function separarSemente(semente: Record<string, Linha[]> = {}) {
  const wa: Record<string, Linha[]> = {}
  const plat: Record<string, Linha[]> = {}
  for (const [k, v] of Object.entries(semente)) {
    if (k in MODELS_WA) wa[k] = v
    else if (MODELS_PLATAFORMA.includes(k)) plat[k] = v
    else throw new Error(`Model desconhecido na semente: ${k}`)
  }
  return { wa, plat }
}

async function rodarAntigo(c: Cenario): Promise<Lado> {
  const agora = c.agora ?? AGORA_PADRAO
  const { handler } = carregarAntigo(c.marca, { Date: dataFixa(agora) })
  const camada = new Camada(agora)
  const { wa, plat } = separarSemente(c.semente)
  for (const [k, v] of Object.entries({ ...wa, ...plat })) camada.semear(k, v)
  const saidas: Lado['saidas'] = []
  const notificacoes: unknown[] = []
  let status = 200
  let enviado: { status: number; body: unknown } | null = null
  const reply = {
    send(value: unknown) { enviado = { status, body: value }; return { status, body: value } },
    status(code: number) { status = code; return this },
  }
  const ctx = {
    method: c.req.method ?? 'GET',
    params: c.req.params ?? {},
    query: c.req.query ?? {},
    body: c.req.body ?? null,
    rawBody: null,
    files: null,
    filesTruncated: false,
    headers: c.req.headers ?? {},
    user: c.req.user ?? null,
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    models: camada.models([...NOMES_WA, ...MODELS_PLATAFORMA]),
    secrets: { get: async (n: string) => c.segredos?.[n] ?? null },
    users: new Proxy({}, { get: () => async () => { throw new Error('users.* não usado pelo WhatsApp') } }),
    fetch: async (url: string, init: FetchInit = {}) => {
      saidas.push({ url, method: (init.method ?? 'GET').toUpperCase(), body: corpoDaSaida(init) })
      return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
    },
    notify: async (n: unknown) => { notificacoes.push(n); return n },
    randomBytes: (n: number) => 'r'.repeat(n * 2),
    randomUUID: () => '00000000-0000-4000-8000-000000000000',
    reply,
  }
  let r: { status: number; body: unknown }
  try {
    const result = await handler(ctx)
    if (result && typeof result === 'object' && 'body' in (result as object)) {
      const o = result as { status?: number; body: unknown }
      r = { status: o.status || 200, body: o.body }
    } else r = enviado ?? { status: 200, body: result ?? null }
  } catch (err) {
    r = { status: 500, body: { error: `Controller runtime error: ${(err as Error).message || String(err)}` } }
  }
  const estado: Record<string, Linha[]> = {}
  for (const k of [...NOMES_WA, ...MODELS_PLATAFORMA]) estado[k] = camada.linhas(k)
  return { status: r.status, body: serializar(r.body), saidas, notificacoes: serializar(notificacoes) as unknown[], estado }
}

export async function limparBanco(pool: Pool): Promise<void> {
  const nomes = Object.values(T).map((t) => t.nome)
  await pool.query(`TRUNCATE ${nomes.join(', ')} RESTART IDENTITY`)
}

async function rodarNovo(c: Cenario, pool: Pool): Promise<Lado> {
  const agora = c.agora ?? AGORA_PADRAO
  await limparBanco(pool)
  const camada = new Camada(agora)
  const { wa, plat } = separarSemente(c.semente)
  for (const [k, v] of Object.entries(plat)) camada.semear(k, v)
  for (const [k, linhas] of Object.entries(wa)) {
    const t = T[MODELS_WA[k as keyof typeof MODELS_WA]]
    for (const l of linhas) await t.criar(pool, l)
  }
  const saidas: Lado['saidas'] = []
  const notificacoes: unknown[] = []
  const ctx: Contexto = {
    method: c.req.method ?? 'GET',
    params: c.req.params ?? {},
    query: c.req.query ?? {},
    body: c.req.body ?? null,
    rawBody: null,
    files: null,
    filesTruncated: false,
    headers: c.req.headers ?? {},
    user: c.req.user ?? null,
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    db: pool,
    plat: {
      models: camada.models(MODELS_PLATAFORMA),
      secrets: { get: async (n: string) => c.segredos?.[n] ?? null },
      notify: async (n) => { notificacoes.push(n); return n },
      lerArquivo: async () => null,
      gravarArquivo: async () => { throw new Error('gravarArquivo não esperado nesta bancada') },
    },
    rede: {
      fetch: async (url, init = {}) => {
        saidas.push({ url, method: (init.method ?? 'GET').toUpperCase(), body: corpoDaSaida(init) })
        return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
      },
    },
    relogio: { agora: () => agora },
    log: { info() {}, warn() {}, error() {} },
  }
  const r = await executarRota(c.rota, ctx)
  const estado: Record<string, Linha[]> = {}
  for (const k of NOMES_WA) estado[k] = await T[MODELS_WA[k]].buscar(pool, {}, { ordem: 'seq asc' })
  for (const k of MODELS_PLATAFORMA) estado[k] = camada.linhas(k)
  return { status: r.status, body: serializar(r.body), saidas, notificacoes: serializar(notificacoes) as unknown[], estado }
}

export async function rodarOsDois(c: Cenario, pool: Pool): Promise<{ antigo: Lado; novo: Lado }> {
  const antigo = await rodarAntigo(c)
  const novo = await rodarNovo(c, pool)
  return { antigo, novo }
}

/**
 * Deixa os dois lados comparáveis:
 *   - no ESTADO, os apelidos createdAt/updatedAt saem (são do registro, não do
 *     dado; na resposta eles continuam sendo comparados);
 *   - ids gerados viram `<prefixo>_#n` na ordem em que aparecem; ids da semente
 *     ficam como estão.
 */
export function normalizar(lado: Lado, idsDaSemente: Set<string>): Lado {
  const mapa = new Map<string, string>()
  const contagem = new Map<string, number>()
  const ID = /^([a-z]{2,6})_([0-9a-z]{8,9}[0-9a-z]{4,6})$/
  const trocar = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const m = ID.exec(v)
      if (m && !idsDaSemente.has(v)) {
        if (!mapa.has(v)) {
          const n = (contagem.get(m[1]) ?? 0) + 1
          contagem.set(m[1], n)
          mapa.set(v, `${m[1]}_#${n}`)
        }
        return mapa.get(v)
      }
      return v
    }
    if (Array.isArray(v)) return v.map(trocar)
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) o[k] = trocar(x)
      return o
    }
    return v
  }
  const limparLinha = (l: Linha): Linha => {
    const o: Linha = {}
    for (const [k, v] of Object.entries(l)) {
      if (v === undefined) continue
      if (k === 'createdAt' || k === 'updatedAt') continue
      o[k] = v
    }
    return o
  }
  const estado: Record<string, Linha[]> = {}
  for (const [k, v] of Object.entries(lado.estado)) estado[k] = v.map(limparLinha)
  return {
    status: lado.status,
    body: trocar(lado.body),
    saidas: trocar(lado.saidas) as Lado['saidas'],
    notificacoes: trocar(lado.notificacoes) as unknown[],
    estado: trocar(estado) as Record<string, Linha[]>,
  }
}

export function idsDe(semente: Record<string, Linha[]> = {}): Set<string> {
  const s = new Set<string>()
  for (const linhas of Object.values(semente)) for (const l of linhas) if (typeof l.id === 'string') s.add(l.id)
  return s
}
