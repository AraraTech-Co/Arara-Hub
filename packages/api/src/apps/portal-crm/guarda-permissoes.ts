/**
 * Permissões do CRM aprovadas pelo André em 24/11:
 * 1. Chave de app não grava: rota que não é GET recusa quem chama por chave.
 *    Webhook (ex.: formulário do site) não é chave e segue gravando.
 * 2. Algumas ações são só do gestor (perfil gerente ou admin).
 * 3. Gravar perfil (onde mora o papel) é só do admin do CRM.
 * Fica fora do routes.generated.ts para valer mesmo se as rotas forem regeradas.
 */
import type { AppRouteHandler, HandlerCtx, StaticRoute } from '../../lib/handler-ctx.js'

const METODOS_DE_LEITURA = new Set(['GET', 'HEAD', 'OPTIONS'])
const PAPEIS_DE_GESTOR = new Set(['gerente', 'admin'])
const PAPEIS_DE_ADMIN = new Set(['admin'])

/** Rotas que só o gestor pode chamar (método + caminho, como registrados). */
export const ROTAS_SO_GESTOR: ReadonlyArray<readonly [string, string]> = [
  ['DELETE', '/Client/:id'],
  ['DELETE', '/Deal/:id'],
  ['PATCH', '/Client/:id'],
  ['PUT', '/Client/:id'],
  ['POST', '/stages'],
  ['PATCH', '/stages/:id'],
  ['POST', '/Stage'],
  ['PATCH', '/Stage/:id'],
  ['PUT', '/Stage/:id'],
  ['DELETE', '/Stage/:id'],
  ['POST', '/termo/reset'],
  ['POST', '/termo/publish'],
  // Usuários, equipes, metas e configurações: só o gestor (aprovado em 24/11).
  ['POST', '/User'],
  ['PATCH', '/User/:id'],
  ['PUT', '/User/:id'],
  ['DELETE', '/User/:id'],
  ['POST', '/Team'],
  ['PATCH', '/Team/:id'],
  ['PUT', '/Team/:id'],
  ['DELETE', '/Team/:id'],
  ['POST', '/Goal'],
  ['PATCH', '/Goal/:id'],
  ['PUT', '/Goal/:id'],
  ['DELETE', '/Goal/:id'],
  ['POST', '/AppConfig'],
  ['PATCH', '/AppConfig/:id'],
  ['PUT', '/AppConfig/:id'],
  ['DELETE', '/AppConfig/:id'],
  ['POST', '/goals'],
]

/** O papel mora no perfil: gravar perfil é só do admin do CRM, como em /equipe/membro. */
export const ROTAS_SO_ADMIN: ReadonlyArray<readonly [string, string]> = [
  ['POST', '/Profile'],
  ['PATCH', '/Profile/:id'],
  ['PUT', '/Profile/:id'],
  ['DELETE', '/Profile/:id'],
  // Redefinir a senha de um membro da equipe (0b).
  ['POST', '/equipe/membro/:id/senha'],
]

const chave = (metodo: string, caminho: string) => `${metodo.toUpperCase()} ${caminho}`
const SO_GESTOR = new Set(ROTAS_SO_GESTOR.map(([m, p]) => chave(m, p)))
const SO_ADMIN = new Set(ROTAS_SO_ADMIN.map(([m, p]) => chave(m, p)))

function ehChaveDeApp(ctx: HandlerCtx): boolean {
  const u = ctx.user as { type?: unknown } | null | undefined
  return !!u && u.type === 'apiKey'
}

function idDaPessoa(ctx: HandlerCtx): string | null {
  const u = ctx.user as { id?: unknown } | null | undefined
  return u && typeof u.id === 'string' && u.id.length > 0 ? u.id : null
}

export function semGravacaoPorChave(handler: AppRouteHandler): AppRouteHandler {
  return async (ctx) => {
    if (ehChaveDeApp(ctx)) {
      return ctx.reply.status(403).send({ error: 'O CRM não aceita gravação por chave de app. Entre com o login da pessoa.' })
    }
    return handler(ctx)
  }
}

function soPapeis(papeis: ReadonlySet<string>, recusa: string, handler: AppRouteHandler): AppRouteHandler {
  return async (ctx) => {
    const uid = idDaPessoa(ctx)
    if (!uid) return ctx.reply.status(401).send({ error: 'Auth necessaria' })
    const Profile = ctx.models.Profile
    let perfil: unknown
    try {
      perfil = Profile ? await Profile.findById(uid) : null
    } catch {
      return ctx.reply.status(503).send({ error: 'Não foi possível conferir o perfil. Tente de novo.' })
    }
    const papel = (perfil as { role?: unknown } | null)?.role
    if (!papeis.has(papel as string)) {
      return ctx.reply.status(403).send({ error: recusa })
    }
    return handler(ctx)
  }
}

export function soGestor(handler: AppRouteHandler): AppRouteHandler {
  return soPapeis(PAPEIS_DE_GESTOR, 'Só o gestor pode fazer isso.', handler)
}

export function soAdmin(handler: AppRouteHandler): AppRouteHandler {
  return soPapeis(PAPEIS_DE_ADMIN, 'Só o admin do CRM pode fazer isso.', handler)
}

export function aplicarGuardasDePermissao(rotas: StaticRoute[]): StaticRoute[] {
  return rotas.map((r) => {
    if (METODOS_DE_LEITURA.has(r.method.toUpperCase())) return r
    let handler = r.handler
    if (SO_GESTOR.has(chave(r.method, r.path))) handler = soGestor(handler)
    if (SO_ADMIN.has(chave(r.method, r.path))) handler = soAdmin(handler)
    handler = semGravacaoPorChave(handler)
    return { ...r, handler }
  })
}
