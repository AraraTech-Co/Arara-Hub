/**
 * Ações que falam com a Avisa: responder (464), agir sobre uma mensagem
 * (490i), abrir conversa nova (490n) e chamar o backup técnico (490l).
 *
 * As chamadas saem pelo `ClienteAvisa` (mesma URL, cabeçalhos e corpo de
 * hoje). Cada rota continua decidindo sucesso do seu jeito:
 *   - 464 e 490i: `status >= 200 && < 300`;
 *   - 490n e 490l: `status < 300`;
 * e tratando a exceção de rede como tratava (464 devolve no corpo; 490n e
 * 490l contam como "sem resposta"; 490i deixa subir e vira 500).
 */
import type { Pool } from 'pg'
import { ClienteAvisa, formasDoNumero, type Citacao } from '../avisa/cliente.js'
import { T } from '../db/esquema.js'
import type { Linha } from '../db/tabela.js'
import { agoraIso, falha, ok, resposta, uid, type Contexto, type FetchResposta } from '../nucleo/contexto.js'
import { barrarPorConta, canonico, RANK, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { avConfig, avRenderizar } from '../conversas/avisos.js'
import { barrarPorContaPorId, contaDoToken, contaOuDefault, tokenDaConta } from '../conversas/conta.js'
import { serializarMensagem } from '../conversas/serializar.js'
import { digitos, numeroCanonico, telefoneDoPerfil } from '../conversas/telefone.js'
import { PADRAO, SO_DESATIVADO, atualizarOuLancar } from './_comum.js'
import { idDoJwt } from './acoes-conversa.js'

type Obj = Record<string, any>

const CONV = 'WhatsAppConversation'

function corpo(ctx: Contexto): Obj {
  return (ctx.body || {}) as Obj
}

function sucesso2xx(r: FetchResposta | null | undefined): boolean {
  return !!(r && r.status >= 200 && r.status < 300)
}

/**
 * Linhas cuja regra `String(a || b || … || "") === alvo` casa, na ordem do
 * `findMany` (mais nova gravação primeiro). Lê só as candidatas — o campo na
 * coluna (texto) ou em `extras` (o valor que não coube na coluna, ou o apelido)
 * — e a regra exata é aplicada por quem chama. Substitui as varreduras
 * `findMany({})` (mudança nº 3: o resultado é o da varredura sem teto).
 */
export async function candidatasPorCampos(db: Pool, tabela: 'mensagens' | 'eventos', campos: string[], alvo: string): Promise<Linha[]> {
  const t = tabela === 'mensagens' ? T.mensagens : T.eventos
  const partes: string[] = []
  for (const c of campos) {
    if (!/^[A-Za-z_]+$/.test(c)) throw new Error('campo inválido: ' + c)
    if (c in t.colunas) partes.push(`"${c}" = $1`)
    partes.push(`extras->>'${c}' = $1`)
  }
  const r = await db.query(`SELECT * FROM ${tabela} WHERE ${partes.join(' OR ')} ORDER BY seq DESC`, [alvo])
  return r.rows.map((row) => t.paraObjeto(row))
}

// ── 464: responder ──────────────────────────────────────────────────────────

const ANEXO_TIPOS_WA: Record<string, 1> = {
  'image/jpeg': 1, 'image/jpg': 1, 'image/png': 1, 'image/gif': 1, 'image/webp': 1,
  'video/mp4': 1, 'video/webm': 1, 'video/quicktime': 1,
  'audio/mpeg': 1, 'audio/mp3': 1, 'audio/wav': 1, 'audio/ogg': 1, 'audio/webm': 1, 'audio/mp4': 1, 'audio/x-m4a': 1,
  'application/pdf': 1,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 1,
  'application/vnd.ms-excel': 1, 'text/csv': 1,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 1,
  'application/msword': 1, 'text/plain': 1, 'text/xml': 1, 'application/xml': 1,
  'application/octet-stream': 1,
}
const ANEXO_MAX_BYTES = 10 * 1024 * 1024

type Anexo = { erro: string } | { mime: string; base64: string; dataUri: string; nome: string; bytes: number; erro?: undefined }

/** `_anexoDoCorpo`. */
function anexoDoCorpo(body: Obj): Anexo | null {
  const a = body && body.anexo && typeof body.anexo === 'object' ? body.anexo : null
  if (!a) return null
  const dados = String(a.dados || a.data_uri || '')
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(dados)
  if (!m) return { erro: 'Anexo inválido — esperado conteúdo em base64' }
  const mime = String(m[1] || '').toLowerCase().split(';')[0].trim()
  const b64 = m[2] || ''
  if (!ANEXO_TIPOS_WA[mime]) return { erro: 'Tipo de arquivo não aceito: ' + mime }
  const bytes = Math.floor((b64.replace(/=+$/, '').length * 3) / 4)
  if (bytes > ANEXO_MAX_BYTES) return { erro: 'Arquivo acima de 10 MB (' + Math.round(bytes / 1024 / 1024) + ' MB)' }
  if (!bytes) return { erro: 'Arquivo vazio' }
  return { mime, base64: b64, dataUri: 'data:' + mime + ';base64,' + b64, nome: String(a.nome || 'arquivo').slice(0, 120), bytes }
}

function familiaDoMime(mime: string): 'image' | 'audio' | 'video' | 'document' {
  if (mime.indexOf('image/') === 0) return 'image'
  if (mime.indexOf('audio/') === 0) return 'audio'
  if (mime.indexOf('video/') === 0) return 'video'
  return 'document'
}

/** `_ehLid`: telefone tem no máximo 13 dígitos; LID, 14 ou 15. */
function ehLid(d: unknown): boolean {
  return String(d || '').length > 13
}

/** `_telefoneValido`: 12 ou 13 dígitos, nunca LID, ou "". */
function telefoneValido(cru: unknown): string {
  const d = numeroCanonico(cru)
  return (d.length === 12 || d.length === 13) && !ehLid(d) ? d : ''
}

/** `_telefoneDoCadastro`: WhatsApp do cliente identificado na conversa (ClientUser, depois CompanyContact). */
async function telefoneDoCadastro(ctx: Contexto, conv: Obj): Promise<string | null> {
  const candidatos: unknown[] = []
  try {
    const cuId = conv.client_user_id || conv.clientUserId
    if (cuId && ctx.plat.models.ClientUser) {
      const cu = (await ctx.plat.models.ClientUser.findById(String(cuId))) as Obj | null
      if (cu) candidatos.push(cu.whatsapp, cu.phone)
    }
    const ccId = conv.company_contact_id || conv.companyContactId
    if (ccId && ctx.plat.models.CompanyContact) {
      const cc = (await ctx.plat.models.CompanyContact.findById(String(ccId))) as Obj | null
      if (cc) candidatos.push(cc.whatsapp, cc.phone)
    }
  } catch {
    /* sem cadastro */
  }
  for (const c of candidatos) {
    const n = numeroCanonico(c || '')
    if (n.length === 12 || n.length === 13) return n
  }
  return null
}

type Entrega = { ok: boolean; erro?: string }

/** `entregarArquivoNoWhatsApp`: não lança; a falha volta no corpo. */
async function entregarArquivo(ctx: Contexto, numero: string, anexo: Exclude<Anexo, { erro: string }>, contaId: string): Promise<Entrega> {
  // `_tokenDaConta` não lança (engole o erro do cofre): o "cofre indisponível"
  // de hoje é inalcançável, e `ctx.fetch` sempre existe.
  const avisa = await ClienteAvisa.daConta(ctx, contaId)
  if (!avisa) return { ok: false, erro: 'token do provedor não cadastrado' }
  const familia = familiaDoMime(anexo.mime)
  try {
    let r: FetchResposta
    if (familia === 'image') r = await avisa.enviarImagem(numero, anexo.dataUri)
    else if (familia === 'audio' && anexo.mime.indexOf('ogg') >= 0) r = await avisa.enviarAudio(numero, anexo.base64)
    else r = await avisa.enviarDocumento(numero, anexo.dataUri, anexo.nome)
    if (sucesso2xx(r)) return { ok: true }
    let det = r && typeof r.body === 'string' ? r.body : ''
    if (/^\s*(?:<!DOCTYPE|<html)/i.test(det)) det = 'o provedor devolveu uma pagina de erro'
    return { ok: false, erro: 'provedor recusou o arquivo (HTTP ' + (r && r.status) + ') ' + det.slice(0, 200) }
  } catch (e) {
    return { ok: false, erro: String((e && (e as Error).message) || e).slice(0, 200) }
  }
}

/** `entregarNoWhatsApp`: texto, com as duas formas do nono dígito; grupo pelo endpoint de grupo. */
async function entregarTexto(ctx: Contexto, numero: string, texto: string, citar: Citacao | null, contaId: string): Promise<Entrega> {
  const avisa = await ClienteAvisa.daConta(ctx, contaId)
  if (!avisa) return { ok: false, erro: 'token do provedor não cadastrado' }
  let formas = formasDoNumero(numero)
  try {
    let r: FetchResposta | null = null
    if (/@g\.us$/i.test(numero)) {
      r = await avisa.enviarTextoGrupo(numero, texto)
      if (sucesso2xx(r)) return { ok: true }
      formas = []
    }
    for (const f of formas) {
      r = await avisa.enviarTexto(f, texto, citar)
      if (sucesso2xx(r)) return { ok: true }
    }
    let det = r && typeof r.body === 'string' ? r.body : ''
    if (/^\s*(?:<!DOCTYPE|<html)/i.test(det)) {
      det = 'o provedor devolveu uma pagina de erro, nao uma resposta — costuma ser numero que nao existe no WhatsApp, instancia desconectada ou token trocado; confira em Desempenho WhatsApp'
    } else {
      det = det.slice(0, 200)
    }
    return { ok: false, erro: 'provedor recusou (HTTP ' + (r && r.status) + ') ' + det }
  } catch (e) {
    return { ok: false, erro: String((e && (e as Error).message) || e).slice(0, 200) }
  }
}

async function configuracao(ctx: Contexto): Promise<Obj[]> {
  return ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
}

/**
 * A mensagem citada (`_citar` de 464): pelo id do WhatsApp; sem nenhuma pelo
 * filtro, a varredura de reserva de hoje vira a leitura das candidatas (o id
 * em `extras`, como número, ou no apelido `messageId`) com a mesma regra.
 */
async function mensagemCitada(ctx: Contexto, citarId: string): Promise<Linha | null> {
  let lidas: Linha[] = []
  try { lidas = await T.mensagens.buscar(ctx.db, { message_id: citarId }) } catch { lidas = [] }
  if (!lidas.length) {
    try { lidas = await candidatasPorCampos(ctx.db, 'mensagens', ['message_id', 'messageId'], citarId) } catch { lidas = [] }
  }
  for (const m of lidas) {
    if (String(m.message_id || m.messageId || '') !== citarId) continue
    return m
  }
  return null
}

const ROTULO: Record<string, string> = { image: '[imagem enviada]', audio: '[áudio enviado]', video: '[vídeo enviado]', document: '[documento enviado]' }

const rota464: Rota = {
  metodo: 'POST', caminho: '/whatsapp', marca: '464 whatsapp POST /whatsapp (',
  guardas: PADRAO,
  async executar(ctx) {
    const body = corpo(ctx)
    const conversationId = body.conversationId || body.conversation_id
    let message = String(body.message || '').trim()
    const anexoOuErro = anexoDoCorpo(body)
    const citarId = String((body.responder_a && (body.responder_a.message_id || body.responder_a.id)) || '').trim()
    let citar: { stanzaId: string; participant: string | undefined; corpo: string; autor: unknown } | null = null
    if (anexoOuErro && anexoOuErro.erro) return falha(400, anexoOuErro.erro)
    const anexo = anexoOuErro as Exclude<Anexo, { erro: string }> | null
    const conv = await T.conversas.porId(ctx.db, String(conversationId))
    const barrado = await barrarPorConta(ctx, conv)
    if (barrado) return barrado
    if (!conv) return falha(404, 'Conversa não encontrada')
    if (!conversationId || (!message && !anexo)) return falha(400, 'conversationId e message (ou anexo) obrigatórios')

    const uidActor = idDoJwt(ctx) || (await sessaoDoPortal(ctx))
    const profile = uidActor && ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(uidActor)) as Obj | null) : null
    const sender = profile ? profile.full_name || profile.fullName || profile.name || profile.email || 'Atendente' : 'Atendente'

    // Assinatura do operador (14/10/2026): primeiro nome, nunca o e-mail.
    let assinaturaLigada = true
    try {
      if (((await configuracao(ctx))[0] || {}).waAssinaturaOperador === false) assinaturaLigada = false
    } catch { /* padrão ligado */ }
    let assinatura: string | null = null
    if (assinaturaLigada && profile) {
      const nomeReal = profile.full_name || profile.fullName || profile.name || ''
      const primeiro = String(nomeReal).replace(/[*\r\n]/g, ' ').trim().split(/\s+/)[0]
      if (primeiro) assinatura = '*' + primeiro + ' — Suporte Arara*\n'
    }
    if (assinatura && message) message = assinatura + message
    if (message && String(message).length > 4096) {
      return falha(400, 'A mensagem passa de 4096 caracteres com a assinatura (' + String(message).length + '). Encurte o texto ou mande em partes.')
    }

    if (citarId) {
      try {
        const mm = await mensagemCitada(ctx, citarId)
        if (mm) {
          const rj = String(conv.remote_jid || conv.remoteJid || '')
          const deNos = mm.from_me === true || mm.fromMe === true
          const grupoCit = /@g\.us$/i.test(rj) || conv.is_group === true || conv.isGroup === true
          let quemFalou = telefoneValido(mm.sender_jid || mm.senderJid)
          if (!quemFalou && !deNos && !grupoCit) {
            quemFalou = telefoneValido(rj.split('@')[0]) || (await telefoneDoCadastro(ctx, conv)) || ''
          }
          if (!quemFalou && deNos) {
            // Leitura das mensagens da conversa (hoje até 500; aqui todas, mudança nº 3).
            let irmas: Linha[] = []
            try { irmas = await T.mensagens.buscar(ctx.db, { conversation_id: conversationId }) } catch { irmas = [] }
            for (let i = 0; i < irmas.length && !quemFalou; i++) {
              if (irmas[i].from_me !== true && irmas[i].fromMe !== true) continue
              quemFalou = telefoneValido(irmas[i].sender_jid || irmas[i].senderJid)
            }
          }
          const corpoCitado = String(mm.body || '').replace(/^\*[^*\n]+\*\n/, '')
          citar = { stanzaId: citarId, participant: quemFalou ? quemFalou + '@s.whatsapp.net' : undefined, corpo: corpoCitado.slice(0, 200), autor: mm.sender_name || null }
        }
      } catch {
        citar = null
      }
    }

    const ts = agoraIso(ctx)
    const familiaAnexo = anexo ? familiaDoMime(anexo.mime) : null
    // `local_<ms>`: o índice único de message_id deixa esse prefixo de fora
    // (duas respostas no mesmo milissegundo não colidem); o eco do provedor
    // troca pelo id do WhatsApp.
    const saved = (await T.mensagens.criar(ctx.db, {
      id: uid(ctx, 'wam'),
      conversation_id: conversationId,
      message_id: 'local_' + ctx.relogio.agora(),
      from_me: true,
      sender_name: sender,
      body: message || (anexo ? ROTULO[familiaAnexo as string] : ''),
      media_url: null,
      media_data: anexo ? anexo.dataUri : null,
      media_type: anexo ? (familiaAnexo === 'document' ? 'document' : familiaAnexo) : null,
      media_name: anexo ? anexo.nome : null,
      citacao: citar ? { message_id: citar.stanzaId, corpo: citar.corpo, autor: citar.autor } : null,
      timestamp: ts,
      created_at: ts,
    }))!
    const patch: Obj = { updated_at: ts, last_outbound_at: ts, unread_count: 0 }
    if (!conv.first_response_at && !conv.firstResponseAt) patch.first_response_at = ts
    let pausaMin = 60
    try {
      const n = Number(((await configuracao(ctx))[0] || {}).waRoboPausaMin)
      if (isFinite(n) && n >= 0) pausaMin = n
    } catch { /* padrão 60 */ }
    if (pausaMin > 0) patch.robo_pausado_ate = new Date(ctx.relogio.agora() + pausaMin * 60000).toISOString()
    const quemResponde = uidActor || (await sessaoDoPortal(ctx))
    let atribuiuAgora = false
    const ehGrupoConv = /@g\.us$/i.test(String(conv.remote_jid || conv.remoteJid || '')) || conv.is_group === true || conv.isGroup === true
    if (quemResponde && !ehGrupoConv && !(conv.assigned_to_id || conv.assignedToId)) {
      patch.assigned_to_id = String(quemResponde)
      patch.assigned_at = ts
      const fase = String(conv.phase || 'novo')
      if (fase === 'novo' || fase === 'triagem') patch.phase = 'em_atendimento'
      patch.menu_node = null
      atribuiuAgora = true
    }
    await atualizarOuLancar(ctx.db, T.conversas, CONV, String(conversationId), patch)
    if (atribuiuAgora) {
      try {
        await T.eventos.criar(ctx.db, {
          id: uid(ctx, 'wae'), conversation_id: conversationId, type: 'assigned', from_value: null,
          to_value: String(quemResponde), actor_id: String(quemResponde), created_at: ts,
        })
      } catch { /* evento é rastro */ }
    }

    let citarEnvio: Citacao | null = citar
    let citacaoNaoEnviada = false
    if (citar && String(citar.stanzaId || '').indexOf('local_') === 0) {
      citarEnvio = null
      citacaoNaoEnviada = true
    } else if (citar && !citar.participant) {
      citarEnvio = null
      citacaoNaoEnviada = true
    }
    const rjCru = String(conv.remote_jid || conv.remoteJid || '')
    const numero = numeroCanonico(rjCru)
    const conta = contaDoToken(conv)
    let envio: Entrega
    let destino = /@g\.us$/i.test(rjCru) || conv.is_group || conv.isGroup ? rjCru : numero
    if (anexo) {
      const semTel = !destino || (!/@g\.us$/i.test(destino) && (/@lid$/i.test(rjCru) || ehLid(destino)))
      if (semTel) {
        const tel = await telefoneDoCadastro(ctx, conv)
        if (tel) destino = tel
      }
      envio = destino ? await entregarArquivo(ctx, destino, anexo, conta) : { ok: false, erro: 'conversa sem número utilizável' }
      if (envio.ok && message) {
        const txt = await entregarTexto(ctx, destino, message, null, conta)
        if (!txt.ok) envio = { ok: false, erro: 'arquivo enviado, mas a legenda não saiu: ' + txt.erro }
      }
    } else if (/@g\.us$/i.test(rjCru) || conv.is_group || conv.isGroup) {
      envio = await entregarTexto(ctx, rjCru, message, citarEnvio, conta)
    } else if (numero && (/@lid$/i.test(rjCru) || ehLid(numero))) {
      const doCadastro = await telefoneDoCadastro(ctx, conv)
      envio = doCadastro
        ? await entregarTexto(ctx, doCadastro, message, citarEnvio, conta)
        : { ok: false, erro: 'esta conversa chegou sem o número de telefone (o contato usa o identificador de privacidade do WhatsApp). Identifique o cliente no painel ao lado, com o WhatsApp cadastrado, para responder por aqui' }
    } else {
      envio = numero ? await entregarTexto(ctx, numero, message, citarEnvio, conta) : { ok: false, erro: 'conversa sem número utilizável' }
    }

    const saida = serializarMensagem(saved, { formato: 'completo', agora: agoraIso(ctx) }) as Obj
    saida.entregue = envio.ok
    if (citacaoNaoEnviada) saida.citacao_nao_enviada = true
    if (!envio.ok) saida.erro_entrega = envio.erro
    return ok(saida, 201)
  },
}

