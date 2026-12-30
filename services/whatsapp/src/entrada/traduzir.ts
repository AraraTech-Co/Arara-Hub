/**
 * O começo de 485: entender o webhook da Avisa e decidir, SEM processar, o
 * que a requisição é. Tudo aqui roda na rota (antes de enfileirar), porque
 * decide a resposta imediata e a chave da conversa:
 *
 *   - o segredo do webhook (`avisa_webhook_secret`, na URL ou no corpo) e o
 *     `?k=` por conta — as duas recusas (403) acontecem antes de qualquer
 *     gravação, como lá;
 *   - a conta da mensagem (pelo `?k=`, ou pelo NOSSO número no payload);
 *   - broadcast e grupo desligado (ignorados), reação, "sem texto";
 *   - o corpo no formato simples que o resto do handler lia (`phone`, `lid`,
 *     `message`…), exceto `media_data`: o download e a decifração da mídia
 *     ficam para o worker (`entrada/midia.ts`), com a referência em `midia`.
 *
 * As funções são as do handler (`_obj`, `_str`, `_canon`, `_pedaco`, `_texto`,
 * `_temMidiaEmQualquerNivel`, `_soTextoSimples`, `_contaPeloK`,
 * `_contaPeloNumero`…), na mesma ordem de chamada.
 */
import { T } from '../db/esquema.js'
import type { Contexto } from '../nucleo/contexto.js'

type Obj = Record<string, any>

export const CONTA_DEFAULT = 'default'

export function obj(v: unknown): Obj | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null
}

export function str(...vs: unknown[]): string | null {
  for (const v of vs) if (typeof v === 'string' && v.trim()) return v.trim()
  return null
}

function canon(cru: unknown): string {
  const d = String(cru || '').replace(/@.*$/, '').replace(/\D/g, '')
  return d.length === 10 || d.length === 11 ? '55' + d : d
}

export function pedaco(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim()
  const o = obj(v)
  if (!o) return null
  return pedaco(o.text) || pedaco(o.caption) || pedaco(o.conversation)
    || pedaco(o.selectedRowId) || pedaco(o.selectedButtonId)
    || pedaco(o.selectedDisplayText) || pedaco(o.title)
}

const ENVELOPES = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'documentWithCaptionMessage', 'editedMessage', 'protocolMessage', 'deviceSentMessage']

/** `_texto`: o texto em qualquer das formas, abrindo até 4 envelopes. */
export function texto(m: Obj | null, prof = 0): string | null {
  if (!m || prof > 4) return null
  const direto = pedaco(m.conversation)
    || pedaco(m.extendedTextMessage) || pedaco(m.imageMessage)
    || pedaco(m.videoMessage) || pedaco(m.documentMessage)
    || pedaco(m.audioMessage) || pedaco(m.buttonsResponseMessage)
    || pedaco(m.templateButtonReplyMessage)
    || pedaco((obj(m.listResponseMessage) || {}).singleSelectReply)
    || pedaco((obj(m.interactiveResponseMessage) || {}).nativeFlowResponseMessage)
  if (direto) return direto
  for (const nome of ENVELOPES) {
    const e = obj(m[nome])
    if (!e) continue
    const t = texto(obj(e.message) || e, prof + 1)
    if (t) return t
  }
  return null
}

/** Campo, tipo gravado, rótulo sem legenda e a `info` do HKDF de cada mídia. */
export const MIDIAS: Array<[string, string, string, string]> = [
  ['imageMessage', 'image', '[imagem recebida]', 'WhatsApp Image Keys'],
  ['videoMessage', 'video', '[vídeo recebido]', 'WhatsApp Video Keys'],
  ['audioMessage', 'audio', '[áudio recebido]', 'WhatsApp Audio Keys'],
  ['pttMessage', 'audio', '[áudio recebido]', 'WhatsApp Audio Keys'],
  ['documentMessage', 'document', '[documento recebido]', 'WhatsApp Document Keys'],
  ['stickerMessage', 'sticker', '[figurinha recebida]', 'WhatsApp Image Keys'],
]

