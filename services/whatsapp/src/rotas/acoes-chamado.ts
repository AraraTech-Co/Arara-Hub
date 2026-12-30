/**
 * 471 POST /whatsapp/:id/ticket — abre um chamado na PLATAFORMA a partir da
 * conversa.
 *
 * Tudo o que é da plataforma continua indo por `ctx.plat.models`, com os
 * mesmos campos e na mesma ordem de gravação de hoje: TicketSequence (a
 * reserva do número), Ticket, OwnerHistory, ActivityLog (abertura e desfecho
 * do aviso), Attachment (as mídias da conversa), `Ticket.update`
 * (attachment_count). O chamado guarda a conversa em
 * `ActivityLog.details.conversation_id`, e a conversa guarda `ticket_id`.
 *
 * O que muda de lugar (mudança nº 3, teto de 500): as três varreduras de
 * tabela do WhatsApp — mensagens (início do atendimento), eventos (última
 * reabertura) e mensagens de novo (anexos) — leem só as linhas candidatas
 * da conversa, na ordem do `findMany` (mais nova gravação primeiro), e a regra
 * de hoje (`String(a || b || c || "") === id`) é aplicada em memória. Abaixo
 * de 500 linhas o resultado é o mesmo; acima, hoje a conversa podia ficar fora
 * da janela (sem início, sem anexos).
 *
 * Anexos: o que é copiado é `media_url` da mensagem (NÃO `media_data`), quando
 * começa com `data:` ou `http`, exatamente como hoje. `Attachment.file_url`
 * passa pela camada da plataforma, que guarda em disco.
 *
 * O sorteio do código de acompanhamento usava `ctx.randomBytes` (hex de N
 * bytes do CSPRNG da API). O Contexto do serviço não tem esse campo: aqui é
 * `fonteAleatoria.hex`, o mesmo `crypto.randomBytes(n).toString('hex')` com o
 * mesmo limite de 1..1024, substituível no teste.
 */