// ── 490i: reagir, editar, apagar ───────────────────────────────────────────

const rota490i: Rota = {
  metodo: 'POST', caminho: '/whatsapp/mensagem/:id/acao', marca: '490i whatsapp POST /whatsapp/mensagem/:id/acao (',
  guardas: SO_DESATIVADO,
  async executar(ctx) {
    const u = (ctx.user || {}) as Obj
    const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
    if (!quem) return falha(401, 'Requer sessão do portal')
    const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(quem)) as Obj | null) : null
    if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.support) return falha(403, 'Sem permissão')

    const msg = await T.mensagens.porId(ctx.db, String(ctx.params.id || ''))
    if (!msg) return falha(404, 'Mensagem não encontrada')
    const conv = await T.conversas.porId(ctx.db, String(msg.conversation_id || msg.conversationId || ''))
    const barrado = await barrarPorConta(ctx, conv)
    if (barrado) return barrado
    if (!conv) return falha(404, 'Conversa não encontrada')

    const body = corpo(ctx)
    const acao = String(body.acao || '').trim()
    const idWa = String(msg.message_id || msg.messageId || '')
    const daGente = (msg.from_me != null ? msg.from_me : msg.fromMe) === true
    if (!idWa || idWa.indexOf('local_') === 0 || idWa.indexOf('in_') === 0) {
      const idade = ctx.relogio.agora() - new Date((msg.timestamp || msg.created_at || msg.createdAt || 0) as string).getTime()
      const recente = isFinite(idade) && idade < 60 * 1000
      const temArquivo = !!(msg.media_data || msg.mediaData || msg.media_type || msg.mediaType)
      const porque = !daGente
        ? 'Mensagens recebidas do cliente não têm identificador para esta ação.'
        : temArquivo
          ? 'Respostas com arquivo não aceitam esta ação.'
          : recente
            ? 'A resposta acabou de sair e o WhatsApp ainda não confirmou: tente de novo em alguns segundos. Se continuar assim, esta resposta não vai aceitar a ação.'
            : 'Esta resposta não foi confirmada pelo WhatsApp, então não dá para agir sobre ela.'
      return falha(400, porque)
    }

    const rjCru = String(conv.remote_jid || conv.remoteJid || '')
    const ehGrupo = /@g\.us$/i.test(rjCru) || conv.is_group === true
    const destino = ehGrupo ? rjCru : digitos(rjCru, 'dispositivo')
    if (!destino) return falha(400, 'Conversa sem número utilizável')

    const avisa = await ClienteAvisa.daConta(ctx, contaDoToken(conv))
    if (!avisa) return falha(503, 'Provedor indisponível')
    const agora = agoraIso(ctx)
    // Exceção de rede NÃO é capturada (hoje também não): vira 500.

    if (acao === 'reagir') {
      const emoji = String(body.emoji == null ? '' : body.emoji).trim().slice(0, 8)
      const r = await avisa.reagir({
        number: destino, react: emoji, id: idWa, isFromMe: daGente,
        participant: digitos(msg.sender_jid || msg.senderJid, 'dispositivo') || digitos(rjCru, 'dispositivo'),
      })
      if (!sucesso2xx(r)) return falha(502, 'O provedor recusou a reação (HTTP ' + (r && r.status) + ')')
      let reacoes: Obj[] = Array.isArray(msg.reacoes) ? (msg.reacoes as Obj[]).slice() : []
      reacoes = reacoes.filter((x) => String(x.por || '') !== String(quem))
      if (emoji) reacoes.push({ emoji, por: String(quem), nome: (perfil && (perfil.full_name || perfil.fullName)) || null, em: agora })
      await atualizarOuLancar(ctx.db, T.mensagens, 'WhatsAppMessage', msg.id, { reacoes })
      return ok({ reacoes })
    }

    if (acao === 'editar') {
      if (!daGente) return falha(400, 'Só dá para editar mensagem enviada por nós')
      if (msg.media_data || msg.mediaData) return falha(400, 'Mensagem com arquivo não pode ser editada — apague e envie de novo')
      const novoTexto = String(body.message == null ? '' : body.message).trim()
      if (!novoTexto) return falha(400, 'Escreva o novo texto')
      const assinAtual = /^\*[^*\n]+\*\n/.exec(String(msg.body || ''))
      const textoParaOCliente = assinAtual ? assinAtual[0] + novoTexto : novoTexto
      if (textoParaOCliente.length > 4096) return falha(400, 'Texto muito longo')
      const quando = new Date((msg.timestamp || msg.created_at || msg.createdAt || 0) as string).getTime()
      if (quando && ctx.relogio.agora() - quando > 15 * 60 * 1000) {
        return falha(400, 'O WhatsApp só permite editar nos primeiros 15 minutos — apague e envie de novo')
      }
      const r3 = await avisa.editar(destino, idWa, textoParaOCliente)
      if (!sucesso2xx(r3)) {
        const det = r3 && typeof r3.body === 'string' ? r3.body.slice(0, 160) : ''
        return falha(502, 'O provedor recusou a edição (HTTP ' + (r3 && r3.status) + ') ' + det)
      }
      const corpoAtual = String(msg.body || '')
      const edicoes: Obj[] = Array.isArray(msg.edicoes) ? (msg.edicoes as Obj[]).slice() : []
      edicoes.push({ antes: corpoAtual, por: String(quem), em: agora })
      await atualizarOuLancar(ctx.db, T.mensagens, 'WhatsAppMessage', msg.id, { body: textoParaOCliente, editada: true, edicoes })
      return ok({ body: textoParaOCliente, editada: true })
    }

    if (acao === 'apagar') {
      if (!daGente) return falha(400, 'Só dá para apagar mensagem enviada por nós')
      const r2 = await avisa.apagar(destino, idWa)
      if (!sucesso2xx(r2)) return falha(502, 'O provedor recusou apagar (HTTP ' + (r2 && r2.status) + ')')
      await atualizarOuLancar(ctx.db, T.mensagens, 'WhatsAppMessage', msg.id, { apagada: true, apagada_por: String(quem), apagada_em: agora })
      return ok({ apagada: true })
    }

    return falha(400, 'Ação desconhecida: use reagir, editar ou apagar')
  },
}

