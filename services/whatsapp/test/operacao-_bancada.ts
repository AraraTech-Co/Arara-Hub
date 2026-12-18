/**
 * A bancada de `legado/bancada.ts` com três capacidades a mais, para as rotas
 * de operação e manutenção:
 *   - globais extras no vm do handler antigo (o token do agendador em
 *     `globalThis.__araraAgendadorToken`, não enumerável, como no boot da API);
 *   - campos extras no `ctx` de cada lado (`agendadorInterno`: o token no
 *     antigo, `true` no novo);
 *   - o registro das leituras da plataforma não muda nada do que se compara.
 * O resto (semente, relógio, rede falsa, estado final) é o mesmo de lá.
 *
 * Não é arquivo de teste (não casa `*.test.ts`).
 */
import assert from 'node:assert/strict'
import type { Pool } from 'pg'
import { T } from '../src/db/esquema.js'
import type { Contexto, FetchInit } from '../src/nucleo/contexto.js'
import { executarRota } from '../src/nucleo/rota.js'
import { AGORA_PADRAO, idsDe, limparBanco, normalizar, type Cenario, type Lado, type Linha } from './legado/bancada.js'
import { Camada, MODELS_PLATAFORMA, MODELS_WA } from './legado/camada.js'
import { carregarAntigo, dataFixa } from './legado/carregar.js'

export type CenarioMais = Cenario & {
  /** Instala o token do agendador no vm antigo e o passa em `ctx.agendadorInterno` (antigo: o token; novo: `true`). */
  agendador?: 'certo' | 'errado' | 'ausente'
  /** Campos extras no ctx do lado antigo (ex.: `agendadorInterno` com outro valor). */
  ctxAntigo?: Record<string, unknown>
  ctxNovo?: Partial<Contexto>
  /** O cofre lança em toda leitura, dos dois lados. */
  segredoLanca?: boolean
}

export const TOKEN_AGENDADOR = 'k'.repeat(64)

const NOMES_WA = Object.keys(MODELS_WA) as Array<keyof typeof MODELS_WA>

function serializar(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}
function corpoDaSaida(init: FetchInit): unknown {
  if (typeof init.body !== 'string') return init.body ?? null
  try { return JSON.parse(init.body) } catch { return init.body }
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

async function rodarAntigo(c: CenarioMais): Promise<Lado> {
  const agora = c.agora ?? AGORA_PADRAO
  const { handler, contexto } = carregarAntigo(c.marca, { Date: dataFixa(agora) })
  if (c.agendador) {
    Object.defineProperty(contexto, '__araraAgendadorToken', { value: TOKEN_AGENDADOR, enumerable: false, writable: false, configurable: false })
  }
  const camada = new Camada(agora)
  const { wa, plat } = separar(c.semente)
  for (const [k, v] of Object.entries({ ...wa, ...plat })) camada.semear(k, v)
  const saidas: Lado['saidas'] = []
  const notificacoes: unknown[] = []
  let status = 200
  let enviado: { status: number; body: unknown } | null = null
  const reply = {
    send(value: unknown) { enviado = { status, body: value }; return { status, body: value } },
    status(code: number) { status = code; return this },
  }
  const ctx: Record<string, unknown> = {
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
    secrets: { get: async (n: string) => { if (c.segredoLanca) throw new Error('cofre fora do ar'); return c.segredos?.[n] ?? null } },
    fetch: async (url: string, init: FetchInit = {}) => {
      saidas.push({ url, method: (init.method ?? 'GET').toUpperCase(), body: corpoDaSaida(init) })
      return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
    },
    notify: async (n: unknown) => { notificacoes.push(n); return n },
    randomBytes: (n: number) => 'r'.repeat(n * 2),
    randomUUID: () => '00000000-0000-4000-8000-000000000000',
    reply,
    ...(c.agendador === 'certo' ? { agendadorInterno: TOKEN_AGENDADOR } : {}),
    ...(c.agendador === 'errado' ? { agendadorInterno: 'x'.repeat(64) } : {}),
    ...(c.ctxAntigo ?? {}),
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

async function rodarNovo(c: CenarioMais, pool: Pool): Promise<Lado> {
  const agora = c.agora ?? AGORA_PADRAO
  await limparBanco(pool)
  const camada = new Camada(agora)
  const { wa, plat } = separar(c.semente)
  // As linhas do WhatsApp também entram na camada (sem ficar visíveis à rota):
  // só para a chave gerada (`pk_<n>`) de um `create` na plataforma sair igual
  // à do lado antigo, que numera todos os models juntos.
  for (const [k, v] of Object.entries({ ...wa, ...plat })) camada.semear(k, v)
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
      secrets: { get: async (n: string) => { if (c.segredoLanca) throw new Error('cofre fora do ar'); return c.segredos?.[n] ?? null } },
      notify: async (n) => { notificacoes.push(n); return n },
    },
    rede: {
      fetch: async (url, init = {}) => {
        saidas.push({ url, method: (init.method ?? 'GET').toUpperCase(), body: corpoDaSaida(init) })
        return c.rede ? await c.rede(url, init) : { status: 200, headers: {}, body: '{}' }
      },
    },
    relogio: { agora: () => agora },
    log: { info() {}, warn() {}, error() {} },
    ...(c.agendador === 'certo' ? { agendadorInterno: true } : {}),
    ...(c.ctxNovo ?? {}),
  }
  const r = await executarRota(c.rota, ctx)
  const estado: Record<string, Linha[]> = {}
  for (const k of NOMES_WA) estado[k] = await T[MODELS_WA[k]].buscar(pool, {}, { ordem: 'seq asc' })
  for (const k of MODELS_PLATAFORMA) estado[k] = camada.linhas(k)
  return { status: r.status, body: serializar(r.body), saidas, notificacoes: serializar(notificacoes) as unknown[], estado }
}

/** Os dois lados normalizados, sem comparar (para o caso em que a diferença é a aprovada). */
export async function rodarLados(c: CenarioMais, pool: Pool): Promise<{ antigo: Lado; novo: Lado }> {
  const antigo = await rodarAntigo(c)
  const novo = await rodarNovo(c, pool)
  const ids = idsDe(c.semente)
  return { antigo: normalizar(antigo, ids), novo: normalizar(novo, ids) }
}

/** Roda os dois lados, compara e devolve o antigo (para o teste afirmar que o caso de fato exercitou o ramo). */
export async function conferir(c: CenarioMais, pool: Pool): Promise<Lado> {
  const antigo = await rodarAntigo(c)
  const novo = await rodarNovo(c, pool)
  const ids = idsDe(c.semente)
  assert.deepEqual(normalizar(novo, ids), normalizar(antigo, ids))
  return antigo
}