export function temMidiaEmQualquerNivel(o: unknown, prof = 0): boolean {
  if (!o || typeof o !== 'object' || prof > 6) return false
  const x = o as Obj
  for (const m of MIDIAS) if (x[m[0]]) return true
  for (const k of Object.keys(x)) {
    // `contextInfo` carrega a mensagem CITADA, não o conteúdo desta.
    if (k === 'contextInfo') continue
    const v = x[k]
    if (v && typeof v === 'object' && temMidiaEmQualquerNivel(v, prof + 1)) return true
  }
  return false
}

const CHAVES_DE_TEXTO_PURO: Obj = { conversation: 1, extendedTextMessage: 1, messageContextInfo: 1 }

/** `_soTextoSimples`: lista de PERMISSÃO (`!== 1`, para `toString` e cia. não passarem). */
export function soTextoSimples(o: unknown): boolean {
  if (!o || typeof o !== 'object') return false
  const ks = Object.keys(o)
  if (!ks.length) return false
  for (const k of ks) if (CHAVES_DE_TEXTO_PURO[k] !== 1) return false
  return !!(pedaco((o as Obj).conversation) || pedaco((o as Obj).extendedTextMessage))
}

/** A referência da mídia que o worker baixa e decifra. */
export type MidiaRef = { campo: string; tipo: string; rotulo: string; chaves: string; corpo: Obj }

export function acharMidia(msg: Obj): MidiaRef | null {
  for (const m of MIDIAS) {
    let corpo = obj(msg[m[0]])
    if (!corpo) {
      const env = obj(msg.ephemeralMessage) || obj(msg.viewOnceMessage) || obj(msg.viewOnceMessageV2)
      const dentro = env ? obj(env.message) : null
      if (dentro) corpo = obj(dentro[m[0]])
    }
    if (corpo) return { campo: m[0], tipo: m[1], rotulo: m[2], chaves: m[3], corpo }
  }
  return null
}

// ── Conta da mensagem (Fase 3b) ─────────────────────────────────────────────

export function igualEmTempoConstante(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (a.length !== b.length) return false
  let dif = 0
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return dif === 0
}

function comDdi(digitos: unknown): string {
  const d = String(digitos == null ? '' : digitos).replace(/\D/g, '')
  if (!d) return ''
  return d.length === 10 || d.length === 11 ? '55' + d : d
}

function variantesDoNono(digitos: unknown): string[] {
  const d = comDdi(digitos)
  if (d.length === 13) return [d, d.slice(0, 4) + d.slice(5)]
  if (d.length === 12) return [d, d.slice(0, 4) + '9' + d.slice(4)]
  return d ? [d] : []
}

/** `_contasAtivas`: `WaConta` com `ativa: true`; falha = nenhuma. */
async function contasAtivas(ctx: Pick<Contexto, 'db'>): Promise<Obj[]> {
  try {
    return await T.contas.buscar(ctx.db, { ativa: true })
  } catch {
    return []
  }
}

/** `_contaPeloK`: a conta cujo `avisa_webhook_token_<id>` é o `?k=`; nenhuma, `null`. */
export async function contaPeloK(ctx: Pick<Contexto, 'db' | 'plat'>, k: string): Promise<string | null> {
  if (!k) return null
  for (const c of await contasAtivas(ctx)) {
    const id = String(c.id || '')
    if (!id || id === CONTA_DEFAULT) continue
    let guardado: string | null = null
    try {
      guardado = await ctx.plat.secrets.get('avisa_webhook_token_' + id)
    } catch {
      /* sem segredo */
    }
    if (guardado && igualEmTempoConstante(String(guardado), String(k))) return id
  }
  return null
}

/** `_contaPeloNumero`: cruza as variantes do nono dígito dos DOIS lados. */
export async function contaPeloNumero(ctx: Pick<Contexto, 'db'>, digitos: string): Promise<string | null> {
  const formas = variantesDoNono(digitos)
  if (!formas.length) return null
  for (const c of await contasAtivas(ctx)) {
    const id = String((c || {}).id || '')
    if (!id) continue
    const doCadastro = variantesDoNono(String(c.numero || '').replace(/\D/g, ''))
    for (const d of doCadastro) for (const f of formas) if (d === f) return id
  }
  return null
}

