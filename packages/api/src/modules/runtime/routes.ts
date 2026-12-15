import type { FastifyPluginAsync } from 'fastify'
import {
  canAccessApp,
  forbidden,
  requireActor,
  unauthorized,
  userHasPermission,
} from '../../lib/auth.js'
import { modelsDoApp } from '../../lib/models-cache.js'
import { BODY_LIMIT_BYTES, requestHeadersForSandbox } from '../../plugins/raw-body.js'
import { extractWebhookToken, verifyWebhookSecret } from '../../lib/webhook-auth.js'
import { isMultipartRequest, parseRuntimeMultipart } from '../../lib/multipart-runtime.js'
import { getAppRoutes } from '../../lib/static-registry.js'
import { matchStaticRoute, type MatchedStatic } from '../../lib/route-matcher.js'
import { buildHandlerCtx } from '../../lib/build-handler-ctx.js'
import { resolveStorageSlug } from '../../lib/app-slugs.js'
import { enderecoDaChamada, limiteDaRotaPublica, muitasTentativas } from '../../lib/limite-de-chamadas.js'
import { configDoRepasse, ehRotaDoServico, repassar } from '../../lib/repasse-whatsapp.js'

/**
 * Code-first runtime: handlers live in packages/api/src/apps/<slug>.
 * Sandbox / DB controllerCode execution has been removed.
 */
export const runtimeRoutes: FastifyPluginAsync = async (app) => {
  // Anexo em base64 no JSON: só aqui o corpo pode passar de 1 MiB.
  app.all('/:appSlug/*', { bodyLimit: BODY_LIMIT_BYTES }, async (request, reply) => {
    const { appSlug: requestSlug } = request.params as { appSlug: string; '*': string }
    const restPath = '/' + ((request.params as { '*': string })['*'] ?? '').replace(/^\/+/, '')
    const storageSlug = resolveStorageSlug(requestSlug)

    const found = await app.prisma.app.findUnique({ where: { slug: storageSlug } })
    if (!found || found.status !== 'active') {
      return reply.status(404).send({ error: 'App not found' })
    }

    const method = request.method.toUpperCase()

    // Match static handlers registered under the public request slug (e.g. portal-horas)
    // and also under the storage slug for backwards compatibility.
    const routePool = [
      ...getAppRoutes(requestSlug),
      ...(requestSlug !== storageSlug ? getAppRoutes(storageSlug) : []),
    ]
    const matched: MatchedStatic | null = matchStaticRoute(routePool, method, restPath)

    if (!matched) {
      return reply.status(404).send({
        error: 'No static route matched',
        method,
        path: restPath,
        hint: 'Add or regenerate handlers under packages/api/src/apps/:slug (npm run codegen:routes)',
      })
    }

    // Rotas abertas (webhook_secret): limite por endereço antes do corpo e do segredo.
    if (matched.route.authMode === 'webhook_secret') {
      const limite = limiteDaRotaPublica(found.slug, method, matched.route.path)
      if (limite) {
        const reserva = limite.reservar(enderecoDaChamada(request))
        if (!reserva.ok) return muitasTentativas(reply, reserva.esperarS)
      }
    }

    let body: unknown = request.body
    let rawBody: string | null = request.rawBody ?? null
    let files: Array<{
      field: string
      filename: string
      contentType: string
      size: number
      data?: string
    }> | null = null
    let filesTruncated = false

    if (isMultipartRequest(request)) {
      const parsed = await parseRuntimeMultipart(request)
      body = parsed.body
      rawBody = null
      files = parsed.files
      filesTruncated = parsed.filesTruncated
    }

    const authMode = matched.route.authMode || 'actor'
    let userInfo: unknown

    if (authMode === 'webhook_secret') {
      const secretName = matched.route.webhookSecretName
      if (!secretName) {
        return reply.status(503).send({
          error: 'Route authMode=webhook_secret requires webhookSecretName',
        })
      }
      const provided = extractWebhookToken(
        request.query as Record<string, unknown>,
        body,
      )
      const check = await verifyWebhookSecret({
        prisma: app.prisma,
        appId: found.id,
        secretName,
        providedToken: provided,
      })
      if (!check.ok) {
        return unauthorized(reply, check.reason)
      }
      userInfo = { type: 'webhook', appSlug: requestSlug, secretName }
    } else {
      const actor = await requireActor(request, reply, app.prisma)
      if (!actor) return
      if (!canAccessApp(actor, found)) {
        return forbidden(reply, 'API key or user cannot access this app')
      }
      for (const perm of matched.route.requiredPermissions) {
        if (actor.type === 'user') {
          if (!userHasPermission(actor, perm) && !actor.roles.includes('admin')) {
            return forbidden(reply, `Missing permission: ${perm}`)
          }
        }
      }
      userInfo =
        actor.type === 'user'
          ? { id: actor.user.id, email: actor.user.email, roles: actor.roles }
          : { type: 'apiKey', appSlug: actor.appSlug, scopes: actor.scopes }
    }

    const headers = requestHeadersForSandbox(request)

    // WhatsApp Service (desligado sem WA_SERVICO=1): a rota já casada e
    // autenticada aqui é executada lá. Rota que o serviço não tem segue abaixo.
    const repasse = configDoRepasse()
    if (repasse && ehRotaDoServico(storageSlug, matched.route.path)) {
      const r = await repassar(repasse, {
        method,
        caminhoDaRota: matched.route.path,
        params: matched.params,
        query: request.query as Record<string, unknown>,
        body,
        rawBody,
        files,
        filesTruncated,
        headers,
        user: userInfo,
      })
      if (r.tipo === 'resposta') {
        for (const [nome, valor] of Object.entries(r.headers)) reply.header(nome, valor)
        return reply.status(r.status).send(r.body)
      }
      if (r.tipo === 'falhou') {
        request.log.error({ motivo: r.motivo, rota: matched.route.path }, '[whatsapp-service] repasse falhou')
        return reply.status(502).send({ success: false, error: 'Serviço do WhatsApp indisponível' })
      }
    }

    // Model storage still uses the DB/storage slug (time-management-*), not the public alias.
    const models = await modelsDoApp(app.prisma, found.id, storageSlug)
    const ctx = await buildHandlerCtx({
      method,
      params: matched.params,
      query: request.query as Record<string, unknown>,
      body,
      rawBody,
      files,
      filesTruncated,
      headers,
      user: userInfo,
      app: { id: found.id, slug: requestSlug, name: found.name },
      models,
      prisma: app.prisma,
    })

    try {
      const result = await matched.route.handler(ctx)
      if (result && typeof result === 'object' && 'body' in (result as object)) {
        const r = result as { status?: number; body: unknown; headers?: Record<string, string> }
        for (const [nome, valor] of Object.entries(r.headers ?? {})) reply.header(nome, valor)
        return reply.status(r.status || 200).send(r.body)
      }
      return reply.status(200).send(result == null ? null : result)
    } catch (err) {
      const message = (err as Error).message || String(err)
      return reply.status(500).send({ error: `Controller runtime error: ${message}` })
    }
  })
}
