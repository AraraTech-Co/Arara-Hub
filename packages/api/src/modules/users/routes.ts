import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { hashPassword, seloDaSenha, signAccessToken } from '../../lib/crypto.js'
import { gravarSenha, TX_SENHA } from '../../lib/gravar-senha.js'
import { forbidden, requireActor } from '../../lib/auth.js'

const setPasswordSchema = z.object({
  password: z.string().min(8),
})

/**
 * Platform users (shared). Password updates for Arara accounts.
 * - API key (any scope): always refused. A key carries no person; app handlers use ctx.users.setPassword.
 * - JWT: the authenticated user changes their own password; a platform admin changes any.
 * Os JWT emitidos antes deixam de valer (selo da senha) e as sessões do portal da conta caem;
 * quem troca a própria senha recebe um JWT novo.
 */
export const userRoutes: FastifyPluginAsync = async (app) => {
  app.post('/:id/password', async (request, reply) => {
    const actor = await requireActor(request, reply, app.prisma)
    if (!actor) return

    // Antes de ler corpo e conta: chave não troca senha nem descobre quais ids existem.
    if (actor.type !== 'user') {
      return forbidden(reply, 'API keys cannot set passwords')
    }

    const { id } = request.params as { id: string }
    const parsed = setPasswordSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid body',
        details: parsed.error.flatten(),
        hint: 'password must be a string with at least 8 characters',
      })
    }

    const isSelf = actor.user.id === id
    const isPlatformAdmin = actor.roles.includes('admin') || actor.roles.includes('master')
    if (!isSelf && !isPlatformAdmin) {
      return forbidden(reply, 'Users may only change their own password')
    }

    const user = await app.prisma.user.findUnique({ where: { id } })
    if (!user) {
      return reply.status(404).send({ error: 'User not found' })
    }

    const passwordHash = await hashPassword(parsed.data.password)
    await app.prisma.$transaction(
      (tx) => gravarSenha(tx, id, passwordHash, { encerrarSessoesDoPortal: true }),
      TX_SENHA,
    )

    if (isSelf) {
      const token = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(passwordHash) })
      return { success: true, token }
    }
    return { success: true }
  })
}
