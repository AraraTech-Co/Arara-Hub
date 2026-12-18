/**
 * Apoio dos testes de paridade FUNÇÃO A FUNÇÃO de `src/conversas` e
 * `src/avisa`: os dois lados com a mesma semente e o mesmo relógio.
 *
 *   - lado antigo: o `ctx` que os handlers recebiam (models da `Camada` em
 *     memória, segredos, `fetch` gravado com cabeçalhos e corpo CRU, `reply`);
 *     as funções vêm do `contexto` de `carregarAntigo` (as de topo) ou de
 *     `funcoesInternas` (as declaradas dentro de `handler`);
 *   - lado novo: um `Contexto` sobre o Postgres de teste, com a plataforma na
 *     mesma `Camada`.
 *
 * Não é arquivo de teste (não casa `*.test.ts`).
 */
import vm from 'node:vm'
import ts from 'typescript'
import type { Pool } from 'pg'
import { T } from '../src/db/esquema.js'
import type { Contexto, FetchInit, FetchResposta } from '../src/nucleo/contexto.js'
import { limparBanco, type Linha } from './legado/bancada.js'
import { Camada, MODELS_PLATAFORMA, MODELS_WA } from './legado/camada.js'
import { carregarAntigo, codigoDoHandler, dataFixa } from './legado/carregar.js'

export const AGORA = Date.parse('2026-12-15T13:00:00.000Z')
export const AGORA_ISO = new Date(AGORA).toISOString()

export type Chamada = { url: string; method: string | undefined; headers: unknown; body: string | undefined }
export type Rede = (url: string, init: FetchInit) => FetchResposta | Promise<FetchResposta>

/** Valor como sai na resposta da API (e sem o protótipo de outro realm). */
export function json<T = any>(v: unknown): T {
  return v === undefined ? (undefined as T) : JSON.parse(JSON.stringify(v))
}

/** Tira os apelidos de registro (createdAt/updatedAt), que são da camada, não do dado. */
export function semApelidos(v: any): any {
  if (Array.isArray(v)) return v.map(semApelidos)
  if (v && typeof v === 'object') {
    const o: any = {}
    for (const [k, x] of Object.entries(v)) if (k !== 'createdAt' && k !== 'updatedAt') o[k] = semApelidos(x)
    return o
  }
  return v
}

export function antigo(marca: string): Record<string, any> {
  return carregarAntigo(marca, { Date: dataFixa(AGORA) }).contexto as Record<string, any>
}

/**
 * Funções declaradas DENTRO de `handler` (inacessíveis pelo `contexto`):
 * extrai as declarações pelo nome e as avalia no mesmo contexto do handler,
 * onde enxergam as funções de topo. Nome ausente LANÇA.
 */
export function funcoesInternas(marca: string, nomes: string[]): Record<string, any> {
  const codigo = codigoDoHandler(marca)
  const sf = ts.createSourceFile('h.js', codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const achadas = new Map<string, string>()
  const visitar = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && nomes.includes(n.name.text) && !achadas.has(n.name.text)) achadas.set(n.name.text, n.getText(sf))
    ts.forEachChild(n, visitar)
  }
  visitar(sf)
  for (const n of nomes) if (!achadas.has(n)) throw new Error(`Função interna não encontrada em ${marca}: ${n}`)
  const c = antigo(marca)
  vm.runInContext([...achadas.values()].join('\n') + '\n;globalThis.__internas = {' + nomes.join(',') + '};', c)
  return c.__internas
}

function separar(semente: Record<string, Linha[]>) {
  const wa: Record<string, Linha[]> = {}
  const plat: Record<string, Linha[]> = {}
  for (const [k, v] of Object.entries(semente)) {
    if (k in MODELS_WA) wa[k] = v
    else if (MODELS_PLATAFORMA.includes(k)) plat[k] = v
    else throw new Error(`Model desconhecido na semente: ${k}`)
  }
  return { wa, plat }
}

export type Opcoes = { rede?: Rede; segredos?: Record<string, string>; segredoLanca?: boolean; user?: unknown; headers?: Record<string, string> }

function gravador(chamadas: Chamada[], rede?: Rede) {
  return async (url: string, init: FetchInit = {}) => {
    chamadas.push({ url, method: init.method, headers: json(init.headers), body: init.body })
    return rede ? await rede(url, init) : { status: 200, headers: {}, body: '{}' }
  }
}

function segredos(op: Opcoes) {
  return {
    get: async (n: string) => {
      if (op.segredoLanca) throw new Error('cofre fora')
      return op.segredos?.[n] ?? null
    },
  }
}

/** O `ctx` de um handler antigo. `resposta` guarda o que `reply` mandou. */
export function ladoAntigo(semente: Record<string, Linha[]>, op: Opcoes = {}) {
  const camada = new Camada(AGORA)
  const { wa, plat } = separar(semente)
  for (const [k, v] of Object.entries({ ...wa, ...plat })) camada.semear(k, v)
  const chamadas: Chamada[] = []
  let status = 200
  const enviado: { status?: number; body?: unknown } = {}
  const reply = {
    send(value: unknown) { enviado.status = status; enviado.body = value; return { status, body: value } },
    status(code: number) { status = code; return this },
  }
  const ctx: Record<string, any> = {
    method: 'POST', params: {}, query: {}, body: null, rawBody: null, files: null, filesTruncated: false,
    headers: op.headers ?? {},
    user: op.user ?? null,
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    models: camada.models([...Object.keys(MODELS_WA), ...MODELS_PLATAFORMA]),
    secrets: segredos(op),
    fetch: gravador(chamadas, op.rede),
    notify: async (n: unknown) => n,
    reply,
  }
  return { camada, ctx, chamadas, enviado }
}

/** O `Contexto` novo sobre o banco de teste (zerado e semeado). */
export async function ladoNovo(pool: Pool, semente: Record<string, Linha[]>, op: Opcoes = {}) {
  await limparBanco(pool)
  const camada = new Camada(AGORA)
  const { wa, plat } = separar(semente)
  for (const [k, v] of Object.entries(plat)) camada.semear(k, v)
  for (const [k, linhas] of Object.entries(wa)) {
    const t = T[MODELS_WA[k as keyof typeof MODELS_WA]]
    for (const l of linhas) await t.criar(pool, l)
  }
  const chamadas: Chamada[] = []
  const ctx: Contexto = {
    method: 'POST', params: {}, query: {}, body: null, rawBody: null, files: null, filesTruncated: false,
    headers: op.headers ?? {},
    user: op.user ?? null,
    app: { id: 'app_ps', slug: 'portal-suporte', name: 'Portal de Suporte' },
    db: pool,
    plat: { models: camada.models(MODELS_PLATAFORMA), secrets: segredos(op), notify: async (n) => n },
    rede: { fetch: gravador(chamadas, op.rede) },
    relogio: { agora: () => AGORA },
    log: { info() {}, warn() {}, error() {} },
  }
  return { camada, ctx, chamadas }
}

/** Troca ids gerados (`<prefixo>_<base36>…`) por `<prefixo>_#`, para comparar linhas criadas. */
export function semIdGerado(v: any): any {
  return JSON.parse(JSON.stringify(v).replace(/"([a-z]+)_[0-9a-z]{12,16}"/g, '"$1_#"'))
}
