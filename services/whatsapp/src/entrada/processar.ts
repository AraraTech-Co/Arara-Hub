/**
 * O que o worker faz com uma entrada do webhook: todo o resto de 485, depois
 * da tradução que a rota já fez (`entrada/traduzir.ts`).
 *
 *   1. mídia: baixa e decifra (`entrada/midia.ts`);
 *   2. reação: põe o emoji na mensagem alvo e termina;
 *   3. identifica o cliente (telefone e LID), acha a conversa aberta, reabre a
 *      fechada há até 7 dias ou cria; une duplicatas do mesmo cliente;
 *   4. casa o eco da nossa resposta (`local_…`, 10 min) ou grava a mensagem;
 *   5. resposta pelo celular assume a conversa; triagem (motor); escrituração
 *      da espera.
 *
 * Idempotente (o worker pode entregar a mesma entrada duas vezes): mensagem
 * cuja id da Avisa já está gravada não refaz nada, e a gravação usa o índice
 * único (conversa, id) com `ignorarConflito` — se a linha já existia, a
 * triagem e a escrituração não rodam de novo.
 *
 * Devolve a resposta que o handler antigo dava (200/201 com a conversa), que
 * só tem uso quando a rota processa na hora (sem fila) e na bancada; o worker
 * a ignora.
 */
import type { Processador } from '../fila/processadores.js'
import { buscarNomeEmSegundoPlano, podeTentarNome } from '../conversas/grupo.js'
import { contaDoToken } from '../conversas/conta.js'
import { resolverClientePorTelefone } from '../conversas/identificar.js'
import { digitos, ehLidSalvo, finalDoTelefone } from '../conversas/telefone.js'
import { T } from '../db/esquema.js'
import type { Tabela } from '../db/tabela.js'
import { agoraIso, falha, ok, uid, type Contexto, type Resposta } from '../nucleo/contexto.js'
import { atualizarOuLancar } from '../rotas/_comum.js'
import { triagem, type Dormir } from '../motor/triagem.js'
import { baixarEDecifrar } from './midia.js'
import type { MidiaRef } from './traduzir.js'

type Obj = Record<string, any>

/** O que a rota enfileira. */
export type DadosEntrada =
  | { tipo: 'mensagem'; conta: string; corpo: Obj; midia: MidiaRef | null; recebidoEm: string }
  | { tipo: 'reacao'; conta: string; alvoId: string; emoji: string; quemReagiu: string | null; recebidoEm: string }

export type OpcoesEntrada = { dormir?: Dormir }

const REABRE_MS = 7 * 24 * 60 * 60 * 1000
const CAMPOS_DA_CONVERSA = ['conversation_id', 'conversationId']

/** `_ehNomeProprio`: o PushName do próprio suporte nunca é nome de cliente. */
function ehNomeProprio(nome: unknown): boolean {
  const t = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
  return /^arara ?tech( suporte| support)?$/.test(t) || t === 'suporte arara tech' || t === 'suporte araratech'
}

const fone = (s: unknown) => digitos(s, 'nenhum')

/**
 * `_moverTudoEProvar`: move tudo o que aponta para `deId` e só diz `completo`
 * quando a última leitura filtrada voltou VAZIA. Sem o teto de 500 (mudança
 * nº 3) a primeira leitura já traz tudo; o laço continua para provar o vazio.
 * Uma gravação que falha (ex.: a mesma mensagem nas duas conversas, que o
 * índice único recusa) deixa a rodada sem mover tudo e a prova falha: a
 * duplicata é FECHADA, não apagada — o mesmo destino de lá quando algo sobrava.
 */