// ── 490n: nova conversa iniciada pelo portal ───────────────────────────────

const MOTIVO: Record<string, string> = {
  vazio: 'Digite o número com DDD.',
  curto: 'Número curto demais. Use DDD + número, com 10 ou 11 dígitos.',
  longo: 'Número comprido demais para um telefone.',
  grupo: 'Este é um identificador de grupo. Grupos não podem ser iniciados pelo portal.',
  'sem-telefone': 'Este é um identificador interno do WhatsApp (LID), não um telefone.',
  proprio: 'Esse é o número da própria conta do portal: o robô conversaria consigo mesmo.',
}

function variantes(d0: unknown): string[] {
  const d = String(d0 == null ? '' : d0).replace(/\D/g, '')
  if (d.length === 13) return [d, d.slice(0, 4) + d.slice(5)]
  if (d.length === 12) return [d, d.slice(0, 4) + '9' + d.slice(4)]
  return d ? [d] : []
}

function normalizarTelefone(bruto: unknown): { ok: false; motivo: string } | { ok: true; valor: { digitos: string; jid: string; variantes: string[] } } {
  const cru = String(bruto == null ? '' : bruto).trim()
  if (!cru) return { ok: false, motivo: 'vazio' }
  if (/@g\.us$/i.test(cru)) return { ok: false, motivo: 'grupo' }
  if (/@lid$/i.test(cru)) return { ok: false, motivo: 'sem-telefone' }
  const d = cru.replace(/\D/g, '')
  if (!d) return { ok: false, motivo: 'vazio' }
  if (d.length < 10) return { ok: false, motivo: 'curto' }
  const comPais = d.length === 10 || d.length === 11 ? '55' + d : d
  if (comPais.length > 13) return { ok: false, motivo: 'longo' }
  if (comPais.length < 12) return { ok: false, motivo: 'curto' }
  return { ok: true, valor: { digitos: comPais, jid: comPais + '@s.whatsapp.net', variantes: variantes(comPais) } }
}

