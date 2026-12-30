/**
 * Semente comum dos testes de `src/conversas`: os casos de borda que o código
 * antigo trata (conta default e outra conta, grupo, sem contato, cliente
 * identificado, anexo, menção, carimbo fora da coluna, empate de carimbo,
 * etiqueta gravada em camelCase, conversa sem mensagem e mais velha que todas).
 */
import type { Linha } from './legado/bancada.js'
import { SEMENTE_PESSOAS } from './legado/pessoas.js'

export const SEMENTE: Record<string, Linha[]> = {
  ...SEMENTE_PESSOAS,
  Profile: [
    ...SEMENTE_PESSOAS.Profile,
    { id: 'u_fn', role: 'support', active: true, full_name: 'Fulano Completo', email: 'f@x' },
    { id: 'u_mail', role: 'support', active: true, email: 'so@email' },
  ],
  SystemSettings: [{ id: 'ss_1', waNomeDaConta: 'Arara Suporte' }],
  Company: [
    { id: 'co_1', name: 'Mercado Central' },
    { id: 'co_2', trade_name: 'Padaria Sol' },
  ],
  Unit: [{ id: 'un_1', name: 'Loja 1', company_id: 'co_2', whatsapp: '5511933332222' }],
  ClientUser: [
    { id: 'cu_off', active: false, whatsapp: '5511955554444', name: 'Desligado' },
    { id: 'cu_1', whatsapp: '+55 (11) 95555-4444', unit_id: 'un_1', name: 'Cliente Um', email: 'c@x', role_title: 'Gerente' },
    { id: 'cu_2', whatsapp: '5511966665555', company_id: 'co_1', unit_id: 'un_x', name: 'Cliente Dois' },
  ],
  CompanyContact: [
    { id: 'cc_1', name: 'Maria', whatsapp: '5511999990001', company_id: 'co_1', active: true },
    { id: 'cc_2', name: 'Inativo', whatsapp: '5511999990002', active: false },
    { id: 'cc_lid', name: 'Pessoa LID', lid: '123456789012345@lid', company_id: 'co_1', unit_id: 'un_1' },
    { id: 'cc_3', name: 'Contato Curto', phone: '(11) 98888-7777' },
    { id: 'cc_sem', whatsapp: '5511977770000' },
  ],
  Ticket: [
    { id: 'tk_1', title: 'Impressora', status: 'open', priority: 'high', ticket_number: 'SUP-1', company_name: 'Mercado' },
    { id: 'tk_2', ticketNumber: 'SUP-2', companyName: 'Padaria' },
  ],
  PushInscricao: [
    { id: 'pi_1', user_id: 'u_sup', endpoint: 'x' },
    { id: 'pi_2', user_id: 'u_adm', endpoint: 'y' },
    { id: 'pi_3', user_id: 'u_dev', endpoint: 'z' },
  ],
  PushPreferencia: [
    { id: 'pp_1', user_id: 'u_adm', nova_conversa: false, transferencia: true },
  ],
  WaDepartments: [
    { id: 'wad_1', name: 'Financeiro', color: '#00f', created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'wad_2', name: 'Suporte', created_at: '2026-01-02T00:00:00.000Z' },
  ],
  WaCloseReasons: [{ id: 'wcr_1', name: 'Resolvido', created_at: '2026-01-01T00:00:00.000Z' }],
  WaTags: [
    { id: 'wat_1', name: 'VIP', color: '#f00', created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'wat_2', name: 'Sem cor', created_at: '2026-01-02T00:00:00.000Z' },
  ],
  WaConversationTags: [
    { id: 'wct_1', conversation_id: 'wac_1', tag_id: 'wat_1', created_at: '2026-12-01T00:00:00.000Z' },
    { id: 'wct_2', conversationId: 'wac_1', tagId: 'wat_2', created_at: '2026-12-02T00:00:00.000Z' },
    { id: 'wct_3', conversation_id: 'wac_2', tag_id: 'wat_inexistente', created_at: '2026-12-03T00:00:00.000Z' },
    { id: 'wct_4', conversation_id: 'wac_2', tag_id: 'wat_2', created_at: '2026-12-04T00:00:00.000Z' },
  ],
  WhatsAppConversation: [
    {
      id: 'wac_1', remote_jid: '5511999990001@s.whatsapp.net', contact_name: 'Maria', status: 'open', phase: 'em_atendimento',
      priority: 'high', unread_count: 2, assigned_to_id: 'u_fn', department_id: 'wad_1', company_id: 'co_1',
      company_contact_id: 'cc_1', ticket_id: 'tk_1', close_reason_id: 'wcr_1', provider_contact_id: 'pc_1',
      created_at: '2026-12-10T10:00:00.000Z', updated_at: '2026-12-15T11:00:00.000Z',
    },
    {
      id: 'wac_2', remote_jid: '120363000000000001@g.us', conta_id: 'c2', status: 'open', assigned_to_id: 'u_mail',
      company_id: 'co_2', ticket_id: 'tk_2', department_id: 'wad_x',
      created_at: '2026-12-11T10:00:00.000Z', updated_at: '2026-12-15T12:00:00.000Z',
    },
    {
      id: 'wac_3', remote_jid: '5511911112222', contact_name: null, status: 'closed', phase: 'resolvido', resolved_at: '2025-01-02T00:00:00.000Z',
      created_at: '2025-01-01T00:00:00.000Z', updated_at: '2025-01-02T00:00:00.000Z',
    },
    {
      id: 'wac_4', remoteJid: '5511922223333@s.whatsapp.net', isGroup: true, contactName: 'Camel', unreadCount: 3,
      assignedToId: 'u_adm', companyContactId: 'cc_lid', ticketId: 'tk_inexistente', conta_id: ' ',
      created_at: '2026-12-12T10:00:00.000Z', updated_at: '2026-12-14T10:00:00.000Z',
    },
    {
      id: 'wac_5', remote_jid: '5511944445555@s.whatsapp.net', contact_name: 'Sem msg nova', priority: '', unread_count: '7',
      assigned_to_id: 'u_fantasma', created_at: '2026-12-13T10:00:00.000Z', updated_at: '2026-12-13T10:00:00.000Z',
    },
    // Tem mensagem, mas o `updated_at` ficou antes da borda: a prévia existe, então NÃO é indisponível.
    { id: 'wac_6', remote_jid: '5511955556666@s.whatsapp.net', status: 'open', created_at: '2025-03-01T00:00:00.000Z', updated_at: '2025-03-01T00:00:00.000Z' },
  ],
  WhatsAppMessage: [
    { id: 'wam_7', conversation_id: 'wac_fantasma', body: 'a mais antiga', timestamp: '2026-06-01T00:00:00.000Z' },
    { id: 'wam_1', conversation_id: 'wac_1', body: 'oi', from_me: false, sender_name: 'Maria', sender_jid: '5511999990001@s.whatsapp.net', timestamp: '2026-12-15T10:00:00.000Z' },
    {
      id: 'wam_2', conversation_id: 'wac_1', body: 'resposta', from_me: true, sender_jid: '5511900000000:3@s.whatsapp.net', sender_name: 'Atendente',
      timestamp: '2026-12-15T11:00:00.000Z', media_data: 'data:image/png;base64,AAAA', media_type: 'image', media_name: 'foto.png', message_id: 'ABC',
    },
    {
      id: 'wam_3', conversation_id: 'wac_1', from_me: false, sender_jid: '5511999990001@s.whatsapp.net', senderName: 'Maria Camel',
      body: 'olá @5511999990001, @123456789012345, @5511900000000, @5511988887777 e @99999999 e @1234567',
      timestamp: '2026-12-15T11:00:00.000Z', media_data: 'data:application/pdf;base64,BBBB', mediaType: 'document', mediaName: 'a.pdf', mediaUrl: 'https://x/a.pdf',
      message_id: 'DEF', reacoes: [{ emoji: '👍', por: 'u_sup' }], citacao: { id: 'ABC', body: 'resposta' }, editada: true, apagada: false,
    },
    { id: 'wam_4', conversation_id: 'wac_2', body: 'no grupo', sender_jid: '5511977776666@s.whatsapp.net', sender_name: 'Zé', timestamp: '2026-12-15T12:00:00Z' },
    { id: 'wam_5', conversation_id: 'wac_2', body: 'antes', sender_jid: '5511977776666@s.whatsapp.net', timestamp: '2026-12-15T11:30:00.000Z', media_data: '' },
    { id: 'wam_6', conversation_id: 'wac_4', body: 'menciona @5511977776666', created_at: '2026-12-14T09:00:00.000Z', fromMe: true, senderJid: '5511922223333@s.whatsapp.net' },
    { id: 'wam_10', conversation_id: 'wac_6', body: 'mensagem depois do carimbo da conversa', timestamp: '2026-07-01T00:00:00.000Z' },
    { id: 'wam_9', conversation_id: 'wac_2', body: 'gravada por último, carimbo velho', timestamp: '2026-12-01T00:00:00.000Z', apagada: true },
  ],
}

export const IDS_CONVERSAS = ['wac_1', 'wac_2', 'wac_3', 'wac_4', 'wac_5', 'wac_6']
