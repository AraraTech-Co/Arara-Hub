/**
 * O formato de mensagem e de conversa que a tela recebe.
 *
 * `serializeMsg` tinha 4 variantes e `serializeConv` 3, mas só algumas têm
 * quem as chame (as outras estão copiadas em ~40 handlers e nunca rodam):
 *
 *   mensagem `basico`   (7e438619, 38 handlers) — vivo só como `last_message`
 *                        do `serializeConv` de 433 e 459;
 *   mensagem `lista`    (8e3739a2, 432) — + ids do WhatsApp, reações, citação,
 *                        e o corpo com os nomes das menções;
 *   mensagem `completo` (0bab643c em 434, com nomes; 081ec7a3 em 464 —
 *                        `serializeMsg(saved)` —, sem nomes; 436/457 são cópias
 *                        mortas) — + `media_url`, `media_ref`, `media_name`.
 *
 *   conversa `basico`   (63310521, 38 handlers) — viva em 433 e 459;
 *   conversa `lista`    (aefcbf76, 432) — + `is_group` e `previa_indisponivel`;
 *   a terceira (78b78a28: `is_group` sem prévia, em 434/436/457/464) não é
 *   chamada por nenhum handler e não foi trazida.
 *
 * A diferença entre as variantes é de CAMPOS, não de regra: cada campo comum
 * é calculado igual em todas. A ordem das chaves é a de cada variante (a
 * resposta sai com o mesmo JSON).
 *
 * `agora` substitui o `nowIso()` que os handlers usavam de reserva.
 */

type Obj = Record<string, any>

export type FormatoMensagem = 'basico' | 'lista' | 'completo'

export type OpcoesMensagem = {
  formato: FormatoMensagem
  /** Troca `@<número>` pelo nome (`_comNomes`). Só 432 (`lista`) e 434 (`completo`) usam. */
  comNomes?: (texto: string) => string
  /** ISO do instante da requisição: a reserva de `timestamp`. */
  agora: string
}

export function serializarMensagem(m: Obj | null | undefined, op: OpcoesMensagem): Obj | null {
  if (!m) return null
  const id = m.id
  const from_me = !!(m.from_me != null ? m.from_me : m.fromMe)
  const sender_name = m.sender_name != null ? m.sender_name : m.senderName || null
  const media_type = m.media_type != null ? m.media_type : m.mediaType || null
  const timestamp = m.timestamp || m.created_at || m.createdAt || op.agora
  if (op.formato === 'basico') {
    return { id, from_me, sender_name, body: m.body || '', media_type, timestamp }
  }
  const body = op.comNomes ? op.comNomes(m.body || '') : m.body || ''
  const comum = {
    id,
    message_id: m.message_id != null ? m.message_id : m.messageId || null,
    sender_jid: m.sender_jid != null ? m.sender_jid : m.senderJid || null,
    reacoes: Array.isArray(m.reacoes) ? m.reacoes : [],
    apagada: m.apagada === true,
    editada: m.editada === true,
    citacao: m.citacao || null,
    from_me,
    sender_name,
    body,
    media_type,
  }
  if (op.formato === 'lista') return { ...comum, timestamp }
  return {
    ...comum,
    media_url: m.media_url != null ? m.media_url : m.mediaUrl || null,
    // Pela EXISTÊNCIA do anexo, não pelo conteúdo (que nem vem do banco nas
    // leituras de lista): a tela pede o arquivo por GET /whatsapp/midia/:id.
    media_ref: m.media_data ? m.id : null,
    media_name: m.media_name != null ? m.media_name : m.mediaName || null,
    timestamp,
  }
}

/** Os mapas que `serializeConv` consulta (o retorno de `loadDeps`/`loadDepsDaConversa`). */
export type Deps = {
  lastByConv: Record<string, Obj>
  profiles: Record<string, Obj>
  depts: Record<string, Obj>
  companies: Record<string, Obj>
  contacts: Record<string, Obj>
  tickets: Record<string, Obj>
  closes: Record<string, Obj>
  tags: Record<string, Obj>
  convTags: Obj[]
  /** Só na lista (432): a data mais antiga entre as mensagens lidas. */
  bordaJanela?: string | null
}

