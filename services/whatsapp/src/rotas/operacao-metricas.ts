/**
 * Métricas da caixa de entrada: 439 GET /whatsapp/analytics e 454 GET
 * /whatsapp/metrics.
 *
 * As duas contam conversas por regras que leem campos com apelido
 * (`c.unread_count || c.unreadCount`, `c.sla_due_at || c.slaDueAt`), datas em
 * texto e o filtro de conta por pessoa; a conta é feita aqui, linha a linha,
 * como hoje, para o número sair idêntico. O SQL faz o que reduz o volume: a
 * leitura por `status` (454 lê só as abertas).
 *
 * `parcial`: hoje é "algum lote voltou com 500 EXATOS" (a janela truncou).
 * Sem teto (mudança 3) a leitura é completa e a mesma conta continua valendo:
 * com menos de 500 por status ela dá `false`, como hoje.
 */
import { T } from '../db/esquema.js'
import { ok, type Contexto } from '../nucleo/contexto.js'
import { contaDaConversa, perfilDeQuemChamou, podeVerConta } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { indexarPorId } from '../conversas/util.js'
import { PADRAO } from './_comum.js'

type Obj = Record<string, any>

/**
 * `_conversasParaMetrica`. As duas variantes:
 *   - 439: lê `open` e `closed`; se não veio nenhuma, cai na varredura de tudo
 *     (inclusive status fora dos dois, ou sem status, que o laço trata como
 *     aberta) — reproduzido, porque o resultado depende disso;
 *   - 454: só `open`; a varredura só acontece se a leitura FALHOU.
 */
async function conversasParaMetrica(ctx: Contexto, status: string[], varreSeVazio: boolean): Promise<{ rows: Obj[]; parcial: boolean }> {
  const contaPedida = String((ctx.query && (ctx.query as Obj).conta) || '').trim()
  const vistos: Record<string, true> = {}
  let rows: Obj[] = []
  let parcial = false
  let leituraFalhou = false
  for (const s of status) {
    let lote: Obj[] = []
    try { lote = await T.conversas.buscar(ctx.db, { status: s }) } catch { lote = []; leituraFalhou = true }
    if (lote.length === 500) parcial = true
    for (const c of lote) {
      if (!c || !c.id || vistos[c.id]) continue
      vistos[c.id] = true
      rows.push(c)
    }
  }
  if (!rows.length && (varreSeVazio || leituraFalhou)) {
    try { rows = await T.conversas.buscar(ctx.db) } catch { rows = [] }
    if (rows.length === 500) parcial = true
  }
  let precisa = !!contaPedida
  for (let i = 0; i < rows.length && !precisa; i++) if (contaDaConversa(rows[i]) !== 'default') precisa = true
  if (!precisa) return { rows, parcial }
  const perfil = await perfilDeQuemChamou(ctx)
  const visiveis: Obj[] = []
  for (const r of rows) {
    const conta = contaDaConversa(r)
    if (!podeVerConta(perfil, conta)) continue
    if (contaPedida && conta !== contaPedida) continue
    visiveis.push(r)
  }
  return { rows: visiveis, parcial }
}

export const rotasDeMetricas: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/analytics', marca: '439 whatsapp GET /whatsapp/analytics (',
    guardas: PADRAO,
    async executar(ctx) {
      const metrica = await conversasParaMetrica(ctx, ['open', 'closed'], true)
      const rows = metrica.rows
      const q = (ctx.query || {}) as Obj
      const from = q.from ? new Date(String(q.from)).getTime() : 0
      const to = q.to ? new Date(String(q.to)).getTime() : ctx.relogio.agora()
      let abertas = 0
      let encerradas = 0
      let novos = 0
      const reasonCount: Record<string, number> = {}
      for (const c of rows) {
        const created = new Date(c.created_at || c.createdAt || 0).getTime()
        if (created >= from && created <= to) novos++
        const phase = c.phase || 'novo'
        const status = c.status || 'open'
        if (status !== 'closed' && phase !== 'resolvido') abertas++
        else {
          const resolved = new Date(c.resolved_at || c.resolvedAt || c.updated_at || 0).getTime()
          if (resolved >= from && resolved <= to) {
            encerradas++
            const rid = c.close_reason_id || c.closeReasonId || '_none'
            reasonCount[rid] = (reasonCount[rid] || 0) + 1
          }
        }
      }
      const closes = indexarPorId(await T.motivos.buscar(ctx.db))
      const closeReasons = Object.keys(reasonCount).map((id) => {
        const name = id === '_none' ? 'Sem motivo informado' : (closes[id] && closes[id].name) || id
        return { id, name, count: reasonCount[id] }
      })
      return ok({
        series: [],
        totals: { novos_contatos: novos, conversas_unicas: novos, conversas_abertas: abertas, conversas_encerradas: encerradas },
        closeReasons,
        agents: [],
        parcial: metrica.parcial,
      })
    },
  },
  {
    metodo: 'GET', caminho: '/whatsapp/metrics', marca: '454 whatsapp GET /whatsapp/metrics (',
    guardas: PADRAO,
    async executar(ctx) {
      const metrica = await conversasParaMetrica(ctx, ['open'], false)
      let open = 0
      let queue = 0
      let slaAtRisk = 0
      let naoLidas = 0
      let ultimoEventoEm: unknown = null
      const byPhase: Record<string, number> = {}
      const now = ctx.relogio.agora()
      for (const c of metrica.rows) {
        const status = c.status || 'open'
        const phase = c.phase || 'novo'
        if (status === 'closed' || phase === 'resolvido') continue
        // Grupo é fixo e separado: só o não lido dele entra no distintivo.
        const grupo = /@g\.us$/i.test(String(c.remote_jid || c.remoteJid || '')) || c.is_group === true
        if (grupo) {
          if ((Number(c.unread_count || c.unreadCount || 0) || 0) > 0) naoLidas++
          continue
        }
        open++
        byPhase[phase] = (byPhase[phase] || 0) + 1
        if ((Number(c.unread_count || c.unreadCount || 0) || 0) > 0) naoLidas++
        const entrada = c.last_inbound_at || c.lastInboundAt || null
        if (entrada && (!ultimoEventoEm || String(entrada) > String(ultimoEventoEm))) ultimoEventoEm = entrada
        const assigned = c.assigned_to_id || c.assignedToId
        if (!assigned && phase !== 'resolvido') queue++
        const first = c.first_response_at || c.firstResponseAt
        const due = c.sla_due_at || c.slaDueAt
        if (!first && due && new Date(due).getTime() < now) slaAtRisk++
      }
      return ok({ open, queue, slaAtRisk, byPhase, naoLidas, ultimoEventoEm, parcial: metrica.parcial })
    },
  },
]
