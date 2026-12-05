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

/**
 * Rotas que gravam ficha (Profile, onde mora o papel). Ficha de administrador
 * geral só é alterada por ele mesmo ou por outro administrador geral.
 * A 46 e a 51 conferem o admin no próprio handler; aqui ganham também o soAdmin,
 * para a guarda da ficha rodar só depois dele.
 */
export const ROTAS_FICHA: ReadonlyArray<readonly [string, string]> = [
  ['PATCH', '/equipe/membro/:id'],
  ['POST', '/equipe/membro'],
  ['POST', '/Profile'],
  ['PATCH', '/Profile/:id'],
  ['PUT', '/Profile/:id'],
  ['DELETE', '/Profile/:id'],
]

const chave = (metodo: string, caminho: string) => `${metodo.toUpperCase()} ${caminho}`
const SO_GESTOR = new Set(ROTAS_SO_GESTOR.map(([m, p]) => chave(m, p)))
const SO_ADMIN = new Set(ROTAS_SO_ADMIN.map(([m, p]) => chave(m, p)))
const FICHA = new Set(ROTAS_FICHA.map(([m, p]) => chave(m, p)))
/** Rotas em que o corpo inteiro é gravado por cima da ficha: o `id` do corpo não pode trocar o dono. */
const GRAVA_CORPO_NA_FICHA = new Set([chave('PATCH', '/Profile/:id'), chave('PUT', '/Profile/:id')])
/** Rotas em que o `id` do corpo diz qual ficha é criada ou alterada. */
const FICHA_PELO_CORPO = new Set([
  chave('POST', '/equipe/membro'),
  chave('POST', '/Profile'),
  chave('PATCH', '/Profile/:id'),
  chave('PUT', '/Profile/:id'),
])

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

const textoNaoVazio = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)

/**
 * Ficha de administrador geral: só ele mesmo ou outro administrador geral.
 * Decide por TODOS os ids que a gravação alcança: o `:id`, o `id` do corpo e o
 * `data.id` das linhas que esses dois carregam (a camada acha a linha pela chave
 * antes do `data.id`). Nos PATCH/PUT genéricos, o `id` do corpo não muda o dono.
 */
export function fichaDeAdminGlobal(rota: string, handler: AppRouteHandler): AppRouteHandler {
  return async (ctx) => {
    const uid = idDaPessoa(ctx)
    if (!uid) return ctx.reply.status(401).send({ error: 'Auth necessaria' })
    const corpo = ctx.body && typeof ctx.body === 'object' ? (ctx.body as Record<string, unknown>) : {}
    const Profile = ctx.models.Profile
    const ehAdminGlobal = ctx.users?.ehAdminGlobal
    if (!Profile || typeof ehAdminGlobal !== 'function') {
      return ctx.reply.status(503).send({ error: 'Não foi possível conferir a ficha. Tente de novo.' })
    }
    const ids = new Set<string>()
    try {
      const peloCaminho = textoNaoVazio((ctx.params as Record<string, unknown> | undefined)?.id)
      if (peloCaminho) {
        ids.add(peloCaminho)
        const linha = (await Profile.findById(peloCaminho)) as { id?: unknown } | null
        const dono = textoNaoVazio(linha?.id)
        if (dono) ids.add(dono)
        if (linha && GRAVA_CORPO_NA_FICHA.has(rota) && corpo.id !== undefined && corpo.id !== dono) {
          return ctx.reply.status(400).send({ error: 'A ficha não muda de dono.' })
        }
      }
      const peloCorpo = FICHA_PELO_CORPO.has(rota) ? textoNaoVazio(corpo.id) : null
      if (peloCorpo) {
        ids.add(peloCorpo)
        const linha = (await Profile.findById(peloCorpo)) as { id?: unknown } | null
        const dono = textoNaoVazio(linha?.id)
        if (dono) ids.add(dono)
      }
      ids.delete(uid)
      if (ids.size > 0 && !(await ehAdminGlobal(uid))) {
        for (const id of ids) {
          if (await ehAdminGlobal(id)) {
            return ctx.reply.status(403).send({ error: 'Só um administrador geral altera a ficha de outro administrador geral.' })
          }
        }
      }
    } catch {
      return ctx.reply.status(503).send({ error: 'Não foi possível conferir a ficha. Tente de novo.' })
    }
    return handler(ctx)
  }
}

export function aplicarGuardasDePermissao(rotas: StaticRoute[]): StaticRoute[] {
  return rotas.map((r) => {
    if (METODOS_DE_LEITURA.has(r.method.toUpperCase())) return r
    const rota = chave(r.method, r.path)
    let handler = r.handler
    // A guarda da ficha fica por dentro do soAdmin: quem não é admin recebe a recusa de sempre.
    if (FICHA.has(rota)) handler = fichaDeAdminGlobal(rota, handler)
    if (SO_GESTOR.has(rota)) handler = soGestor(handler)
    if (SO_ADMIN.has(rota) || FICHA.has(rota)) handler = soAdmin(handler)
    handler = semGravacaoPorChave(handler)
    return { ...r, handler }
  })
}