// ── A tradução ──────────────────────────────────────────────────────────────

/** O que a rota faz com a requisição. */
export type Decisao =
  /** Resposta imediata, sem nada a processar (as recusas e os "ignorado"). */
  | { tipo: 'responder'; status: number; body: unknown }
  /** Reação: responde `{ reacao: true }` e o worker aplica. */
  | { tipo: 'reacao'; conta: string; chave: string; idAvisa: string | null; alvoId: string; emoji: string; quemReagiu: string | null }
  /** Mensagem: o corpo traduzido (o `ctx.body` que o resto de 485 lia). */
  | { tipo: 'mensagem'; conta: string; chave: string; idAvisa: string | null; corpo: Obj; midia: MidiaRef | null }

const recusa = (): Decisao => ({ tipo: 'responder', status: 403, body: { success: false, error: 'Token do webhook inválido' } })
const ignorado = (data: Obj): Decisao => ({ tipo: 'responder', status: 200, body: { success: true, data } })

const digs = (v: unknown) => String(v || '').split(/[:@]/)[0].replace(/\D/g, '')

/**
 * A chave da conversa (decide a partição da fila): conta + o `Chat` (em
 * conversa 1:1 ele é sempre o cliente, nos dois sentidos; em grupo, o grupo).
 * Limite conhecido: o mesmo cliente que chega uma vez pelo LID e outra pelo
 * telefone cai em duas chaves — e então em partições que podem rodar ao mesmo
 * tempo, que era o caso de TODA mensagem antes da fila.
 */
function chaveDaConversa(conta: string, chat: string): string {
  return conta + '|' + (digs(chat) || chat)
}