const rota490n: Rota = {
  metodo: 'POST', caminho: '/whatsapp/conversa/nova', marca: '490n whatsapp POST /whatsapp/conversa/nova (',
  guardas: SO_DESATIVADO,
  async executar(ctx) {
    const u = (ctx.user || {}) as Obj
    const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
    if (!quem) return falha(401, 'Requer sessão de usuário')
    let perfil: Obj | null = null
    try { perfil = (await ctx.plat.models.Profile.findById(quem)) as Obj | null } catch { /* sem perfil */ }
    const nivel = canonico(perfil ? perfil.role : '')
    if ((RANK[nivel] || 0) < RANK.support) return falha(403, 'Só a equipe de atendimento pode iniciar conversa')

    const body = corpo(ctx)
    const mensagem = String(body.message == null ? '' : body.message).trim()
    if (!mensagem) return falha(400, 'Escreva a primeira mensagem.')
    const r = normalizarTelefone(body.telefone || body.phone)
    if (!r.ok) return falha(400, MOTIVO[r.motivo] || 'Número inválido.')
    const alvo = r.valor

    let nossos: string[] = []
    try {
      for (const c of await T.contas.buscar(ctx.db)) {
        const numCru = String((c && c.numero) || '').replace(/\D/g, '')
        const num = numCru.length === 10 || numCru.length === 11 ? '55' + numCru : numCru
        if (num) nossos = nossos.concat(variantes(num))
      }
    } catch { nossos = [] }
    try {
      const cfg = (await configuracao(ctx))[0] || null
      const legCru = String((cfg && (cfg.waNumeroDaConta || cfg.wa_numero_da_conta)) || '').replace(/\D/g, '')
      const legado = legCru.length === 10 || legCru.length === 11 ? '55' + legCru : legCru
      if (legado) nossos = nossos.concat(variantes(legado))
    } catch { /* sem configuração */ }
    for (const n of nossos) if (alvo.variantes.indexOf(n) >= 0) return falha(400, MOTIVO.proprio)

    let achada: Obj | null = null
    for (let v = 0; v < alvo.variantes.length && !achada; v++) {
      try {
        const iguais = await T.conversas.buscar(ctx.db, { remote_jid: alvo.variantes[v] + '@s.whatsapp.net' })
        if (iguais.length) achada = iguais[0]
      } catch { /* segue */ }
    }
    if (achada) return ok({ id: achada.id, existente: true, telefone: alvo.digitos })

    const contaPedida = contaOuDefault(body.conta_id)
    if (contaPedida !== 'default') {
      let ativas: Obj[] = []
      try { ativas = await T.contas.buscar(ctx.db, { ativa: true }) } catch { ativas = [] }
      let existe = false
      for (const c of ativas) {
        if (String(c.id || '') === contaPedida && c.ativa !== false) { existe = true; break }
      }
      if (!existe) return falha(400, 'Conta de WhatsApp desconhecida ou desativada')
      const rankMeu = RANK[canonico(perfil ? perfil.role : '')] || 0
      const grants = (perfil && (perfil.feature_grants || perfil.featureGrants)) || []
      const pode = rankMeu >= RANK.admin || (Array.isArray(grants) && grants.indexOf('wa_conta_' + contaPedida) >= 0)
      if (!pode) return falha(403, 'Você não tem acesso a esta conta de WhatsApp')
    }

    const token = await tokenDaConta(ctx, contaPedida)
    if (!token) return falha(503, 'A conta de WhatsApp não está configurada.')
    const avisa = new ClienteAvisa(ctx, token)

    let desfecho: FetchResposta | null = null
    let usado: string | null = null
    let textoDoProvedor: string | null = null
    for (const variante of alvo.variantes) {
      let resp: FetchResposta | null = null
      try { resp = await avisa.enviarTexto(variante, mensagem) } catch { resp = null }
      if (resp && resp.status < 300) { desfecho = resp; usado = variante; break }
      if (resp) {
        desfecho = resp
        try {
          const cru = typeof resp.body === 'string' ? resp.body : JSON.stringify(resp.body || '')
          textoDoProvedor = String(cru || '').slice(0, 400) || null
        } catch { textoDoProvedor = null }
      }
    }
    if (!usado) {
      return resposta(502, {
        success: false,
        error: textoDoProvedor ? 'O WhatsApp recusou: ' + textoDoProvedor : 'O WhatsApp recusou o envio e não disse o motivo.',
        http: desfecho ? desfecho.status : null,
      })
    }

    const agora = agoraIso(ctx)
    const novaId = uid(ctx, 'wac')
    const conversa = {
      id: novaId,
      remote_jid: usado + '@s.whatsapp.net',
      status: 'open',
      phase: 'em_atendimento',
      assigned_to_id: quem,
      assigned_at: agora,
      contact_name: null,
      conta_id: contaPedida,
      last_outbound_at: agora,
      created_at: agora,
      updated_at: agora,
    }
    try { await T.conversas.criar(ctx.db, conversa) } catch {
      return falha(500, 'A mensagem foi enviada, mas a conversa não foi criada. Procure o número na lista antes de tentar de novo.')
    }
    const nomeDoPerfil = (perfil && (perfil.full_name || perfil.name)) || null
    try {
      await T.mensagens.criar(ctx.db, {
        id: uid(ctx, 'wam'), conversation_id: novaId, from_me: true, body: mensagem, sender_name: nomeDoPerfil,
        sender_id: quem, status: 'sent', created_at: agora,
      })
    } catch { /* a conversa já existe */ }
    try {
      await T.eventos.criar(ctx.db, {
        id: uid(ctx, 'cip'),
        conversation_id: novaId,
        kind: 'conversa_iniciada_pelo_portal',
        payload: JSON.stringify({
          por: quem,
          nome: nomeDoPerfil,
          telefone_digitado: String(body.telefone || body.phone || ''),
          telefone_usado: usado,
          variante_do_nono_digito: usado !== alvo.variantes[0],
          conta_id: conversa.conta_id,
          http: desfecho ? desfecho.status : null,
          recibo: 'a Avisa não confirma entrega',
        }),
        created_at: agora,
      })
    } catch { /* rastro */ }
    return ok({ id: novaId, existente: false, telefone: usado, conta_id: conversa.conta_id })
  },
}