import { randomBytes } from 'node:crypto'
import { ClienteAvisa, formasDoNumero } from '../avisa/cliente.js'
import { T } from '../db/esquema.js'
import type { Linha } from '../db/tabela.js'
import { agoraIso, falha, ok, uid, type Contexto, type FetchResposta } from '../nucleo/contexto.js'
import { barrarPorConta, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { contaDoToken } from '../conversas/conta.js'
import { PADRAO, atualizarOuLancar } from './_comum.js'
import { candidatasPorCampos } from './acoes-envio.js'
import { idDoJwt } from './acoes-conversa.js'

type Obj = Record<string, any>

/** O `ctx.randomBytes` da API: hex de `n` bytes (1..1024). */
export const fonteAleatoria = {
  hex(n: number): string {
    const size = Number(n)
    if (!Number.isInteger(size) || size < 1 || size > 1024) throw new Error('randomBytes: n must be an integer from 1 to 1024')
    return randomBytes(size).toString('hex')
  },
}

const ALFABETO_ACOMP = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

/** `_sorteioSeguroAcomp`: sem resto enviesado (o byte acima do maior múltiplo de 31 é descartado). */
function sorteioSeguro(quantos: number, alfabeto: string): string | null {
  const base = alfabeto.length
  const teto = Math.floor(256 / base) * base
  let saida = ''
  let tentativas = 0
  while (saida.length < quantos && tentativas < 20) {
    tentativas++
    const hex = fonteAleatoria.hex(quantos * 2)
    for (let p = 0; p + 1 < hex.length && saida.length < quantos; p += 2) {
      const v = parseInt(hex.substr(p, 2), 16)
      if (v >= teto) continue
      saida += alfabeto.charAt(v % base)
    }
  }
  return saida.length === quantos ? saida : null
}

function gerarCodigoAcomp(): string {
  const s = sorteioSeguro(6, ALFABETO_ACOMP)
  if (!s) throw new Error('Sorteio criptográfico indisponível para o código de acompanhamento')
  return s
}

/** `_numeroDoContato`: dígitos do `remote_jid`; 10-11 ganham o 55. */
function numeroDoContato(conv: Obj | null): string {
  const jid = String((conv && (conv.remote_jid || conv.remoteJid)) || '')
  const d = jid.replace(/@.*$/, '').replace(/\D/g, '')
  if (d.length === 10 || d.length === 11) return '55' + d
  return d
}

/** `ticket_number` (a função anônima de 471): o maior TCK + 1, reservando o número em TicketSequence. */
async function alocarNumero(ctx: Contexto): Promise<string> {
  const Seq = ctx.plat.models.TicketSequence
  const Ticket = ctx.plat.models.Ticket
  const PREFIX = 'TCK'
  const PAD = 6
  const tickets = ((await Ticket.findMany({})) || []) as Obj[]
  let max = 0
  const used: Record<string, 1> = {}
  for (const t of tickets) {
    const tn = String(t.ticket_number || t.ticketNumber || '')
    used[tn] = 1
    if (tn.indexOf(PREFIX) === 0) {
      const n = parseInt(tn.slice(PREFIX.length), 10)
      if (!isNaN(n) && n > max) max = n
    }
  }
  const next = max + 1
  for (let attempt = 0; attempt < 80; attempt++) {
    const candidate = next + attempt
    const num = PREFIX + String(candidate).padStart(PAD, '0')
    if (used[num]) continue
    if (Seq) {
      try {
        await Seq.create({ id: 'tnclaim_' + num, key: 'claim:' + num, next: candidate + 1, updated_at: agoraIso(ctx) })
      } catch {
        continue
      }
    }
    return num
  }
  throw new Error('ticket_number alloc failed')
}

/** `_avisarAbertura`: manda o código ao cliente e registra o desfecho na conversa. */
async function avisarAbertura(ctx: Contexto, conv: Obj, ticket: Obj): Promise<Obj> {
  const desfecho: Obj = { etapa: 'inicio' }
  const destino = numeroDoContato(conv)
  try {
    if (/@g\.us$/i.test(String((conv && (conv.remote_jid || conv.remoteJid)) || ''))) {
      desfecho.etapa = 'grupo'
      return desfecho
    }
    if (!destino || destino.length < 12) {
      desfecho.etapa = 'sem_numero'
      return desfecho
    }
    const avisa = await ClienteAvisa.daConta(ctx, contaDoToken(conv))
    desfecho.tem_token = !!avisa
    if (!avisa) {
      desfecho.etapa = 'sem_token'
      return desfecho
    }
    const texto = 'Seu chamado foi aberto: ' + String(ticket.ticket_number || '') + '\n\n' +
      'Para acompanhar o andamento, acesse:\n' +
      'https://suporte.arara-tech.com/acompanhar\n\n' +
      'Use o código: ' + String(ticket.acomp_codigo || '') + '\n\n' +
      'Guarde esta mensagem — o código é só deste chamado.'
    let r: FetchResposta | null = null
    desfecho.tentativas = []
    for (const cand of formasDoNumero(destino)) {
      r = await avisa.enviarTexto(cand, texto)
      desfecho.tentativas.push({ digitos: cand.length, status: r ? r.status : null })
      if (r && r.status < 300) break
    }
    desfecho.status = r ? r.status : null
    const st = r ? Number(r.status) : null
    if (st !== null && st >= 200 && st < 300) desfecho.etapa = 'aceito_pelo_provedor'
    else if (st !== null && st >= 300) desfecho.etapa = 'recusado'
    else {
      desfecho.etapa = 'falhou'
      desfecho.erro = r ? 'resposta inesperada do provedor (HTTP ' + String(r.status) + ')' : 'sem resposta do provedor'
    }
  } catch (e) {
    desfecho.etapa = 'falhou'
    desfecho.erro = String((e && (e as Error).message) || e).slice(0, 160)
  }
  try {
    await T.eventos.criar(ctx.db, {
      id: 'acomp_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 6),
      conversation_id: String((conv && conv.id) || ''),
      kind: 'acompanhamento_aviso',
      payload: JSON.stringify({
        quando: agoraIso(ctx),
        chamado: ticket.ticket_number,
        destino: destino ? destino.slice(0, 4) + '…' + destino.slice(-2) : '',
        desfecho,
      }).slice(0, 900),
      created_at: agoraIso(ctx),
    })
  } catch {
    /* rastro */
  }
  return desfecho
}

const CAMPOS_DA_CONVERSA = ['conversation_id', 'conversationId', 'whatsapp_conversation_id']

/** As mensagens da conversa pela regra de 471, na ordem do `findMany`. */
async function mensagensDaConversa(ctx: Contexto, id: string): Promise<Linha[]> {
  const lidas = await candidatasPorCampos(ctx.db, 'mensagens', CAMPOS_DA_CONVERSA, id)
  return lidas.filter((m) => String(m.conversation_id || m.conversationId || m.whatsapp_conversation_id || '') === id)
}

const quandoDe = (x: Obj) => new Date(x.created_at || x.timestamp || x.createdAt || 0).getTime()

export const rotasDeChamado: Rota[] = [
  {
    metodo: 'POST', caminho: '/whatsapp/:id/ticket', marca: '471 whatsapp POST /whatsapp/:id/ticket (',
    guardas: PADRAO,
    async executar(ctx) {
      const Ticket = ctx.plat.models.Ticket
      if (!Ticket) return falha(500, 'Models missing')
      const id = ctx.params.id
      const conv = await T.conversas.porId(ctx.db, id)
      const barrado = await barrarPorConta(ctx, conv)
      if (barrado) return barrado
      if (!conv) return falha(404, 'Conversa não encontrada')
      if (conv.ticket_id || conv.ticketId) return falha(409, 'Conversa já possui chamado')
      const body = (ctx.body || {}) as Obj
      const title = String(body.title || '').trim()
      const description = String(body.description || '').trim()
      if (!title || !description) return falha(400, 'title e description obrigatórios')
      const ts = agoraIso(ctx)
      const me = idDoJwt(ctx)

      // Início do atendimento: a primeira mensagem de entrada depois da última reabertura.
      let occurredAt: unknown = ts
      let quemIniciou: unknown = null
      try {
        const inb = await mensagensDaConversa(ctx, String(id))
        inb.sort((a, b) => quandoDe(a) - quandoDe(b))
        let desde = 0
        try {
          const evs = await candidatasPorCampos(ctx.db, 'eventos', ['conversation_id', 'conversationId'], String(id))
          for (const ev of evs) {
            if (String(ev.conversation_id || ev.conversationId || '') !== String(id)) continue
            if (String(ev.type || ev.kind || '') !== 'reopened') continue
            const t = new Date((ev.created_at || ev.createdAt || 0) as string).getTime()
            if (t > desde) desde = t
          }
        } catch { /* sem eventos */ }
        for (const om of inb) {
          if (desde && quandoDe(om) < desde) continue
          const dir = String(om.direction || om.dir || 'inbound').toLowerCase()
          if (dir !== 'inbound' && dir !== 'in') continue
          const when = om.created_at || om.timestamp || om.createdAt
          if (when) {
            occurredAt = when
            quemIniciou = om.sender_name || om.senderName || null
            break
          }
        }
      } catch { /* fica o agora */ }

      const nomeConv = conv.contact_name || conv.contactName || null
      const ehGrupo = /@g\.us$/i.test(String(conv.remote_jid || conv.remoteJid || ''))
      const solicitante = ehGrupo && quemIniciou ? (nomeConv || 'Grupo do WhatsApp') + ' — ' + quemIniciou : nomeConv
      const codigoAcomp = gerarCodigoAcomp()
      // Mesma ordem de avaliação do literal de hoje: o número é reservado
      // DENTRO da montagem do objeto, depois dos campos anteriores.
      const dados: Obj = {
        id: uid(ctx, 'tck'),
        title,
        description,
        category: body.category || null,
        priority: body.priority || 'medium',
        status: 'novos_chamados',
        occurred_at: occurredAt,
        source: 'whatsapp',
      }
      dados.ticket_number = await alocarNumero(ctx)
      Object.assign(dados, {
        company_id: conv.company_id || conv.companyId || null,
        unit_id: conv.unit_id || conv.unitId || null,
        client_user_id: conv.client_user_id || conv.clientUserId || null,
        requester: solicitante,
        assigned_to: conv.assigned_to_id || conv.assignedToId || me,
        user_id: me,
        contact_email: null,
        company_name: null,
        created_at: ts,
        updated_at: ts,
        is_public: false,
        position: 0,
        acomp_codigo: codigoAcomp,
        acomp_expira_em: new Date(ctx.relogio.agora() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        acomp_tentativas: 0,
        acomp_bloqueado_ate: '',
        acomp_whatsapp: numeroDoContato(conv),
      })
      const ticket = (await Ticket.create(dados)) as Obj

      const respIni = ticket.assigned_to
      let historicoFalhou = false
      if (respIni) {
        try {
          await ctx.plat.models.OwnerHistory.create({
            ticket_id: String(ticket.id),
            from_user_id: null,
            to_user_id: String(respIni),
            changed_by_id: me || (await sessaoDoPortal(ctx)),
            reason: 'Definido ao criar',
            changed_at: ts,
          })
        } catch {
          historicoFalhou = true
        }
      }
      const LogT = ctx.plat.models.ActivityLog
      try {
        if (LogT) {
          await LogT.create({
            ticket_id: ticket.id,
            user_id: me || null,
            action: 'ticket_created',
            details: { ticket_number: ticket.ticket_number, occurred_at: occurredAt || null, origem: 'whatsapp', conversation_id: String(id) },
            created_at: ts,
            visible_to_client: true,
          })
        }
      } catch { /* histórico é extra */ }

      const desfechoAviso = await avisarAbertura(ctx, conv, ticket)
      try {
        if (LogT && desfechoAviso) {
          const n = numeroDoContato(conv)
          await LogT.create({
            ticket_id: ticket.id,
            user_id: null,
            action: 'acompanhamento_aviso',
            details: { desfecho: desfechoAviso, destino: n ? n.slice(0, 4) + '…' + n.slice(-2) : '' },
            created_at: agoraIso(ctx),
            visible_to_client: false,
          })
        }
      } catch { /* histórico é extra */ }

      // Mídias da conversa viram anexos do chamado.
      try {
        const Att = ctx.plat.models.Attachment
        if (Att) {
          const msgs = await mensagensDaConversa(ctx, String(id))
          let n = 0
          const Log = ctx.plat.models.ActivityLog
          for (const mm of msgs) {
            const mu = String(mm.media_url || mm.mediaUrl || '')
            if (!mu) continue
            if (mu.indexOf('data:') !== 0 && mu.indexOf('http') !== 0) continue
            const tipoArq = (mu.split(';')[0] || 'data:application/octet-stream').slice(5)
            const ext = (tipoArq.split('/')[1] || 'bin').split('+')[0]
            const quando = String(mm.created_at || mm.timestamp || ts).slice(0, 19).replace(/[:T]/g, '-')
            try {
              await Att.create({
                ticket_id: ticket.id,
                file_name: 'whatsapp-' + (mm.media_type || 'midia') + '-' + quando + '.' + ext,
                file_url: mu,
                file_type: tipoArq,
                file_size: mu.indexOf('data:') === 0 ? Math.floor(((mu.length - mu.indexOf(',') - 1) * 3) / 4) : 0,
                uploaded_by: me || null,
                message_id: mm.id || null,
                created_at: ts,
              })
              n++
            } catch (e) {
              try {
                if (Log) {
                  await Log.create({
                    ticket_id: ticket.id,
                    user_id: me || null,
                    action: 'evidence_copy_failed',
                    details: { message_id: mm.id, conversation_id: id, error: String((e && (e as Error).message) || e) },
                    created_at: ts,
                    visible_to_client: false,
                  })
                }
              } catch { /* nada */ }
            }
          }
          if (n > 0) {
            try { await Ticket.update(ticket.id, { attachment_count: Number(ticket.attachment_count || 0) + n }) } catch { /* contagem é extra */ }
          }
        }
      } catch { /* anexos são extra */ }

      await atualizarOuLancar(ctx.db, T.conversas, 'WhatsAppConversation', id, { ticket_id: ticket.id, updated_at: ts })
      return ok(historicoFalhou
        ? { id: ticket.id, ticket_number: ticket.ticket_number, historico_gravado: false }
        : { id: ticket.id, ticket_number: ticket.ticket_number }, 201)
    },
  },
]