export async function traduzir(ctx: Contexto): Promise<Decisao> {
  const cru = (ctx.body || {}) as Obj
  if (cru.jsonData === undefined) return traduzirSimples(cru)

  // Fail-closed: sem segredo cadastrado, ou nenhuma origem batendo, recusa.
  // (Sem try: erro do cofre derrubava a requisição, e derruba.)
  const esperado = await ctx.plat.secrets.get('avisa_webhook_secret')
  const query = (ctx.query || {}) as Obj
  const origens = [query.token || '', cru.token || '']
  let confere = false
  for (const o of origens) if (esperado && String(o) === String(esperado)) confere = true
  if (!confere) return recusa()

  let conta = CONTA_DEFAULT
  const kDaUrl = String(query.k || query.K || '').trim()
  if (kDaUrl) {
    const achada = await contaPeloK(ctx, kDaUrl)
    if (!achada) return recusa()
    conta = achada
  }

  let payload: Obj | null = null
  try { payload = JSON.parse(cru.jsonData) } catch { payload = null }
  const ev = obj((payload || {}).event)
  const info = obj((ev || {}).Info) || {}
  if (conta === CONTA_DEFAULT) {
    const nossoCru = info.IsFromMe === true ? String(info.Sender || '') : String(info.RecipientAlt || info.Recipient || info.To || '')
    const nossosDigitos = nossoCru.replace(/@.*$/, '').replace(/:\d+$/, '').replace(/\D/g, '')
    if (nossosDigitos) {
      const porNumero = await contaPeloNumero(ctx, nossosDigitos)
      if (porNumero) conta = porNumero
    }
  }
  const msg = obj((ev || {}).Message) || {}

  const chat = str(info.Chat) || ''
  if (!chat || chat.indexOf('@broadcast') >= 0) return ignorado({ ignorado: 'broadcast' })
  const ehGrupo = info.IsGroup === true || /@g\.us$/i.test(chat)
  if (ehGrupo) {
    let ligados = false
    try {
      const cfg = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
      ligados = !!(cfg[0] && (cfg[0].waGruposEnabled === true || cfg[0].waGruposEnabled === 'true'))
    } catch {
      ligados = false
    }
    if (!ligados) return ignorado({ ignorado: 'grupo' })
  }

  const midia = acharMidia(msg)
  const chave = chaveDaConversa(conta, chat)
  const idAvisa = str(info.ID)

  const reacao = obj(msg.reactionMessage) || obj((obj(msg.ephemeralMessage) || {}).message && (obj(msg.ephemeralMessage)!.message || {}).reactionMessage)
  if (reacao) {
    const k = obj(reacao.key) || {}
    return {
      tipo: 'reacao', conta, chave, idAvisa,
      alvoId: str(k.ID, k.Id, k.id) || '',
      emoji: str(reacao.text, reacao.Text) || '',
      quemReagiu: str(info.PushName) || null,
    }
  }

  let t = texto(msg)
  if (!t && midia) t = midia.rotulo
  if (!t) return ignorado({ ignorado: 'sem texto' })

  const ehTel = (v: unknown) => /@s\.whatsapp\.net/i.test(String(v || ''))
  const ehLidJid = (v: unknown) => /@lid$/i.test(String(v || ''))
  const deNos = info.IsFromMe === true
  const nosso = deNos ? digs(info.Sender) : ''
  const naoENosso = (v: string) => !!v && (!nosso || digs(v) !== nosso)
  const alt = deNos ? '' : str(info.SenderAlt) || ''
  const remetente = deNos ? '' : str(info.Sender) || ''
  const destAlt = deNos ? str(info.RecipientAlt) || '' : ''
  const jid = ehTel(chat) ? chat
    : ehTel(alt) && naoENosso(alt) ? alt
    : ehTel(remetente) && naoENosso(remetente) ? remetente
    : ehTel(destAlt) && naoENosso(destAlt) ? destAlt
    : chat
  const lidDoCliente = ehLidJid(chat) ? digs(chat) : ''

  const corpo: Obj = {
    phone: ehGrupo ? chat : ehLidJid(jid) ? digs(jid) + '@lid' : canon(jid.split(/[:@]/)[0]),
    lid: ehGrupo ? '' : lidDoCliente,
    grupo: ehGrupo,
    participante: ehGrupo && !deNos ? str(info.PushName) : null,
    sender_jid: digs(info.Sender) || null,
    nome_da_conta: deNos ? str(info.PushName) : null,
    group_name: ehGrupo ? str(info.GroupName) : null,
    dispositivo: deNos ? ((/:(\d+)@/.exec(String(info.Sender || '')) || [])[1]) || '0' : null,
    name: str(info.PushName),
    message: t,
    message_id: str(info.ID),
    instance: 'avisa',
    conta_id: conta,
    from_me: info.IsFromMe === true,
    media_type: midia ? midia.tipo : null,
    // Preenchido pelo worker (download e decifração da mídia).
    media_data: null,
    tem_midia_crua: temMidiaEmQualquerNivel(msg),
    texto_puro: soTextoSimples(msg),
  }
  if (!String(corpo.phone || '').trim()) return { tipo: 'responder', status: 400, body: { success: false, error: 'phone required' } }
  return { tipo: 'mensagem', conta, chave, idAvisa, corpo, midia }
}

/**
 * O formato simples (sem `jsonData`): o corpo já é o que o resto lia. Sem
 * `phone`: 400, como lá — inclusive para `{ __tarefa: 'sem-resposta' }` vindo
 * de fora (o desvio do agendador não existe mais na rota).
 */
function traduzirSimples(corpo: Obj): Decisao {
  const phone = String(corpo.phone || corpo.remote_jid || corpo.remoteJid || '').trim()
  if (!phone) return { tipo: 'responder', status: 400, body: { success: false, error: 'phone required' } }
  const conta = String(corpo.conta_id || CONTA_DEFAULT)
  const lid = String(corpo.lid || '').replace(/\D/g, '')
  return {
    tipo: 'mensagem',
    conta,
    chave: conta + '|' + (lid || phone.replace(/\D/g, '') || phone),
    idAvisa: typeof corpo.message_id === 'string' && corpo.message_id ? corpo.message_id : null,
    corpo,
    midia: null,
  }
}