// ── 490l: chamar o backup técnico ──────────────────────────────────────────

const PLANTAO_PADRAO: Record<string, string[][]> = {
  '1': [['18:00', '22:00']], '2': [['18:00', '22:00']], '3': [['18:00', '22:00']],
  '4': [['18:00', '22:00']], '5': [['18:00', '22:00']],
  '6': [['08:00', '22:00']], '0': [['08:00', '22:00']],
}

function emMin(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = parseInt(m[1], 10)
  const mi = parseInt(m[2], 10)
  if (h > 24 || mi > 59) return null
  return h * 60 + mi
}

/** `_relogio(fuso)` de 490l, sobre o relógio do contexto. */
function relogioNoFuso(agoraMs: number, fuso: string): { data: string; dia: number; minutos: number } {
  const base = new Date(agoraMs)
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(base)
    const p: Record<string, string> = {}
    for (const x of partes) p[x.type] = x.value
    const data = p.year + '-' + p.month + '-' + p.day
    return { data, dia: new Date(data + 'T00:00:00Z').getUTCDay(), minutos: (parseInt(p.hour, 10) % 24) * 60 + parseInt(p.minute, 10) }
  } catch {
    const d = new Date(base.getTime() - 3 * 3600 * 1000)
    const mm = String(d.getUTCMonth() + 1)
    const dd = String(d.getUTCDate())
    return {
      data: d.getUTCFullYear() + '-' + (mm.length < 2 ? '0' + mm : mm) + '-' + (dd.length < 2 ? '0' + dd : dd),
      dia: d.getUTCDay(), minutos: d.getUTCHours() * 60 + d.getUTCMinutes(),
    }
  }
}

