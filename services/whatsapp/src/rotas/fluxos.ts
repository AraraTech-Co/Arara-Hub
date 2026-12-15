/**
 * O editor de fluxo do robô: lista, abre, cria, salva o rascunho, publica,
 * ajusta, apaga e simula. Tradução das rotas 450, 451, 482, 462, 463, 483,
 * 431 e 490k.
 *
 * O "Model WaFlows missing" (500) de lá não tem equivalente: a tabela sempre
 * existe aqui.
 */
import { T } from '../db/esquema.js'
import { simular } from '../motor/simulador.js'
import { grafoPadrao, validarGrafo } from '../motor/grafo.js'
import { agoraIso, falha, ok, resposta, uid, type Contexto } from '../nucleo/contexto.js'
import { canonico, RANK, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { ADMIN, PADRAO, SO_DESATIVADO, apagarOuLancar, atualizarOuLancar } from './_comum.js'

type Obj = Record<string, any>

function corpo(ctx: Contexto): Obj {
  return (ctx.body || {}) as Obj
}

/** Mesma ordem que o motor usa para escolher o fluxo no ar. */
function ordemDoMotor(a: Obj, b: Obj): number {
  const pa = Number(a.priority || 0)
  const pb = Number(b.priority || 0)
  if (pa !== pb) return pa - pb
  const ca = String(a.created_at || a.createdAt || '')
  const cb = String(b.created_at || b.createdAt || '')
  if (ca !== cb) return ca < cb ? -1 : 1
  return String(a.id) < String(b.id) ? -1 : 1
}

export const rotasDeFluxos: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/flows', marca: '450 whatsapp GET /whatsapp/flows (',
    guardas: PADRAO,
    async executar(ctx) {
      let rows: Obj[] = await T.fluxos.buscar(ctx.db)
      if (rows.length === 0) {
        // Sem fluxo nenhum, nasce o padrão (no ar). Lá a listagem também semeava.
        const seed = await T.fluxos.criar(ctx.db, {
          id: uid(ctx, 'waf'), name: 'Atendimento padrão', enabled: true, priority: 0, entry: null,
          draft: grafoPadrao(), published: grafoPadrao(), version: 1, created_at: agoraIso(ctx), updated_at: agoraIso(ctx),
        })
        rows = [seed!]
      }
      rows.sort(ordemDoMotor)
      const data = rows.map((f) => {
        const published = !!f.published
        const draftStr = JSON.stringify(f.draft || null)
        const pubStr = JSON.stringify(f.published || null)
        return {
          id: f.id,
          name: f.name,
          enabled: f.enabled !== false,
          priority: Number(f.priority || 0),
          version: Number(f.version || 0),
          updatedAt: f.updated_at || f.updatedAt || agoraIso(ctx),
          published,
          hasUnpublished: published ? draftStr !== pubStr : true,
        }
      }).sort((a, b) => a.priority - b.priority)
      return ok(data)
    },
  },
  {
    metodo: 'GET', caminho: '/whatsapp/flows/:id', marca: '451 whatsapp GET /whatsapp/flows/:id (',
    guardas: PADRAO,
    async executar(ctx) {
      const f = await T.fluxos.porId(ctx.db, ctx.params.id)
      if (!f) return falha(404, 'Fluxo não encontrado')
      const draftStr = JSON.stringify(f.draft || null)
      const pubStr = JSON.stringify(f.published || null)
      return ok({
        id: f.id,
        name: f.name,
        version: Number(f.version || 0),
        graph: f.draft || grafoPadrao(),
        hasUnpublished: f.published ? draftStr !== pubStr : true,
      })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/flows', marca: '482 whatsapp POST /whatsapp/flows (',
    guardas: ADMIN,
    async executar(ctx) {
      const name = String(corpo(ctx).name || '').trim()
      if (!name) return falha(400, 'name obrigatório')
      const row = await T.fluxos.criar(ctx.db, {
        id: uid(ctx, 'waf'), name, enabled: false, priority: 0, entry: null,
        draft: grafoPadrao(), published: null, version: 0, created_at: agoraIso(ctx), updated_at: agoraIso(ctx),
      })
      return ok({ id: row!.id }, 201)
    },
  },
  {
    metodo: 'PATCH', caminho: '/whatsapp/flows/:id', marca: '462 whatsapp PATCH /whatsapp/flows/:id (',
    guardas: ADMIN,
    async executar(ctx) {
      const id = ctx.params.id
      const f = await T.fluxos.porId(ctx.db, id)
      if (!f) return falha(404, 'Fluxo não encontrado')
      const graph = corpo(ctx).graph
      if (!graph) return falha(400, 'graph obrigatório')
      const v = validarGrafo(graph)
      if (v.erros.length) {
        return resposta(400, {
          success: false,
          error: 'O fluxo tem ' + v.erros.length + ' problema(s) que impedem salvar.',
          problemas: v.erros,
          avisos: v.avisos,
        })
      }
      await atualizarOuLancar(ctx.db, T.fluxos, 'WaFlows', id, { draft: graph, updated_at: agoraIso(ctx) })
      return ok({ saved: true, avisos: v.avisos })
    },
  },
  {
    metodo: 'PATCH', caminho: '/whatsapp/flows/:id/settings', marca: '463 whatsapp PATCH /whatsapp/flows/:id/settings (',
    guardas: ADMIN,
    async executar(ctx) {
      const id = ctx.params.id
      const f = await T.fluxos.porId(ctx.db, id)
      if (!f) return falha(404, 'Fluxo não encontrado')
      const body = corpo(ctx)
      const patch: Obj = { updated_at: agoraIso(ctx) }
      if (body.name !== undefined) patch.name = String(body.name).trim()
      if (body.enabled !== undefined) patch.enabled = !!body.enabled
      if (body.priority !== undefined) patch.priority = Number(body.priority)
      await atualizarOuLancar(ctx.db, T.fluxos, 'WaFlows', id, patch)
      return ok({ updated: true })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/flows/:id/publish', marca: '483 whatsapp POST /whatsapp/flows/:id/publish (',
    guardas: ADMIN,
    async executar(ctx) {
      const id = ctx.params.id
      const f = await T.fluxos.porId(ctx.db, id)
      if (!f) return falha(404, 'Fluxo não encontrado')
      let rascunho: any = f.draft
      if (typeof rascunho === 'string') {
        try { rascunho = JSON.parse(rascunho) } catch { rascunho = null }
      }
      if (!rascunho) return falha(400, 'Não há rascunho para publicar.')
      const v = validarGrafo(rascunho)
      if (v.erros.length) {
        return resposta(400, {
          success: false,
          error: 'O fluxo tem ' + v.erros.length + ' problema(s) e não pode ir ao ar.',
          problemas: v.erros,
          avisos: v.avisos,
        })
      }
      const version = Number(f.version || 0) + 1
      await atualizarOuLancar(ctx.db, T.fluxos, 'WaFlows', id, { published: f.draft, version, updated_at: agoraIso(ctx) })
      return ok({ published: true, version, avisos: v.avisos })
    },
  },
  {
    metodo: 'DELETE', caminho: '/whatsapp/flows/:id', marca: '431 whatsapp DELETE /whatsapp/flows/:id (',
    guardas: ADMIN,
    async executar(ctx) {
      await apagarOuLancar(ctx.db, T.fluxos, 'WaFlows', ctx.params.id)
      return ok({ deleted: true })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/flows/:id/simular', marca: '490k whatsapp POST /whatsapp/flows/:id/simular (',
    guardas: SO_DESATIVADO,
    async executar(ctx) {
      // Simular é ato de quem edita o fluxo: exige pessoa e nível support+.
      const u = (ctx.user || {}) as Obj
      const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
      if (!quem) return falha(401, 'Requer sessão de usuário')
      const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(quem)) as Obj | null) : null
      if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.support) return falha(403, 'Sem permissão para simular fluxos')

      const body = corpo(ctx)
      let grafo: any = body.graph || null
      if (!grafo && ctx.params && ctx.params.id) {
        try {
          const fluxo = await T.fluxos.porId(ctx.db, String(ctx.params.id))
          grafo = fluxo ? fluxo.draft || fluxo.published : null
        } catch { grafo = null }
      }
      if (typeof grafo === 'string') {
        try { grafo = JSON.parse(grafo) } catch { grafo = null }
      }
      if (!grafo || !Array.isArray(grafo.nodes) || !grafo.nodes.length) {
        return falha(400, 'Nenhum grafo para simular: mande `graph` no corpo ou use um fluxo que já tenha rascunho.')
      }
      const mensagens = Array.isArray(body.mensagens) ? body.mensagens : body.mensagem != null ? [body.mensagem] : []
      let horario: any = body.horario || null
      if (!horario) {
        try {
          const linhas = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
          let cru = (linhas[0] || {}).waHorario || (linhas[0] || {}).wa_horario || null
          if (typeof cru === 'string') cru = JSON.parse(cru)
          horario = cru || null
        } catch { horario = null }
      }
      let prazoPainel = 0
      try {
        const linhaAv = (((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[])[0] || null
        let gAv = linhaAv && (linhaAv.wa_avisos || linhaAv.waAvisos)
        if (typeof gAv === 'string') gAv = JSON.parse(gAv)
        if (gAv && typeof gAv.prazo_min === 'number' && isFinite(gAv.prazo_min) && gAv.prazo_min > 0 && gAv.prazo_min <= 240) prazoPainel = Math.round(gAv.prazo_min)
      } catch { prazoPainel = 0 }
      // O `reply.send` de lá sai com 200 e o corpo montado à mão.
      return resposta(200, {
        success: true,
        data: simular({
          grafo, mensagens, estadoInicial: body.estado || {}, agora: body.agora || null, horario, prazoPainel, agoraMs: ctx.relogio.agora(),
        }),
      })
    },
  },
]