export type FormatoConversa = 'basico' | 'lista'

export type OpcoesConversa = {
  formato: FormatoConversa
  /** Como a `last_message` sai: 433/459 usam `basico`; 432 usa `lista` com nomes. */
  mensagem: OpcoesMensagem
}

export function serializarConversa(c: Obj, deps: Deps, op: OpcoesConversa): Obj {
  const agora = op.mensagem.agora
  const last = deps.lastByConv[c.id]
  const assigneeId = c.assigned_to_id || c.assignedToId || null
  const profile = assigneeId ? deps.profiles[assigneeId] : null
  const deptId = c.department_id || c.departmentId || null
  const dept = deptId ? deps.depts[deptId] : null
  const companyId = c.company_id || c.companyId || null
  const company = companyId ? deps.companies[companyId] : null
  const contactId = c.company_contact_id || c.companyContactId || null
  const contact = contactId ? deps.contacts[contactId] : null
  const ticketId = c.ticket_id || c.ticketId || null
  const ticket = ticketId ? deps.tickets[ticketId] : null
  const closeId = c.close_reason_id || c.closeReasonId || null
  const close = closeId ? deps.closes[closeId] : null
  const tags = (deps.convTags || [])
    .filter((t) => (t.conversation_id || t.conversationId) === c.id)
    .map((link) => {
      const tag = deps.tags[link.tag_id || link.tagId]
      return tag ? { id: tag.id, name: tag.name, color: tag.color || null } : null
    })
    .filter(Boolean)

  const inicio: Obj = { id: c.id, remote_jid: c.remote_jid || c.remoteJid || '' }
  if (op.formato === 'lista') {
    inicio.is_group = c.is_group === true || c.isGroup === true || /@g\.us$/i.test(String(c.remote_jid || c.remoteJid || ''))
  }
  const meio: Obj = {
    contact_name: c.contact_name != null ? c.contact_name : c.contactName || null,
    status: c.status || 'open',
    phase: c.phase || 'novo',
    priority: c.priority || 'medium',
    unread_count: Number(c.unread_count != null ? c.unread_count : c.unreadCount || 0),
    updated_at: c.updated_at || c.updatedAt || agora,
    created_at: c.created_at || c.createdAt || null,
    assigned_to: profile
      ? { id: profile.id, name: profile.full_name || profile.fullName || profile.name || profile.email || null }
      : null,
    department: dept ? { id: dept.id, name: dept.name, color: dept.color || null } : null,
    company: company ? { id: company.id, name: company.name || company.trade_name || null } : null,
    contact: contact ? { id: contact.id, name: contact.name || null } : null,
    ticket: ticket
      ? {
          id: ticket.id,
          title: ticket.title || null,
          status: ticket.status || null,
          priority: ticket.priority || null,
          ticket_number: ticket.ticket_number || ticket.ticketNumber || null,
          company_name: ticket.company_name || ticket.companyName || null,
          assignee: null,
          sla: null,
        }
      : null,
    tags,
    close_reason: close ? { id: close.id, name: close.name } : null,
    last_message: serializarMensagem(last, op.mensagem),
  }
  if (op.formato === 'lista') {
    // Sem prévia, e a conversa foi mexida antes da mensagem mais antiga lida.
    meio.previa_indisponivel =
      !last && !!deps.bordaJanela && String(c.updated_at || c.updatedAt || c.created_at || c.createdAt || '') < String(deps.bordaJanela)
  }
  return {
    ...inicio,
    ...meio,
    assigned_to_id: assigneeId,
    department_id: deptId,
    company_id: companyId,
    ticket_id: ticketId,
    close_reason_id: closeId,
    resolved_at: c.resolved_at || c.resolvedAt || null,
    provider_contact_id: c.provider_contact_id || c.providerContactId || null,
  }
}