function soData(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || '').trim())
  return m ? m[1] : null
}

function listaDeIds(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return []
    if (s[0] === '[') { try { return listaDeIds(JSON.parse(s)) } catch { return [] } }
    return [s]
  }
  return []
}

const rota490l: Rota = {
  metodo: 'POST', caminho: '/whatsapp/:id/backup', marca: '490l whatsapp POST /whatsapp/:id/backup (',
  guardas: SO_DESATIVADO,
  async executar(ctx) {
    const quem = idDoJwt(ctx) || (await sessaoDoPortal(ctx))
    if (!quem) return falha(401, 'Requer sessão de usuário')
    const id = String((ctx.params && ctx.params.id) || '')
    const barradoConta = await barrarPorContaPorId(ctx, id)
    if (barradoConta) return barradoConta
    let conv: Obj | null = null
    try { conv = await T.conversas.porId(ctx.db, id) } catch { conv = null }
    if (!conv) return falha(404, 'Conversa não encontrada')

    let perfil: Obj | null = null
    try { perfil = (await ctx.plat.models.Profile.findById(quem)) as Obj | null } catch { /* sem perfil */ }
    const nivel = canonico(perfil ? perfil.role : '')
    const dono = String(conv.assigned_to_id || conv.assignedToId || '')
    if (!dono) return falha(409, 'Esta conversa não tem atendente. O backup técnico é retaguarda de quem está atendendo.')
    const ehDono = dono && String(dono) === String(quem)
    const ehChefe = (RANK[nivel] || 0) >= RANK.admin
    if (!ehDono && !ehChefe) return falha(403, 'Só quem está atendendo esta conversa (ou um administrador) pode chamar o backup técnico.')

    let cfg: any = null
    try {
      const linhas = await configuracao(ctx)
      cfg = (linhas[0] || {}).waHorario || (linhas[0] || {}).wa_horario || null
      if (typeof cfg === 'string') cfg = JSON.parse(cfg)
    } catch { cfg = null }
    const fuso = String((cfg && (cfg.fuso || cfg.timezone)) || 'America/Sao_Paulo')
    const tabela = (cfg && cfg.plantao) || PLANTAO_PADRAO
    const rel = relogioNoFuso(ctx.relogio.agora(), fuso)
    const faixas = tabela[String(rel.dia)] || []
    let dentro = false
    let faixaAtual: unknown = null
    // Laço por índice, como lá: `faixas` vem da configuração e pode não ser lista.
    for (let i = 0; i < faixas.length; i++) {
      const f = faixas[i]
      const ini = emMin(f[0])
      const fim = emMin(f[1])
      if (ini === null || fim === null || fim <= ini) continue
      if (rel.minutos >= ini && rel.minutos < fim) { dentro = true; faixaAtual = f; break }
    }
    if (!dentro) return falha(409, 'O backup técnico só é chamado dentro da janela de plantão.')

    const ultimo = conv.aviso_backup_em || conv.avisoBackupEm || null
    if (ultimo) {
      const quando = new Date(ultimo).getTime()
      if (!isNaN(quando) && ctx.relogio.agora() - quando < 10 * 60000) {
        return falha(409, 'O backup técnico já foi avisado há menos de 10 minutos nesta conversa.', { avisado_em: ultimo })
      }
    }

    let linhasEsc: Obj[] = []
    try { linhasEsc = ((await ctx.plat.models.SupportSchedule.findMany({})) || []) as Obj[] } catch { linhasEsc = [] }
    let idsBackup: string[] = []
    for (const row of linhasEsc) {
      if (String(row.kind || '') !== 'plantao') continue
      if (soData(row.date) !== rel.data) continue
      idsBackup = listaDeIds(row.backup_ids || row.backupIds)
      break
    }
    const fila: Array<{ id: string; tel: string; nome: string | null }> = []
    for (const idB of idsBackup) {
      let p: Obj | null = null
      try { p = (await ctx.plat.models.Profile.findById(String(idB))) as Obj | null } catch { /* sem perfil */ }
      const tel = telefoneDoPerfil(p)
      if (tel) fila.push({ id: String(idB), tel, nome: (p && (p.full_name || p.name)) || null })
    }
    if (!fila.length) {
      return falha(409, idsBackup.length ? 'O backup técnico de hoje não tem telefone cadastrado.' : 'Não há backup técnico definido para hoje.')
    }

    const avB = await avConfig(ctx)
    const quemNome = (perfil && (perfil.full_name || perfil.name)) || 'Um atendente'
    const cliente = conv.contact_name || conv.contactName || String(conv.remote_jid || '').replace(/@.*$/, '')
    const empresa = conv.company_name || conv.companyName || null
    const texto = avRenderizar('texto_backup', avB.texto_backup, { quem_pediu: quemNome, nome: cliente, empresa: empresa || '' }) +
      '\n\nhttps://suporte.arara-tech.com/inbox?c=' + encodeURIComponent(conv.id)

    const token = await tokenDaConta(ctx, contaDoToken(conv))
    let enviado: { ok: boolean; status: number | null; motivo?: string } | null = null
    let destinatario: { id: string; tel: string; nome: string | null } | null = null
    if (token) {
      const avisa = new ClienteAvisa(ctx, token)
      for (let q = 0; q < fila.length && !(enviado && enviado.ok); q++) {
        destinatario = fila[q]
        for (const cand of formasDoNumero(destinatario.tel)) {
          let r: FetchResposta | null = null
          try { r = await avisa.enviarTexto(cand, texto) } catch { r = null }
          enviado = { ok: !!(r && r.status < 300), status: r ? r.status : null }
          if (enviado.ok) break
        }
      }
    } else {
      enviado = { ok: false, status: null, motivo: 'sem token' }
    }

    const agora = agoraIso(ctx)
    try { await T.conversas.atualizar(ctx.db, conv.id, { aviso_backup_em: agora, updated_at: agora }) } catch { /* segue */ }
    try {
      await T.eventos.criar(ctx.db, {
        id: 'avb_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 6),
        conversation_id: conv.id,
        kind: 'aviso_backup',
        payload: JSON.stringify({
          pediu: String(quem),
          para: destinatario ? destinatario.id : null,
          enviado: !!(enviado && enviado.ok),
          http: enviado ? enviado.status : null,
          faixa: faixaAtual,
          recibo: 'a Avisa não confirma entrega',
        }),
        created_at: agora,
      })
    } catch { /* rastro */ }

    return ok({
      avisado: destinatario ? { id: destinatario.id, nome: destinatario.nome } : null,
      enviado: !!(enviado && enviado.ok),
      avisado_em: agora,
      observacao: 'o provedor não confirma entrega; o envio fica registrado na conversa',
    })
  },
}

export const rotasDeAcoesDeEnvio: Rota[] = [rota464, rota490i, rota490n, rota490l]
