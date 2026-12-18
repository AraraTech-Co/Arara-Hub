/**
 * Contas de WhatsApp e equipe: 490o GET /whatsapp/contas, 438 GET
 * /whatsapp/agents, 455 GET /whatsapp/presence e 486 POST /whatsapp/presence.
 *
 * Perfis continuam na plataforma (`ctx.plat.models.Profile`); contas e o
 * perfil de atendente (`WaAgentProfiles` → `agentes`) moram no banco novo.
 */
import { T } from '../db/esquema.js'
import { agoraIso, falha, ok, uid, type Contexto } from '../nucleo/contexto.js'
import { RANK, canonico, podeVerConta, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { indexarPorId } from '../conversas/util.js'
import { PADRAO, SO_DESATIVADO, atualizarOuLancar } from './_comum.js'

type Obj = Record<string, any>

/** `userId(ctx) || _sessaoDoPortal(ctx)` de 455/486. */
async function eu(ctx: Contexto): Promise<string | null> {
  const u = (ctx.user || {}) as Obj
  return u.id || u.userId || (await sessaoDoPortal(ctx))
}

/** O perfil de atendente da pessoa: o PRIMEIRO na ordem do findMany de hoje (mais nova gravação primeiro). */
async function meuPerfilDeAtendente(ctx: Contexto, me: string): Promise<Obj | undefined> {
  const todos = await T.agentes.buscar(ctx.db)
  return todos.find((a) => (a.profile_id || a.profileId) === me)
}

export const rotasDeEquipe: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/contas', marca: '490o whatsapp GET /whatsapp/contas (',
    guardas: SO_DESATIVADO,
    async executar(ctx) {
      const u = (ctx.user || {}) as Obj
      const quem = (ctx.user && (u.id || u.userId)) || (await sessaoDoPortal(ctx))
      if (!quem) return falha(401, 'Requer sessão de usuário')
      let perfil: Obj | null = null
      try { perfil = (await ctx.plat.models.Profile.findById(String(quem))) as Obj | null } catch { /* sem perfil */ }
      if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.support) {
        return falha(403, 'Acesso restrito à equipe de atendimento')
      }
      let contas: Obj[] = []
      try { contas = await T.contas.buscar(ctx.db, { ativa: true }) } catch { contas = [] }
      const visiveis: Array<{ id: string; nome: string; setor: unknown }> = []
      for (const c0 of contas) {
        const c = c0 || {}
        if (c.ativa === false) continue
        const id = String(c.id || '')
        if (!id) continue
        if (!podeVerConta(perfil, id)) continue
        // O número NÃO vai para a tela: a aba precisa de nome.
        visiveis.push({ id, nome: String(c.nome || id), setor: c.setor || null })
      }
      visiveis.sort((a, b) => String(a.nome).localeCompare(String(b.nome)))
      return ok(visiveis)
    },
  },
  {
    metodo: 'GET', caminho: '/whatsapp/agents', marca: '438 whatsapp GET /whatsapp/agents (',
    guardas: PADRAO,
    async executar(ctx) {
      const profiles = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findMany({})) as Obj[]) : []
      const agents = indexarPorId(await T.agentes.buscar(ctx.db))
      // A equipe, de `support` para cima (apelidos inclusive).
      const staff = profiles
        .filter((p) => (RANK[canonico(p.role || p.role_title)] || 0) >= RANK.support)
        .map((p) => {
          let ap: Obj | null = null
          for (const k of Object.keys(agents)) {
            const a = agents[k]
            if ((a.profile_id || a.profileId) === p.id) { ap = a; break }
          }
          return { id: p.id, name: p.full_name || p.fullName || p.name || p.email || 'Agente', online: ap ? !!ap.online : false }
        })
      return ok(staff)
    },
  },
  {
    metodo: 'GET', caminho: '/whatsapp/presence', marca: '455 whatsapp GET /whatsapp/presence (',
    guardas: PADRAO,
    async executar(ctx) {
      const me = await eu(ctx)
      if (!me) return ok({ online: false, som: true })
      const mine = await meuPerfilDeAtendente(ctx, me)
      // `som`: preferência do aviso sonoro que segue o usuário. Ausente = ligado.
      return ok({ online: !!(mine && mine.online), som: !(mine && mine.som_ligado === false) })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/presence', marca: '486 whatsapp POST /whatsapp/presence (',
    guardas: PADRAO,
    async executar(ctx) {
      const me = await eu(ctx)
      if (!me) return falha(401, 'Não autenticado')
      const body = (ctx.body || {}) as Obj
      // Cada campo só muda se veio no corpo.
      const temOnline = body.online !== undefined
      const temSom = body.som !== undefined
      const online = !!body.online
      const som = !(body.som === false || body.som === 'false')
      const mine = await meuPerfilDeAtendente(ctx, me)
      if (mine) {
        const patch: Obj = { last_seen_at: agoraIso(ctx), updated_at: agoraIso(ctx) }
        if (temOnline) patch.online = online
        if (temSom) patch.som_ligado = som
        await atualizarOuLancar(ctx.db, T.agentes, 'WaAgentProfiles', String(mine.id), patch)
        return ok({ online: temOnline ? online : !!mine.online, som: temSom ? som : !(mine.som_ligado === false) })
      }
      await T.agentes.criar(ctx.db, {
        id: uid(ctx, 'wap'),
        profile_id: me,
        online: temOnline ? online : false,
        som_ligado: temSom ? som : true,
        max_concurrent: 5,
        signature: null,
        last_seen_at: agoraIso(ctx),
        created_at: agoraIso(ctx),
        updated_at: agoraIso(ctx),
      })
      return ok({ online: temOnline ? online : false, som: temSom ? som : true })
    },
  },
]