async function moverTudoEProvar(ctx: Contexto, t: Tabela, deId: string, paraId: string): Promise<{ movidas: number; completo: boolean }> {
  let movidas = 0
  for (const campo of CAMPOS_DA_CONVERSA) {
    let vazio = false
    for (let rodada = 0; rodada < 20; rodada++) {
      let linhas: Obj[]
      try {
        linhas = await t.buscar(ctx.db, { [campo]: deId })
      } catch {
        return { movidas, completo: false }
      }
      const deles = linhas.filter((l) => String(l[campo] || '') === String(deId))
      if (deles.length !== linhas.length) return { movidas, completo: false }
      if (!deles.length) { vazio = true; break }
      let naRodada = 0
      for (const l of deles) {
        const p: Obj = { [campo]: paraId }
        if (campo !== 'conversation_id') p.conversation_id = paraId
        try {
          if (await t.atualizar(ctx.db, l.id, p)) naRodada++
        } catch {
          /* conta como não movida */
        }
      }
      movidas += naRodada
      if (!naRodada) return { movidas, completo: false }
    }
    if (!vazio) return { movidas, completo: false }
  }
  return { movidas, completo: true }
}

/** Reação do cliente: o emoji vai para a mensagem alvo (pela id do WhatsApp). */
async function aplicarReacao(ctx: Contexto, d: Extract<DadosEntrada, { tipo: 'reacao' }>): Promise<void> {
  try {
    if (!d.alvoId) return
    let todas: Obj[] = []
    try { todas = await T.mensagens.buscar(ctx.db, { message_id: d.alvoId }) } catch { todas = [] }
    if (!todas.length) {
      // A reserva de lá lia TODAS as mensagens (até 500) e filtrava por
      // `message_id || messageId`: só casa quem tem a id em `messageId`.
      try { todas = await T.mensagens.buscar(ctx.db, { messageId: d.alvoId }) } catch { todas = [] }
    }
    for (const alvo of todas) {
      if (String(alvo.message_id || alvo.messageId || '') !== d.alvoId) continue
      let reacs: Obj[] = Array.isArray(alvo.reacoes) ? alvo.reacoes.slice() : []
      const de = 'cliente:' + (d.quemReagiu || '')
      reacs = reacs.filter((x) => String(x.por || '') !== de)
      if (d.emoji) reacs.push({ emoji: d.emoji, por: de, nome: d.quemReagiu, em: agoraIso(ctx) })
      await atualizarOuLancar(ctx.db, T.mensagens, 'WhatsAppMessage', alvo.id, { reacoes: reacs })
      break
    }
  } catch {
    /* reação perdida não derruba nada */
  }
}

/** A id da Avisa já está gravada? Então esta entrada já foi processada. */
async function jaProcessada(ctx: Contexto, messageId: unknown): Promise<boolean> {
  if (typeof messageId !== 'string' || !messageId) return false
  const r = await ctx.db.query('SELECT 1 FROM mensagens WHERE message_id = $1 LIMIT 1', [messageId])
  return r.rows.length > 0
}

