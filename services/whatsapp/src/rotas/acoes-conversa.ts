/**
 * Ações sobre UMA conversa que não falam com a Avisa: editar (459), assumir
 * (465), reatribuir (468), devolver (472), concluir (469), identificar (466),
 * nota (467), etiquetas (470, 429), marcar não lida (490y) e cadastrar o
 * contato (490c). Tradução direta de cada handler; o comentário de cada rota
 * diz o que mudou de lugar.
 *
 * Diferença deliberada que vale para todas: a conversa e as tabelas do
 * WhatsApp são gravadas com `atualizar` (só o patch), não com o `update` da
 * camada antiga, que regravava o registro inteiro. Nenhuma destas rotas
 * dependia de regravar o objeto lido: todas montam o patch campo a campo.
 * O que vai para a PLATAFORMA (CompanyContact em 490c, PushNaFila em 468)
 * continua pelo `ctx.plat.models`, com a semântica de lá.
 */
import type { Pool } from 'pg'
import { T } from '../db/esquema.js'
import type { Linha } from '../db/tabela.js'
import { agoraIso, falha, ok, resposta, uid, type Contexto } from '../nucleo/contexto.js'
import { barrarPorConta, RANK, canonico, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { barrarPorContaPorId } from '../conversas/conta.js'
import { carregarDepsDaConversa } from '../conversas/deps.js'
import { resolverClientePorTelefone } from '../conversas/identificar.js'
import { enfileirarPush } from '../conversas/push.js'
import { serializarConversa } from '../conversas/serializar.js'
import { digitos } from '../conversas/telefone.js'
import { MSG_PRIORIDADE, normPrioridade } from '../conversas/util.js'
import { PADRAO, SO_DESATIVADO, atualizarOuLancar } from './_comum.js'

type Obj = Record<string, any>

const CONV = 'WhatsAppConversation'

function corpo(ctx: Contexto): Obj {
  return (ctx.body || {}) as Obj
}

/** `userId(ctx)` dos handlers: SÓ o JWT (`id` ou `userId`), sem a sessão do portal. */
export function idDoJwt(ctx: Contexto): string | null {
  const u = (ctx.user || {}) as Obj
  return u.id || u.userId || null
}

/**
 * Vínculos de etiqueta cuja conversa é `id` pela regra dos handlers
 * (`(t.conversation_id || t.conversationId) === id`), na ordem do `findMany`
 * (mais nova gravação primeiro). Lê só as candidatas (coluna ou o apelido
 * camelCase em `extras`) e aplica a regra exata em memória.
 */
async function vinculosDaConversa(db: Pool, id: string): Promise<Linha[]> {
  const r = await db.query(
    `SELECT * FROM conversa_tags WHERE conversation_id = $1 OR extras->>'conversationId' = $1 ORDER BY seq DESC`,
    [id],
  )
  return r.rows.map((row) => T.conversaTags.paraObjeto(row)).filter((t) => (t.conversation_id || t.conversationId) === id)
}

export const rotasDeAcoesNaConversa: Rota[] = [
  // ── 459: editar fase, prioridade, nome, setor, motivo, vínculos ──────────
  {
    metodo: 'PATCH', caminho: '/whatsapp/:id', marca: '459 whatsapp PATCH /whatsapp/:id (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      const body = corpo(ctx)
      const patch: Obj = { updated_at: agoraIso(ctx) }
      if (body.phase !== undefined) {
        patch.phase = body.phase
        if (body.phase === 'resolvido') {
          if (!body.closeReasonId && !body.close_reason_id && !(conv.close_reason_id || conv.closeReasonId)) {
            return falha(400, 'closeReasonId obrigatório ao resolver')
          }
          patch.resolved_at = agoraIso(ctx)
          patch.status = 'closed'
        }
      }
      if (body.priority !== undefined && body.priority !== null && body.priority !== '') {
        // Mudança aprovada: `normPrioridade('constructor')` dá 400 (o antigo
        // devolvia a função do protótipo e gravava lixo).
        const prio = normPrioridade(body.priority)
        if (!prio) return falha(400, MSG_PRIORIDADE)
        patch.priority = prio
      }
      if (body.contact_name !== undefined) {
        const nomeManual = String(body.contact_name || '').trim().slice(0, 120)
        patch.contact_name = nomeManual || null
        patch.nome_manual = nomeManual ? true : false
      }
      if (body.departmentId !== undefined) patch.department_id = body.departmentId
      if (body.closeReasonId !== undefined) patch.close_reason_id = body.closeReasonId
      if (body.close_reason_id !== undefined) patch.close_reason_id = body.close_reason_id
      if (body.client_user_id !== undefined) patch.client_user_id = body.client_user_id
      if (body.clientUserId !== undefined) patch.client_user_id = body.clientUserId
      if (body.unit_id !== undefined) patch.unit_id = body.unit_id
      if (body.unitId !== undefined) patch.unit_id = body.unitId
      if (body.company_id !== undefined) patch.company_id = body.company_id
      if (body.companyId !== undefined) patch.company_id = body.companyId
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, patch)
      const updated = (await T.conversas.porId(ctx.db, id)) as Obj
      const deps = await carregarDepsDaConversa(ctx, updated, { ultima: 'gravacao' })
      return ok(serializarConversa(updated, deps, { formato: 'basico', mensagem: { formato: 'basico', agora: agoraIso(ctx) } }))
    },
  },

  // ── 465: assumir ─────────────────────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/assign', marca: '465 whatsapp POST /whatsapp/:id/assign (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      const current = conv.assigned_to_id || conv.assignedToId
      const me = idDoJwt(ctx)
      if (!me) return falha(401, 'Não autenticado')
      if (current && current !== me) return falha(409, 'Conversa já atribuída')
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, {
        assigned_to_id: me,
        assigned_at: agoraIso(ctx),
        phase: conv.phase === 'novo' ? 'em_atendimento' : conv.phase,
        updated_at: agoraIso(ctx),
        menu_node: null,
      })
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'wae'), conversation_id: id, type: 'assigned', from_value: current || null, to_value: me, actor_id: me, created_at: agoraIso(ctx),
      })
      return ok({ ok: true })
    },
  },

  // ── 468: reatribuir (com sino e push para quem recebe) ───────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/reassign', marca: '468 whatsapp POST /whatsapp/:id/reassign (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const body = corpo(ctx)
      const agentId = body.agentId || body.agent_id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      if (!agentId) return falha(400, 'agentId obrigatório')
      const prev = conv.assigned_to_id || conv.assignedToId || null
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, {
        assigned_to_id: agentId, assigned_at: agoraIso(ctx), phase: 'em_atendimento', updated_at: agoraIso(ctx),
      })
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'wae'), conversation_id: id, type: 'assigned', from_value: prev, to_value: agentId, actor_id: idDoJwt(ctx), created_at: agoraIso(ctx),
      })
      if (agentId && String(agentId) !== String(idDoJwt(ctx) || '')) {
        try {
          const quem = conv.contact_name || conv.remote_jid || 'cliente'
          await ctx.plat.notify({
            userId: String(agentId),
            title: 'Conversa atribuída a você',
            body: 'A conversa com ' + quem + ' está com você agora.',
            severity: 'info',
            href: 'https://suporte.arara-tech.com/inbox?c=' + encodeURIComponent(id),
            sourceApp: 'portal-suporte',
          })
          await enfileirarPush(ctx, agentId, 'minha_conversa', 'Conversa atribuída a você', 'Uma conversa entrou na sua fila.',
            '/inbox?c=' + encodeURIComponent(String(ctx.params.id || '')))
        } catch {
          /* aviso é extra */
        }
      }
      return ok({ ok: true })
    },
  },

  // ── 472: devolver à fila ─────────────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/unassign', marca: '472 whatsapp POST /whatsapp/:id/unassign (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      const prev = conv.assigned_to_id || conv.assignedToId || null
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, {
        assigned_to_id: null,
        assigned_at: null,
        phase: 'novo',
        aguardando_desde: conv.aguardando_desde || agoraIso(ctx),
        updated_at: agoraIso(ctx),
      })
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'wae'), conversation_id: id, type: 'unassigned', from_value: prev, to_value: null, actor_id: idDoJwt(ctx), created_at: agoraIso(ctx),
      })
      return ok({ ok: true })
    },
  },

  // ── 469: concluir ────────────────────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/resolve', marca: '469 whatsapp POST /whatsapp/:id/resolve (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const body = corpo(ctx)
      const closeReasonId = body.closeReasonId || body.close_reason_id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      if (!closeReasonId) return falha(400, 'closeReasonId obrigatório')
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, {
        phase: 'resolvido',
        status: 'closed',
        resolved_at: agoraIso(ctx),
        close_reason_id: closeReasonId,
        unread_count: 0,
        updated_at: agoraIso(ctx),
        robo_pausado_ate: null,
        aguardando_desde: null,
      })
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'wae'), conversation_id: id, type: 'resolved', from_value: conv.phase || null, to_value: 'resolvido', actor_id: idDoJwt(ctx), created_at: agoraIso(ctx),
      })
      return ok({ ok: true })
    },
  },

  // ── 490y: marcar como não lida ───────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/nao-lida', marca: '490y whatsapp POST /whatsapp/:id/nao-lida (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      const atual = Number(conv.unread_count != null ? conv.unread_count : conv.unreadCount || 0) || 0
      const novo = atual > 0 ? atual : 1
      // `updated_at` NÃO é tocado, de propósito (a lista ordena por ele).
      await atualizarOuLancar(ctx.db, T.conversas, CONV, id, { unread_count: novo })
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'wae'), conversation_id: id, type: 'marcada_nao_lida', from_value: String(atual), to_value: String(novo), actor_id: idDoJwt(ctx), created_at: agoraIso(ctx),
      })
      return ok({ ok: true, unread_count: novo })
    },
  },

  // ── 466: identificar o cliente pelo telefone (ou pelo ClientUser escolhido) ─
  {
    metodo: 'POST', caminho: '/whatsapp/:id/identify', marca: '466 whatsapp POST /whatsapp/:id/identify (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      const phone = conv.remote_jid || conv.remoteJid || ''
      const body = corpo(ctx)
      if (body.client_user_id || body.clientUserId) {
        const ClientUser = ctx.plat.models.ClientUser
        const cuid = String(body.client_user_id || body.clientUserId)
        const cu = (ClientUser ? await ClientUser.findById(cuid) : null) as Obj | null
        if (!cu) return falha(404, 'ClientUser not found')
        const unitId = cu.unit_id || cu.unitId || null
        const companyId = cu.company_id || cu.companyId || null
        // `contact_name` pode sair `undefined` (cliente sem nome e conversa
        // sem nome): a camada antiga regravava o registro com a chave
        // `undefined`, que some ao gravar; aqui o campo fica como estava.
        const updated = await atualizarOuLancar(ctx.db, T.conversas, CONV, id, {
          client_user_id: cuid,
          unit_id: unitId,
          company_id: companyId,
          contact_name: cu.name || conv.contact_name || conv.contactName,
          updated_at: agoraIso(ctx),
        })
        const idResult = await resolverClientePorTelefone(ctx, cu.whatsapp || phone, { comLid: false })
        return ok({
          id: updated.id,
          identified: true,
          client_user_id: cuid,
          unit_id: unitId,
          company_id: companyId,
          identification: {
            identified: true,
            labelUser: cu.name || 'Identificado',
            labelUnit: (idResult.unit && idResult.unit.name) || '—',
            labelCompany: (idResult.company && idResult.company.name) || '—',
          },
          clientUser: idResult.clientUser || { id: cuid, name: cu.name, whatsapp: cu.whatsapp },
          unit: idResult.unit,
          company: idResult.company,
        })
      }
      const result = await resolverClientePorTelefone(ctx, phone, { comLid: false })
      const patch: Obj = { updated_at: agoraIso(ctx) }
      if (result.client_user_id) patch.client_user_id = result.client_user_id
      if (result.unit_id) patch.unit_id = result.unit_id
      if (result.company_id) patch.company_id = result.company_id
      if (result.company_contact_id) patch.company_contact_id = result.company_contact_id
      if (result.clientUser && result.clientUser.name) patch.contact_name = result.clientUser.name
      const row = await atualizarOuLancar(ctx.db, T.conversas, CONV, id, patch)
      return ok({
        id: row.id,
        identified: result.identified,
        client_user_id: result.client_user_id,
        unit_id: result.unit_id,
        company_id: result.company_id,
        identification: {
          identified: result.identified,
          labelUser: result.identified ? (result.clientUser && result.clientUser.name) || 'Identificado' : 'Não identificado',
          labelUnit: result.identified ? (result.unit && result.unit.name) || '—' : 'Não identificada',
          labelCompany: result.identified ? (result.company && result.company.name) || '—' : 'Não identificado',
        },
        clientUser: result.clientUser,
        unit: result.unit,
        company: result.company,
      })
    },
  },

  // ── 467: nota interna ────────────────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/notes', marca: '467 whatsapp POST /whatsapp/:id/notes (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const barrado = await barrarPorContaPorId(ctx, id)
      if (barrado) return barrado
      const me = idDoJwt(ctx)
      if (!me) return falha(401, 'Não autenticado')
      const texto = String(corpo(ctx).body || '').trim()
      if (!texto) return falha(400, 'Nota vazia')
      const row = (await T.notas.criar(ctx.db, { id: uid(ctx, 'wan'), conversation_id: id, author_id: me, body: texto, created_at: agoraIso(ctx) }))!
      return ok({ id: row.id, body: row.body, created_at: row.created_at, author: { id: me, name: 'Você' } }, 201)
    },
  },

  // ── 470: pôr etiqueta ────────────────────────────────────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/tags', marca: '470 whatsapp POST /whatsapp/:id/tags (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const barrado = await barrarPorContaPorId(ctx, id)
      if (barrado) return barrado
      const body = corpo(ctx)
      const tagId = body.tagId || body.tag_id
      if (!tagId) return falha(400, 'tagId obrigatório')
      // As três leituras de hoje, na mesma ordem: a ligação exata; sem ela,
      // as da conversa pelo `conversation_id`; sem nenhuma, a tabela inteira.
      // A terceira (varredura) vira a leitura das ligações gravadas com o
      // apelido `conversationId`: se as duas primeiras vieram vazias, nenhuma
      // linha tem `conversation_id === id`, e só essas podiam casar a regra
      // abaixo (mudança nº 3: o resultado é o da varredura sem teto).
      let jaLigada: Obj[] = []
      try { jaLigada = await T.conversaTags.buscar(ctx.db, { conversation_id: id, tag_id: tagId }) } catch { jaLigada = [] }
      if (!jaLigada.length) {
        try { jaLigada = await T.conversaTags.buscar(ctx.db, { conversation_id: id }) } catch { jaLigada = [] }
      }
      if (!jaLigada.length) {
        try { jaLigada = await T.conversaTags.buscar(ctx.db, { conversationId: id }) } catch { jaLigada = [] }
      }
      const existing = jaLigada.find((t) => (t.conversation_id || t.conversationId) === id && (t.tag_id || t.tagId) === tagId)
      if (!existing) {
        await T.conversaTags.criar(ctx.db, { id: uid(ctx, 'wct'), conversation_id: id, tag_id: tagId, created_at: agoraIso(ctx) })
      }
      return ok({ ok: true })
    },
  },

  // ── 429: tirar etiqueta ──────────────────────────────────────────────────
  {
    metodo: 'DELETE', caminho: '/whatsapp/:id/tags', marca: '429 whatsapp DELETE /whatsapp/:id/tags (',
    guardas: PADRAO,
    async executar(ctx) {
      const id = ctx.params.id
      const barrado = await barrarPorContaPorId(ctx, id)
      if (barrado) return barrado
      const q = (ctx.query || {}) as Obj
      const tagId = q.tagId || q.tag_id
      if (!tagId) return falha(400, 'tagId obrigatório')
      // Hoje: `findMany({})` (até 500) e apaga as que casam. Aqui: só as da
      // conversa, sem teto (mudança nº 3), com a mesma regra.
      for (const t of await vinculosDaConversa(ctx.db, id)) {
        if ((t.tag_id || t.tagId) === tagId) {
          if (!(await T.conversaTags.apagar(ctx.db, t.id))) throw new Error(`portal-suporte-WaConversationTags not found: ${t.id}`)
        }
      }
      return ok({ ok: true })
    },
  },

  // ── 490c: cadastrar o contato a partir da conversa ───────────────────────
  {
    metodo: 'POST', caminho: '/whatsapp/:id/contato', marca: '490c whatsapp POST /whatsapp/:id/contato (',
    guardas: SO_DESATIVADO,
    async executar(ctx) {
      // `exigirNivel(ctx, "support")` (leitura do perfil sem try: erro vira 500).
      const u = (ctx.user || {}) as Obj
      const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
      if (!quem) return falha(403, 'Requer sessão de usuário')
      const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(quem)) as Obj | null) : null
      if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.support) return falha(403, 'Sem permissão para cadastrar contato')
      const Contato = ctx.plat.models.CompanyContact
      if (!Contato) return falha(500, 'Model ausente')

      const conv = await T.conversas.porId(ctx.db, String(ctx.params.id || ''))
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')

      const b = corpo(ctx)
      const nome = String(b.nome || b.name || '').trim().slice(0, 120)
      if (!nome) return falha(400, 'Informe o nome do contato')

      const telefoneCanonico = (v: unknown) => {
        const d = digitos(v, 'nenhum')
        return d.length === 10 || d.length === 11 ? '55' + d : d
      }
      const rj = String(conv.remote_jid || conv.remoteJid || '')
      const doJid = digitos(rj.replace(/@.*$/, ''), 'nenhum')
      const semTelefone = /@lid$/i.test(rj) || doJid.length > 13
      const telInformado = b.telefone || b.phone || b.whatsapp
      const tel = telInformado ? telefoneCanonico(telInformado) : semTelefone ? '' : telefoneCanonico(doJid)
      if (telInformado && !(tel.length === 12 || tel.length === 13)) return falha(400, 'Informe o WhatsApp com DDD')

      let empresa: Obj | null = null
      const empresaId = String(b.empresa_id || b.company_id || '').trim()
      if (empresaId) {
        empresa = ctx.plat.models.Company ? ((await ctx.plat.models.Company.findById(empresaId)) as Obj | null) : null
        if (!empresa) return falha(400, 'Empresa não encontrada no cadastro')
      }

      let existente: Obj | null = null
      const ligado = conv.company_contact_id || conv.companyContactId
      if (ligado) {
        try { existente = (await Contato.findById(String(ligado))) as Obj | null } catch { existente = null }
      }
      if (!existente) {
        const todos = ((await Contato.findMany({})) || []) as Obj[]
        for (let i = 0; i < todos.length && !existente; i++) {
          const c = todos[i]
          if (c.active === false) continue
          const dc = telefoneCanonico(c.whatsapp || c.phone)
          if (tel && dc && dc.slice(-11) === tel.slice(-11)) existente = c
          else if (semTelefone && c.lid && digitos(c.lid, 'nenhum') === doJid) existente = c
        }
      }

      const agora = agoraIso(ctx)
      const dados: Obj = { name: nome, active: true, updated_at: agora }
      if (tel) { dados.whatsapp = tel; dados.phone = tel }
      if (semTelefone) dados.lid = doJid
      if (empresa) dados.company_id = empresa.id

      let contato: Obj
      if (existente) {
        const atualizado = (await Contato.update(existente.id, dados)) as Obj | null
        contato = Object.assign({}, existente, dados, atualizado || {})
      } else {
        contato = (await Contato.create(Object.assign({
          company_id: null, unit_id: null, email: null, origem: 'whatsapp', created_by: String(quem), created_at: agora,
        }, dados))) as Obj
      }

      const patchConv: Obj = { company_contact_id: contato.id, contact_name: nome, updated_at: agora }
      if (empresa) patchConv.company_id = empresa.id
      await atualizarOuLancar(ctx.db, T.conversas, CONV, conv.id, patchConv)

      return resposta(existente ? 200 : 201, {
        success: true,
        data: {
          contato_id: contato.id,
          nome,
          telefone: tel || null,
          sem_telefone: semTelefone && !tel,
          empresa: empresa ? { id: empresa.id, name: empresa.name || null } : null,
          ja_existia: !!existente,
        },
      })
    },
  },
]
