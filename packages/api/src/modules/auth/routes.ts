import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import {
  emitirRefreshDoLogin,
  hashPassword,
  issueRefreshToken,
  rotateRefreshToken,
  seloDaSenha,
  signAccessToken,
  verifyPassword,
} from '../../lib/crypto.js'
import {
  forbidden,
  loadUserPermissions,
  podeAdministrarApp,
  RECUSA_ADMINISTRAR_APP,
  requireActor,
  unauthorized,
} from '../../lib/auth.js'
import { canonicalEmail } from '../../lib/email-aliases.js'
import {
  LOGIN_POR_EMAIL,
  LOGIN_POR_ENDERECO,
  REFRESH_POR_ENDERECO,
  REGISTRO_POR_ENDERECO,
  enderecoDaChamada,
  muitasTentativas,
} from '../../lib/limite-de-chamadas.js'
import { resolveStorageSlug } from '../../lib/app-slugs.js'

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).optional(),
  /** App em nome do qual um admin cria a conta (caminho com credencial). */
  appSlug: z.string().min(1).optional(),
})

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
})

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/register', async (request, reply) => {
    // Sem credencial, o cadastro é limitado por endereço. Com credencial, o cadastro é
    // feito por quem administra o app. Vale a PRESENÇA da credencial, não a validade:
    // credencial inválida ou vencida recusa aqui e nunca segue pelo caminho sem
    // credencial, que devolve os tokens da conta nova.
    const comCredencial = Boolean(request.headers.authorization || request.headers['x-api-key'])
    if (!comCredencial) {
      const reserva = REGISTRO_POR_ENDERECO.reservar(enderecoDaChamada(request))
      if (!reserva.ok) return muitasTentativas(reply, reserva.esperarS)
    }
    const actor = comCredencial ? await requireActor(request, reply, app.prisma) : null
    if (comCredencial && !actor) return

    const parsed = registerSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid body', details: parsed.error.flatten() })
    }

    const { email, password, name, appSlug } = parsed.data

    if (actor) {
      if (!appSlug) {
        return reply.status(400).send({ error: 'appSlug é obrigatório para criar conta como admin do app' })
      }
      const alvo = await app.prisma.app.findUnique({ where: { slug: resolveStorageSlug(appSlug) } })
      if (!alvo) {
        return reply.status(404).send({ error: 'App not found' })
      }
      if (!(await podeAdministrarApp(actor, alvo, app.prisma))) {
        return forbidden(reply, RECUSA_ADMINISTRAR_APP)
      }
    }
    const existing = await app.prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    if (existing) {
      return reply.status(409).send({ error: 'Email already registered' })
    }

    // Conta nova nasce `user`, que não tem permissão nenhuma na plataforma. O
    // acesso a cada app vem da membership e do Profile dele, não deste papel.
    const papelInicial = await app.prisma.role.findUnique({ where: { name: 'user' } })
    if (!papelInicial) {
      return reply.status(500).send({ error: 'Roles not seeded' })
    }

    const user = await app.prisma.user.create({
      data: {
        email: email.toLowerCase(),
        name: name ?? null,
        passwordHash: await hashPassword(password),
        roles: { create: [{ roleId: papelInicial.id }] },
      },
    })

    // Quem criou foi o admin: ele recebe só a conta, nunca os tokens dela.
    if (actor) {
      return reply.status(201).send({ user: { id: user.id, email: user.email, name: user.name } })
    }

    const token = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(user.passwordHash) })
    const refreshToken = await issueRefreshToken(app.prisma, user.id)
    const { roles, permissions } = await loadUserPermissions(app.prisma, user.id)

    return reply.status(201).send({
      token,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name, roles, permissions },
    })
  })

  app.post('/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid body', details: parsed.error.flatten() })
    }

    const loginEmail = parsed.data.email.trim().toLowerCase()
    // Conta só as falhas: a tentativa reserva ao entrar (antes do banco e do bcrypt) e o
    // acerto devolve a reserva do endereço e zera a do e-mail.
    const porEndereco = LOGIN_POR_ENDERECO.reservar(enderecoDaChamada(request))
    if (!porEndereco.ok) return muitasTentativas(reply, porEndereco.esperarS)
    const porEmail = LOGIN_POR_EMAIL.reservar(loginEmail)
    if (!porEmail.ok) {
      porEndereco.devolver()
      return muitasTentativas(reply, porEmail.esperarS)
    }
    const resolvedEmail = canonicalEmail(loginEmail)
    const user =
      (await app.prisma.user.findUnique({ where: { email: resolvedEmail } })) ??
      (resolvedEmail !== loginEmail
        ? await app.prisma.user.findUnique({ where: { email: loginEmail } })
        : null)
    if (!user || user.status !== 'active') {
      return unauthorized(reply, 'Invalid credentials')
    }

    const ok = await verifyPassword(parsed.data.password, user.passwordHash)
    if (!ok) {
      return unauthorized(reply, 'Invalid credentials')
    }

    porEndereco.devolver()
    LOGIN_POR_EMAIL.zerar(loginEmail)

    // A senha conferida acima tem de ser a que está gravada quando o refresh nasce.
    const refreshToken = await emitirRefreshDoLogin(app.prisma, user.id, user.passwordHash)
    if (!refreshToken) {
      return unauthorized(reply, 'Invalid credentials')
    }
    // O selo sai do hash que foi conferido (o mesmo que emitirRefreshDoLogin conferiu sob a trava).
    const token = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(user.passwordHash) })
    const { roles, permissions } = await loadUserPermissions(app.prisma, user.id)
    const memberships = await app.prisma.appMembership.findMany({
      where: { userId: user.id },
      select: {
        role: true,
        app: { select: { slug: true, name: true } },
      },
    })

    return {
      token,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name, roles, permissions },
      memberships,
    }
  })

  app.post('/refresh', async (request, reply) => {
    const reserva = REFRESH_POR_ENDERECO.reservar(enderecoDaChamada(request))
    if (!reserva.ok) return muitasTentativas(reply, reserva.esperarS)
    const parsed = refreshSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid body', details: parsed.error.flatten() })
    }

    const rotated = await rotateRefreshToken(app.prisma, parsed.data.refreshToken)
    if (!rotated) {
      return unauthorized(reply, 'Invalid or expired refresh token')
    }

    return {
      token: rotated.accessToken,
      refreshToken: rotated.refreshToken,
    }
  })

  app.get('/me', async (request, reply) => {
    const actor = await requireActor(request, reply, app.prisma)
    if (!actor) return

    if (actor.type === 'apiKey') {
      if (!actor.scopes.includes('system:auth') && !actor.scopes.some((s) => s.startsWith('app:'))) {
        return unauthorized(reply)
      }
      return {
        type: 'apiKey',
        appId: actor.appId,
        appSlug: actor.appSlug,
        scopes: actor.scopes,
      }
    }

    return {
      type: 'user',
      user: {
        id: actor.user.id,
        email: actor.user.email,
        name: actor.user.name,
        roles: actor.roles,
        permissions: actor.permissions,
      },
      memberships: await app.prisma.appMembership.findMany({
        where: { userId: actor.user.id },
        select: {
          role: true,
          app: { select: { slug: true, name: true } },
        },
      }),
    }
  })
}