export async function processarEntrada(ctx: Contexto, dados: DadosEntrada, opcoes: OpcoesEntrada = {}): Promise<Resposta> {
  if (dados.tipo === 'reacao') {
    await aplicarReacao(ctx, dados)
    return ok({ reacao: true })
  }

  const body: Obj = { ...dados.corpo }
  if (dados.midia) body.media_data = await baixarEDecifrar(ctx, dados.midia)
  const contaDaMensagem = dados.conta || 'default'
  const db = ctx.db

  let phone = String(body.phone || body.remote_jid || body.remoteJid || '').trim()
  if (!phone) return falha(400, 'phone required')
  // Mudança nº 1 (repetida) também na reentrega do worker: nada é refeito.
  if (await jaProcessada(ctx, body.message_id)) return ok({ repetida: true })

  const deNos = body.from_me === true
  const ehGrupoConv = body.grupo === true || /@g\.us$/i.test(phone)
  let contactName: string | null = ehGrupoConv
    ? String(body.group_name || '').trim() || null
    : deNos ? null : body.name || body.contact_name || body.contactName || null
  if (contactName && ehNomeProprio(contactName)) contactName = null
  const message = String(body.message || body.body || '').trim()
  // O instante em que o webhook chegou (lá, o `nowIso()` do começo do handler).
  const ts = dados.recebidoEm || agoraIso(ctx)

  let lid = ehGrupoConv ? '' : fone(body.lid)
  let semTelefone = !ehGrupoConv && ehLidSalvo(phone)
  if (semTelefone && !lid) lid = fone(phone)
  const idResult: Obj = ehGrupoConv
    ? { identified: false, client_user_id: null, unit_id: null, company_id: null, company_contact_id: null, clientUser: null, unit: null, company: null }
    : await resolverClientePorTelefone(ctx, phone, { comLid: true, lid })
  if (semTelefone) {
    let telCad = fone((idResult.legacyContact && idResult.legacyContact.whatsapp) || (idResult.clientUser && idResult.clientUser.whatsapp) || '')
    if (telCad.length === 10 || telCad.length === 11) telCad = '55' + telCad
    if (telCad.length === 12 || telCad.length === 13) { phone = telCad; semTelefone = false }
  }
  const dig = semTelefone ? '' : fone(phone)

  const abertaPorTelefone = (c: Obj) => {
    if (ehGrupoConv) return String(c.remote_jid || c.remoteJid || '') === phone
    if (!dig) return false
    const rj = String(c.remote_jid || c.remoteJid || '')
    if (ehLidSalvo(rj)) return false
    return rj === phone || fone(rj) === dig || finalDoTelefone(rj) === finalDoTelefone(phone)
  }
  const abertaPorLid = (c: Obj) => {
    if (!lid) return false
    if (fone(c.remote_lid || c.remoteLid) === lid) return true
    const rj = String(c.remote_jid || c.remoteJid || '')
    return ehLidSalvo(rj) && fone(rj) === lid
  }

  // Primeiro só as abertas; sem a do cliente, todas (a falha desta sobe).
  let abertasLidas: Obj[] = []
  try { abertasLidas = await T.conversas.buscar(db, { status: 'open' }) } catch { abertasLidas = [] }
  const temAberta = abertasLidas.some((c) => abertaPorTelefone(c) || abertaPorLid(c))
  const all = temAberta ? abertasLidas : await T.conversas.buscar(db)

  const abertas = all.filter((c) => String(c.status || 'open') !== 'closed')
  let open: Obj | null = null
  for (const c of abertas) if (!open && abertaPorTelefone(c)) open = c
  for (const c of abertas) if (!open && abertaPorLid(c)) open = c

  // Reabrir em vez de duplicar: fechada há até 7 dias.
  if (!open) {
    const fechadas = all.filter((c) => String(c.status || 'open') === 'closed' && (abertaPorTelefone(c) || abertaPorLid(c)))
    fechadas.sort((a, b) => (String(b.updated_at || b.updatedAt || '') < String(a.updated_at || a.updatedAt || '') ? -1 : 1))
    const ultima = fechadas[0]
    const quando = ultima ? new Date(ultima.resolved_at || ultima.resolvedAt || ultima.updated_at || ultima.updatedAt || 0).getTime() : 0
    if (ultima && quando && ctx.relogio.agora() - quando <= REABRE_MS) {
      const donoAnterior = ultima.assigned_to_id || ultima.assignedToId || null
      const reab: Obj = {
        status: 'open',
        phase: deNos && donoAnterior ? 'em_atendimento' : 'novo',
        assigned_to_id: deNos ? donoAnterior : null,
        resolved_at: null, close_reason_id: null, menu_node: null, updated_at: ts,
      }
      await atualizarOuLancar(db, T.conversas, 'WhatsAppConversation', ultima.id, reab)
      open = Object.assign({}, ultima, reab)
      abertas.push(open)
      try {
        await T.eventos.criar(db, {
          id: uid(ctx, 'wae'), conversation_id: open.id, type: 'reopened',
          from_value: 'closed', to_value: 'open', actor_id: null,
          note: deNos ? 'mensagem nossa pelo celular' : 'cliente voltou a escrever', created_at: ts,
        })
      } catch { /* registro é extra */ }
    }
  }

  let conv: Obj
  if (!open) {
    conv = (await T.conversas.criar(db, {
      id: uid(ctx, 'wac'),
      remote_jid: phone,
      remote_lid: lid || null,
      is_group: ehGrupoConv || undefined,
      contact_name: contactName,
      status: 'open',
      phase: 'novo',
      priority: 'medium',
      unread_count: message && !deNos ? 1 : 0,
      instance: body.instance || 'webhook',
      conta_id: String(body.conta_id || contaDaMensagem || 'default'),
      company_id: idResult.company_id,
      company_contact_id: idResult.company_contact_id,
      client_user_id: idResult.client_user_id,
      unit_id: idResult.unit_id,
      last_inbound_at: deNos ? null : ts,
      last_outbound_at: deNos ? ts : null,
      created_at: ts,
      updated_at: ts,
    }))!
  } else {
    const patch: Obj = { updated_at: ts }
    if (deNos) {
      patch.last_outbound_at = ts
      patch.unread_count = 0
      if (!(open.first_response_at || open.firstResponseAt)) patch.first_response_at = ts
    } else {
      patch.last_inbound_at = ts
      patch.unread_count = Number(open.unread_count || open.unreadCount || 0) + (message ? 1 : 0)
    }
    const nomeAtual = open.contact_name || open.contactName
    if (contactName && (!nomeAtual || ehNomeProprio(nomeAtual))) patch.contact_name = contactName
    if (ehGrupoConv && contactName && nomeAtual && nomeAtual !== contactName && open.nome_manual !== true) patch.contact_name = contactName
    const rjAberta = String(open.remote_jid || open.remoteJid || '')
    if (!semTelefone && ehLidSalvo(rjAberta)) patch.remote_jid = phone
    if (lid && fone(open.remote_lid || open.remoteLid) !== lid) patch.remote_lid = lid
    // Duplicatas do mesmo cliente são UNIDAS aqui (as quatro coleções provadas antes de apagar).
    if (!semTelefone && lid) {
      for (const dup of abertas) {
        if (String(dup.id) === String(open.id)) continue
        if (!abertaPorLid(dup) && !abertaPorTelefone(dup)) continue
        try {
          const pMsg = await moverTudoEProvar(ctx, T.mensagens, dup.id, open.id)
          const pEv = await moverTudoEProvar(ctx, T.eventos, dup.id, open.id)
          const pTag = await moverTudoEProvar(ctx, T.conversaTags, dup.id, open.id)
          const pNota = await moverTudoEProvar(ctx, T.notas, dup.id, open.id)
          if (pMsg.completo && pEv.completo && pTag.completo && pNota.completo) await T.conversas.apagar(db, dup.id)
          else await atualizarOuLancar(db, T.conversas, 'WhatsAppConversation', dup.id, { status: 'closed', phase: 'resolvido', unida_em: open.id, updated_at: ts })
        } catch { /* fusão perdida é reversível */ }
      }
    }
    if (!(open.client_user_id || open.clientUserId) && idResult.client_user_id) {
      patch.client_user_id = idResult.client_user_id
      patch.unit_id = idResult.unit_id
      patch.company_id = idResult.company_id || open.company_id || open.companyId
      if (idResult.company_contact_id) patch.company_contact_id = idResult.company_contact_id
    } else if (!(open.company_id || open.companyId) && idResult.company_id) {
      patch.company_id = idResult.company_id
      patch.unit_id = idResult.unit_id || open.unit_id || open.unitId
      patch.client_user_id = idResult.client_user_id
    }
    conv = await atualizarOuLancar(db, T.conversas, 'WhatsAppConversation', open.id, patch)
  }

  // Nome da NOSSA conta, aprendido da mensagem nossa (para "@nós").
  if (deNos && body.nome_da_conta) {
    try {
      const cfgN = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
      if (cfgN[0] && cfgN[0].waNomeDaConta !== body.nome_da_conta) {
        await ctx.plat.models.SystemSettings.update(cfgN[0].id, { waNomeDaConta: body.nome_da_conta })
      }
    } catch { /* extra */ }
  }
  // Quem respondeu pelo WhatsApp Web: `SystemSettings.waDispositivos`.
  const dispositivo = deNos && body.dispositivo != null ? String(body.dispositivo) : null
  let operador: { id: string; nome: string | null } | null = null
  if (dispositivo !== null) {
    try {
      const cfgD = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
      let mapa: any = (cfgD[0] && cfgD[0].waDispositivos) || {}
      if (typeof mapa === 'string') {
        try { mapa = JSON.parse(mapa) } catch { mapa = {} }
      }
      const pid = mapa && mapa[dispositivo] ? String(mapa[dispositivo]) : ''
      if (pid && ctx.plat.models.Profile) {
        const pd = (await ctx.plat.models.Profile.findById(pid)) as Obj | null
        if (pd && pd.active !== false) operador = { id: pid, nome: pd.full_name || pd.fullName || pd.name || pd.email || null }
      }
    } catch { operador = null }
  }
  // Grupo sem nome: carimba a tentativa e pergunta à Avisa. No worker não há
  // resposta HTTP a segurar, então a busca é aguardada (lá ia em segundo plano).
  if (ehGrupoConv && !(conv.contact_name || conv.contactName) && conv.nome_manual !== true && podeTentarNome(conv, ctx.relogio.agora())) {
    try {
      const patchNome = { nome_tentado_em: ts, updated_at: ts }
      await atualizarOuLancar(db, T.conversas, 'WhatsAppConversation', conv.id, patchNome)
      conv = Object.assign({}, conv, patchNome)
      await buscarNomeEmSegundoPlano(ctx, conv.id, phone, contaDoToken(conv) || contaDaMensagem)
    } catch { /* extra */ }
  }

  // ── O eco da nossa própria resposta (`local_…`, texto puro, 10 min) ──────
  const ecoTemMidia = !!(body.tem_midia_crua || body.media_type || body.mediaType || body.media_data || body.mediaData || body.media_url || body.mediaUrl)
  const ecoEhTextoPuro = body.texto_puro === true
  let jaGravada: Obj | null = null
  if (message && deNos && ecoEhTextoPuro && !ecoTemMidia) {
    try {
      let candidatas: Obj[] = []
      // Lá, a primeira página (500) da conversa; aqui, a conversa inteira.
      try { candidatas = await T.mensagens.buscar(db, { conversation_id: conv.id }) } catch { candidatas = [] }
      let jaExisteOId = false
      if (body.message_id) {
        for (const l of candidatas) {
          if (l && String(l.message_id || l.messageId || '') === String(body.message_id)) { jaExisteOId = true; break }
        }
      }
      const agoraMs = ctx.relogio.agora()
      const limite = agoraMs - 10 * 60 * 1000
      const teto = agoraMs + 60 * 1000
      const servem: Obj[] = []
      for (const cand of candidatas) {
        if (!cand || String(cand.conversation_id || cand.conversationId || '') !== String(conv.id)) continue
        if ((cand.from_me != null ? cand.from_me : cand.fromMe) !== true) continue
        if (String(cand.message_id || cand.messageId || '').indexOf('local_') !== 0) continue
        if (String(cand.body || '') !== String(message)) continue
        if (cand.media_data || cand.media_type || cand.media_url) continue
        const quando = new Date(cand.timestamp || cand.created_at || cand.createdAt || 0).getTime()
        if (!isFinite(quando) || quando < limite || quando > teto) continue
        servem.push(cand)
      }
      if (servem.length === 1 && !jaExisteOId) jaGravada = servem[0]
    } catch { jaGravada = null }
  }
  let casou = false
  if (jaGravada) {
    try {
      casou = !!(await T.mensagens.atualizar(db, jaGravada.id, {
        message_id: body.message_id || jaGravada.message_id,
        sender_device: dispositivo,
        sender_jid: body.sender_jid || jaGravada.sender_jid || null,
      }))
    } catch {
      casou = false
    }
  }
  if (!casou && message) {
    const criada = await T.mensagens.criar(db, {
      id: uid(ctx, 'wam'),
      conversation_id: conv.id,
      message_id: body.message_id || 'in_' + ctx.relogio.agora(),
      from_me: body.from_me === true,
      sender_name: deNos ? (operador ? operador.nome : null) : body.participante || contactName,
      sender_device: dispositivo,
      sender_jid: body.sender_jid || null,
      body: message,
      media_url: body.media_url || body.mediaUrl || null,
      media_data: body.media_data || null,
      media_type: body.media_type || body.mediaType || null,
      timestamp: ts,
      created_at: ts,
    }, { ignorarConflito: true })
    // Já existia (reentrega concorrente): os efeitos abaixo já aconteceram.
    if (!criada) return ok({ repetida: true })
  }

  // ── Resposta pelo celular/WhatsApp Web assume a conversa sem dono ────────
  if (deNos && !ehGrupoConv && !(conv.assigned_to_id || conv.assignedToId)) {
    try {
      const linhasCfg = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
      const padrao = operador ? operador.id : String((linhasCfg[0] && linhasCfg[0].waOperadorPadraoId) || '').trim()
      const perfilPadrao = padrao && ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(padrao)) as Obj | null) : null
      if (perfilPadrao && perfilPadrao.active !== false) {
        const patchDono: Obj = { assigned_to_id: padrao, assigned_at: ts, menu_node: null, updated_at: ts }
        const faseAtual = String(conv.phase || 'novo')
        if (faseAtual === 'novo' || faseAtual === 'triagem') patchDono.phase = 'em_atendimento'
        if (!(conv.first_response_at || conv.firstResponseAt)) patchDono.first_response_at = ts
        await atualizarOuLancar(db, T.conversas, 'WhatsAppConversation', conv.id, patchDono)
        conv = Object.assign({}, conv, patchDono)
        await T.eventos.criar(db, {
          id: uid(ctx, 'wae'), conversation_id: conv.id, type: 'assigned',
          from_value: null, to_value: padrao, actor_id: null,
          note: operador ? 'resposta pelo WhatsApp Web — dispositivo ' + dispositivo : 'resposta pelo celular/WhatsApp Web — operador padrão',
          created_at: ts,
        })
      }
    } catch { /* extra */ }
  }

  // Triagem: grupo não passa por menu nem rodízio. Falha do motor não desfaz a gravação.
  try {
    if (body.from_me !== true && !(conv.is_group || conv.isGroup) && !ehGrupoConv) {
      await triagem(ctx, conv, message, { deNos: false, dormir: opcoes.dormir })
    }
  } catch { /* o motor nunca derruba a entrada */ }

  // Escrituração da espera, com o estado FINAL da conversa (relido).
  try {
    if (body.from_me !== true && !(conv.is_group || conv.isGroup) && !ehGrupoConv) {
      const cEsp = (await T.conversas.porId(db, conv.id)) || conv
      const agoraEsp = agoraIso(ctx)
      const faseEsp = String(cEsp.phase || 'novo')
      const pausaEsp = String(cEsp.robo_pausado_ate || cEsp.roboPausadoAte || '')
      if (!(cEsp.is_group || cEsp.isGroup)
        && !(cEsp.assigned_to_id || cEsp.assignedToId)
        && (faseEsp === 'novo' || faseEsp === 'triagem')
        && !cEsp.aguardando_desde
        && !cEsp.menu_node && !(cEsp.fluxo_esperando_desde || cEsp.fluxoEsperandoDesde)
        && !(pausaEsp && pausaEsp > agoraEsp)) {
        await T.conversas.atualizar(db, conv.id, { aguardando_desde: agoraEsp, updated_at: agoraEsp })
      }
    }
  } catch { /* contabilidade é extra */ }

  const rotulo = (identificado: boolean, nome: unknown, sim: string, nao: string) => (identificado ? nome || sim : nao)
  return ok({
    id: conv.id,
    remote_jid: conv.remote_jid || phone,
    identified: idResult.identified,
    client_user_id: conv.client_user_id || idResult.client_user_id,
    unit_id: conv.unit_id || idResult.unit_id,
    company_id: conv.company_id || idResult.company_id,
    identification: {
      identified: idResult.identified,
      labelUser: rotulo(idResult.identified, idResult.clientUser && idResult.clientUser.name, 'Identificado', 'Não identificado'),
      labelUnit: rotulo(idResult.identified, idResult.unit && idResult.unit.name, '—', 'Não identificada'),
      labelCompany: rotulo(idResult.identified, idResult.company && idResult.company.name, '—', 'Não identificado'),
    },
    clientUser: idResult.clientUser,
    unit: idResult.unit,
    company: idResult.company,
  }, open ? 200 : 201)
}

/** O processador do tipo `entrada` (o orquestrador registra em `fila/processadores.ts`). */
export const processadorEntrada: Processador = async (ctx, dados) => {
  await processarEntrada(ctx, dados as DadosEntrada)
}
