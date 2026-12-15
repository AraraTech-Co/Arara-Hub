/**
 * O que toda rota do serviço recebe.
 *
 * Os nomes espelham o `ctx` dos handlers antigos (`params`, `query`, `body`,
 * `headers`, `user`) para a tradução de cada rota ser fiel; o que muda é de
 * onde vêm os dados:
 *   - `db`: o banco `whatsapp` (tabelas em `db/esquema.ts`);
 *   - `plat`: o que continua na plataforma (perfis, sessões, escala, chamados,
 *     segredos, notificações), pelo mesmo `ModelApi` que os handlers usavam;
 *   - `rede.fetch`: a mesma assinatura e o mesmo formato de resposta do
 *     `ctx.fetch` de hoje (allowlist de hosts, só porta padrão);
 *   - `relogio` e `ids`: substituíveis no teste, para a bancada de paridade
 *     comparar os dois lados no mesmo instante.
 */
import type { Pool } from 'pg'

export type ModelApi = {
  findMany: (filter?: Record<string, unknown>) => Promise<unknown[]>
  findById: (id: string) => Promise<unknown | null>
  create: (data: Record<string, unknown>) => Promise<unknown>
  update: (id: string, data: Record<string, unknown>) => Promise<unknown>
  delete: (id: string) => Promise<{ ok: true }>
}

export type Notificacao = {
  userId?: string
  title?: string
  body?: string
  severity?: string
  href?: string | null
  sourceApp?: string | null
}

export type Plataforma = {
  /** Models do app na plataforma, pelos nomes curtos de hoje (Profile, Sessao, Ticket…). */
  models: Record<string, ModelApi>
  secrets: { get: (nome: string) => Promise<string | null> }
  notify: (n: Notificacao) => Promise<unknown>
  /** Lê o conteúdo de um anexo guardado em disco (`arquivo:<chave>`) como data-URI. */
  lerArquivo: (ref: string) => Promise<string | null>
  /** Grava um data-URI em disco e devolve a referência `arquivo:<chave>`. */
  gravarArquivo: (dataUri: string) => Promise<string>
}

export type FetchInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  responseType?: 'text' | 'base64'
}
export type FetchResposta = { status: number; headers: Record<string, string>; body: string; truncated?: boolean }
export type Rede = { fetch: (url: string, init?: FetchInit) => Promise<FetchResposta> }

export type Relogio = { agora: () => number }

export type Requisicao = {
  method: string
  params: Record<string, string>
  query: Record<string, unknown>
  body: unknown
  rawBody: string | null
  files: Array<{ field: string; filename: string; contentType: string; size: number; data?: string }> | null
  filesTruncated: boolean
  headers: Record<string, string>
  /** O `ctx.user` que a API montou: `{ id, email, roles }`, `{ type: 'apiKey', … }`, `{ type: 'webhook', … }`. */
  user: unknown
}

export type Contexto = Requisicao & {
  app: { id: string; slug: string; name: string }
  db: Pool
  plat: Plataforma
  rede: Rede
  relogio: Relogio
  /** Prova de que a chamada veio do agendador do próprio serviço (nunca vem de fora). */
  agendadorInterno?: boolean
  log: { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void }
}

export type Resposta = { status: number; body: unknown; headers?: Record<string, string> }

export function ok(data: unknown, status = 200): Resposta {
  return { status, body: { success: true, data } }
}

export function falha(status: number, error: string, extra?: Record<string, unknown>): Resposta {
  return { status, body: { success: false, error, ...(extra ?? {}) } }
}

export function resposta(status: number, body: unknown): Resposta {
  return { status, body }
}

/** `new Date(relogio.agora()).toISOString()` — o `nowIso()` dos handlers. */
export function agoraIso(ctx: Pick<Contexto, 'relogio'>): string {
  return new Date(ctx.relogio.agora()).toISOString()
}

/** O `uid(prefixo)` dos handlers: prefixo, instante em base 36 e 6 caracteres aleatórios. */
export function uid(ctx: Pick<Contexto, 'relogio'>, prefixo?: string): string {
  return (prefixo || 'id') + '_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 8)
}
