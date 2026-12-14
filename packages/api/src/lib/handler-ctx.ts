import type { ModelApi } from './models.js'
import type { ResultadoTroca } from './change-password.js'
import type { ResultadoRecuperacao } from './recuperacao-senha.js'

export type HandlerFilePart = {
  field: string
  filename: string
  contentType: string
  size: number
  data?: string
}

export type HandlerApp = { id: string; slug: string; name: string }

export type HandlerCtx = {
  method: string
  params: Record<string, string>
  query: Record<string, unknown>
  body: unknown
  rawBody: string | null
  files: HandlerFilePart[] | null
  filesTruncated: boolean
  headers: Record<string, string>
  user: unknown
  app: HandlerApp
  models: Record<string, ModelApi>
  secrets: { get: (name: string) => Promise<string | null> }
  users: {
    findByEmail: (email: string) => Promise<{
      id: string
      email: string
      name: string | null
      status: string
    } | null>
    /** Recusa (`not allowed`) quando o alvo está fora do alcance de quem pede; ver `podeAgirSobre`. */
    setPassword: (userId: string, password: string) => Promise<{ success: true }>
    /** Quem pede pode redefinir a senha ou o telefone desta pessoa? Só pessoa com JWT. */
    podeAgirSobre: (alvoId: string) => Promise<boolean>
    /** Telefone: o próprio só para admin global; o de outra pessoa segue `podeAgirSobre`. */
    podeGravarTelefone: (alvoId: string) => Promise<boolean>
    /** A pessoa (id da plataforma) é admin global? Não-string conta como sim; erro de leitura lança. */
    ehAdminGlobal: (userId: string) => Promise<boolean>
    /** Pessoas ativas com acesso a ESTE app (membership e dono): `{ id, name }`. Só com pessoa; lança com chave de API. */
    membrosDoApp: () => Promise<{ id: string; name: string }[]>
    /** Troca a senha do PRÓPRIO usuário: confere a atual, limita tentativas, grava e encerra os tokens de renovação. */
    changeOwnPassword: (input: {
      userId: string
      current: string
      next: string
      keepRefreshToken?: string
    }) => Promise<ResultadoTroca>
    /** Só no portal-suporte. `null`: sem conta ativa ou teto de pedidos. */
    pedirCodigo: (input: { email: string }) => Promise<{ userId: string; codigo: string } | null>
    /** Só no portal-suporte. Recusa é retorno; exceção é falha. */
    redefinirComCodigo: (input: {
      email: string
      codigo: string
      senha: string
    }) => Promise<ResultadoRecuperacao>
  }
  fetch: (url: string, init?: Record<string, unknown>) => Promise<unknown>
  notify: (payload: {
    userId?: string
    title?: string
    body?: string
    severity?: string
    href?: string | null
    sourceApp?: string | null
  }) => Promise<unknown>
  /** Cryptographic random bytes from the host (`node:crypto`), as lowercase hex. */
  randomBytes: (n: number) => string
  /** Cryptographic UUID v4 from the host (`node:crypto`). */
  randomUUID: () => string
  reply: {
    status: (code: number) => { send: (value: unknown) => { status: number; body: unknown } }
    send: (value: unknown) => { status: number; body: unknown }
    header?: (nome: string, valor: string) => unknown
    redirect?: (destino: string, codigo?: number) => unknown
  }
}

export type HandlerResult = { status: number; body: unknown; headers?: Record<string, string> }

export type AppRouteHandler = (ctx: HandlerCtx) => Promise<HandlerResult | unknown>

export type StaticRoute = {
  method: string
  path: string
  authMode: string
  webhookSecretName?: string | null
  requiredPermissions: string[]
  handler: AppRouteHandler
  module?: string
  source?: string
}
