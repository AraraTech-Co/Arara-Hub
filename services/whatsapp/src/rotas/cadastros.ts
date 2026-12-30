/**
 * Cadastros do WhatsApp: motivos de encerramento, etiquetas, departamentos,
 * automações e respostas rápidas. Tradução direta das rotas 430, 440, 441,
 * 442, 456, 458, 460, 461, 473, 474, 475 e 487.
 */
import { T } from '../db/esquema.js'
import { agoraIso, falha, ok, uid, type Contexto } from '../nucleo/contexto.js'
import type { Rota } from '../nucleo/rota.js'
import { ADMIN, PADRAO, apagarOuLancar, atualizarOuLancar } from './_comum.js'

function corpo(ctx: Contexto): Record<string, any> {
  return (ctx.body || {}) as Record<string, any>
}

export const rotasDeCadastros: Rota[] = [
  // ── Motivos de encerramento ────────────────────────────────────────────
  {
    metodo: 'GET', caminho: '/whatsapp/close-reasons', marca: '441 whatsapp GET /whatsapp/close-reasons (',
    guardas: PADRAO,
    async executar(ctx) {
      const rows = (await T.motivos.buscar(ctx.db))
        .filter((r) => r.active !== false)
        .sort((a, b) => Number(a.position || 0) - Number(b.position || 0))
        .map((r) => ({ id: r.id, name: r.name }))
      return ok(rows)
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/close-reasons', marca: '474 whatsapp POST /whatsapp/close-reasons (',
    guardas: ADMIN,
    async executar(ctx) {
      const name = String(corpo(ctx).name || '').trim()
      if (!name) return falha(400, 'name obrigatório')
      // A posição é a contagem de TODOS os motivos, inclusive inativos, como hoje.
      const total = await T.motivos.contar(ctx.db)
      const row = await T.motivos.criar(ctx.db, {
        id: uid(ctx, 'wcr'), name, active: true, position: total, created_at: agoraIso(ctx), updated_at: agoraIso(ctx),
      })
      return ok({ id: row!.id, name: row!.name }, 201)
    },
  },
  {
    metodo: 'PATCH', caminho: '/whatsapp/close-reasons/:id', marca: '461 whatsapp PATCH /whatsapp/close-reasons/:id (',
    guardas: ADMIN,
    async executar(ctx) {
      const id = ctx.params.id
      const row = await T.motivos.porId(ctx.db, id)
      if (!row) return falha(404, 'Motivo não encontrado')
      const body = corpo(ctx)
      const patch: Record<string, unknown> = { updated_at: agoraIso(ctx) }
      if (body.name !== undefined) patch.name = String(body.name).trim()
      if (body.active !== undefined) patch.active = !!body.active
      if (body.position !== undefined) patch.position = Number(body.position)
      await atualizarOuLancar(ctx.db, T.motivos, 'WaCloseReasons', id, patch)
      return ok(await T.motivos.porId(ctx.db, id))
    },
  },
  {
    metodo: 'DELETE', caminho: '/whatsapp/close-reasons/:id', marca: '430 whatsapp DELETE /whatsapp/close-reasons/:id (',
    guardas: ADMIN,
    async executar(ctx) {
      await apagarOuLancar(ctx.db, T.motivos, 'WaCloseReasons', ctx.params.id)
      return ok({ deleted: true })
    },
  },

  // ── Etiquetas ──────────────────────────────────────────────────────────
  {
    metodo: 'GET', caminho: '/whatsapp/tags', marca: '458 whatsapp GET /whatsapp/tags (',
    guardas: PADRAO,
    async executar(ctx) {
      const rows = (await T.tags.buscar(ctx.db)).filter((t) => t.active !== false)
      return ok(rows.map((t) => ({ id: t.id, name: t.name, color: t.color || '#6366f1', active: t.active !== false })))
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/tags', marca: '487 whatsapp POST /whatsapp/tags (',
    guardas: ADMIN,
    async executar(ctx) {
      const body = corpo(ctx)
      const name = String(body.name || '').trim()
      if (!name) return falha(400, 'name obrigatório')
      const row = await T.tags.criar(ctx.db, {
        id: uid(ctx, 'wat'), name, color: body.color || '#6366f1', active: true, created_at: agoraIso(ctx),
      })
      return ok({ id: row!.id, name: row!.name, color: row!.color, active: true }, 201)
    },
  },

  // ── Departamentos ──────────────────────────────────────────────────────
  {
    metodo: 'GET', caminho: '/whatsapp/departments', marca: '442 whatsapp GET /whatsapp/departments (',
    guardas: PADRAO,
    async executar(ctx) {
      const rows = (await T.departamentos.buscar(ctx.db)).filter((d) => d.active !== false)
      return ok(rows.map((d) => ({
        id: d.id, name: d.name, slug: d.slug, color: d.color || null, menuKey: d.menu_key || d.menuKey || null,
      })))
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/departments', marca: '475 whatsapp POST /whatsapp/departments (',
    guardas: ADMIN,
    async executar(ctx) {
      const body = corpo(ctx)
      const name = String(body.name || '').trim()
      const slug = String(body.slug || '').trim()
      if (!name || !slug) return falha(400, 'name e slug obrigatórios')
      const row = await T.departamentos.criar(ctx.db, {
        id: uid(ctx, 'wad'), name, slug, menu_key: body.menuKey || body.menu_key || null, color: body.color || null,
        active: true, created_at: agoraIso(ctx), updated_at: agoraIso(ctx),
      })
      return ok(row, 201)
    },
  },

  // ── Automações ─────────────────────────────────────────────────────────
  {
    metodo: 'GET', caminho: '/whatsapp/automations', marca: '440 whatsapp GET /whatsapp/automations (',
    guardas: PADRAO,
    async executar(ctx) {
      return ok(await T.automacoes.buscar(ctx.db))
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/automations', marca: '473 whatsapp POST /whatsapp/automations (',
    guardas: ADMIN,
    async executar(ctx) {
      const body = corpo(ctx)
      const row = await T.automacoes.criar(ctx.db, {
        id: uid(ctx, 'waa'),
        name: String(body.name || 'Regra').trim(),
        trigger: body.trigger || 'entered_queue',
        action: body.action || 'notify_agents',
        conditions: body.conditions || null,
        action_params: body.actionParams || body.action_params || null,
        active: true,
        created_at: agoraIso(ctx),
        updated_at: agoraIso(ctx),
      })
      return ok(row, 201)
    },
  },
  {
    metodo: 'PATCH', caminho: '/whatsapp/automations/:id', marca: '460 whatsapp PATCH /whatsapp/automations/:id (',
    guardas: ADMIN,
    async executar(ctx) {
      const id = ctx.params.id
      const row = await T.automacoes.porId(ctx.db, id)
      if (!row) return falha(404, 'Regra não encontrada')
      const body = corpo(ctx)
      const patch: Record<string, unknown> = { updated_at: agoraIso(ctx) }
      if (body.active !== undefined) patch.active = !!body.active
      if (body.name !== undefined) patch.name = String(body.name).trim()
      await atualizarOuLancar(ctx.db, T.automacoes, 'WaAutomationRules', id, patch)
      return ok(await T.automacoes.porId(ctx.db, id))
    },
  },

  // ── Respostas rápidas ──────────────────────────────────────────────────
  {
    metodo: 'GET', caminho: '/whatsapp/quick-replies', marca: '456 whatsapp GET /whatsapp/quick-replies (',
    guardas: PADRAO,
    async executar(ctx) {
      return ok((await T.respostasRapidas.buscar(ctx.db)).filter((r) => r.active !== false))
    },
  },
]
