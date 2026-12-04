/**
 * POST /equipe/membro/:id/senha — o admin do CRM redefine a senha de um membro.
 *
 * Só o admin do CRM (ROTAS_SO_ADMIN) e só com o login da pessoa; chave de app é
 * recusada pela guarda do CRM. `:id` é a conta (users.id). Quem alcança quem é
 * decidido pela plataforma em ctx.users.setPassword. Nada é gravado no app, e a
 * senha não vai para log.
 */
import type { HandlerCtx, StaticRoute } from '../../lib/handler-ctx.js'

const MIN_CARACTERES = 8
const MAX_BYTES = 72

function idDaPessoa(ctx: HandlerCtx): string | null {
  const u = ctx.user as { id?: unknown; type?: unknown } | null | undefined
  if (!u || typeof u !== 'object' || 'type' in u) return null
  return typeof u.id === 'string' && u.id.length > 0 ? u.id : null
}

export async function redefinirSenhaDoMembro(ctx: HandlerCtx) {
  if (!idDaPessoa(ctx)) {
    return ctx.reply.status(401).send({ success: false, error: 'Entre novamente para redefinir senha' })
  }
  const corpo = ctx.body && typeof ctx.body === 'object' ? (ctx.body as Record<string, unknown>) : {}
  const senha = corpo.senha
  if (typeof senha !== 'string' || senha.length < MIN_CARACTERES || Buffer.byteLength(senha, 'utf8') > MAX_BYTES) {
    return ctx.reply.status(400).send({ success: false, error: 'A senha precisa ter de 8 a 72 caracteres' })
  }
  const alvo = String(ctx.params?.id ?? '').trim()
  if (!alvo) return ctx.reply.status(400).send({ success: false, error: 'Pessoa não informada' })
  try {
    await ctx.users.setPassword(alvo, senha)
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (msg.includes('not allowed')) {
      return ctx.reply.status(403).send({ success: false, error: 'Esta pessoa usa outro sistema; peça a um administrador geral.' })
    }
    if (msg.includes('user not found')) {
      return ctx.reply.status(404).send({ success: false, error: 'Pessoa não encontrada' })
    }
    return ctx.reply.status(502).send({ success: false, error: 'Não foi possível redefinir a senha agora' })
  }
  return ctx.reply.send({ success: true })
}

export const rotasDaSenhaDaEquipe: StaticRoute[] = [
  {
    module: 'crm-senha-equipe',
    method: 'POST',
    path: '/equipe/membro/:id/senha',
    authMode: 'actor',
    webhookSecretName: null,
    requiredPermissions: [],
    handler: redefinirSenhaDoMembro,
  },
]
