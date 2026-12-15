/**
 * Configuração e texto dos avisos do plantão e do backup (21/10/2026).
 *
 * Bloco idêntico (mesmo hash) em 485, 490l, 490m e nas três rotas de avisos
 * (GET/PUT /whatsapp/avisos, POST /whatsapp/avisos/previa); `_AV_EXEMPLO`,
 * `_avPreviaDe`, `_avErroDoTexto`, `_avResposta` e `_avSoAdmin` só nas três
 * de avisos.
 */
import type { Contexto, Resposta } from '../nucleo/contexto.js'
import { falha } from '../nucleo/contexto.js'
import { RANK, sessaoDoPortal } from '../nucleo/guarda.js'

type Obj = Record<string, any>
export type ChaveAviso = 'texto_uma' | 'texto_varias' | 'texto_backup'
const CHAVES: ChaveAviso[] = ['texto_uma', 'texto_varias', 'texto_backup']

export const AV_PADRAO: Record<ChaveAviso, string> = {
  texto_uma: 'Plantão Arara Tech: {{nome}} (desde {{desde}}) aguarda atendimento.',
  texto_varias: 'Plantão Arara Tech: {{quantas}} conversas aguardam atendimento.\n\n{{lista}}',
  texto_backup: 'Plantão Arara Tech: {{quem_pediu}} pede intervenção técnica — {{nome}} ({{empresa}})',
}
export const AV_VARIAVEIS: Record<ChaveAviso, string[]> = {
  texto_uma: ['nome', 'desde'],
  texto_varias: ['quantas', 'lista'],
  texto_backup: ['quem_pediu', 'nome', 'empresa'],
}
export const AV_MAX_TEXTO = 600
export const AV_MAX_PRAZO = 240
export const AV_LEMBRETES = 3
export const AV_INTERVALO_MIN = 5
export const AV_EXEMPLO: Record<ChaveAviso, { valores: Obj; sufixo: string }> = {
  texto_uma: { valores: { nome: 'Maria Silva', desde: '18:12' }, sufixo: '\n\nhttps://suporte.arara-tech.com/inbox?c=exemplo' },
  texto_varias: {
    valores: { quantas: 5, lista: '• Maria Silva (desde 18:12)\n• João Pereira (desde 18:20)\n• Padaria Sol (desde 18:31)\n• e mais 2' },
    sufixo: '\n\nhttps://suporte.arara-tech.com/inbox',
  },
  texto_backup: { valores: { quem_pediu: 'Carlos', nome: 'Maria Silva', empresa: 'Mercado Central' }, sufixo: '\n\nhttps://suporte.arara-tech.com/inbox?c=exemplo' },
}

export type ConfigAvisos = { prazo_min: number | null } & Record<ChaveAviso, string>

/** `_avSubstituir`: troca só as variáveis daquele texto; valor nulo vira "". */
export function avSubstituir(modelo: unknown, chave: ChaveAviso, valores: Obj): string {
  return String(modelo).replace(/\{\{\s*([A-Za-z_]+)\s*\}\}/g, (m, nome: string) => {
    if (AV_VARIAVEIS[chave].indexOf(nome) < 0) return m
    const v = valores[nome]
    return v == null ? '' : String(v)
  })
}

/** `_avLimpar`: tira o "( desde )" que sobra quando a hora veio vazia. */
export function avLimpar(s: string): string {
  return s.replace(/\s*\(\s*(?:desde)?\s*\)/g, '')
}

/** `_avRenderizar`: o texto configurado; vazio ou com chave sobrando, o padrão. */
export function avRenderizar(chave: ChaveAviso, modelo: unknown, valores: Obj): string {
  const t = String(modelo == null ? '' : modelo)
  let saida = t.trim() ? avLimpar(avSubstituir(t, chave, valores)) : ''
  if (!saida.trim() || /\{\{|\}\}/.test(saida)) saida = avLimpar(avSubstituir(AV_PADRAO[chave], chave, valores))
  return saida
}

/** `_avLerConfig`: a configuração de `SystemSettings.wa_avisos` (objeto ou JSON), validada. */
export function avLerConfig(linha: Obj | null | undefined): ConfigAvisos {
  let g: any = linha && (linha.wa_avisos || linha.waAvisos)
  if (typeof g === 'string') {
    try { g = JSON.parse(g) } catch { g = null }
  }
  const cfg: ConfigAvisos = { prazo_min: null, texto_uma: AV_PADRAO.texto_uma, texto_varias: AV_PADRAO.texto_varias, texto_backup: AV_PADRAO.texto_backup }
  if (g && typeof g === 'object') {
    // `null` (vazio) e `0` (na hora) são coisas diferentes: vazio deixa valer o prazo do card.
    if (typeof g.prazo_min === 'number' && isFinite(g.prazo_min) && g.prazo_min >= 0 && g.prazo_min <= AV_MAX_PRAZO) cfg.prazo_min = Math.round(g.prazo_min)
    for (const k of CHAVES) {
      if (typeof g[k] === 'string' && g[k].trim()) cfg[k] = g[k].slice(0, AV_MAX_TEXTO)
    }
  }
  return cfg
}

/** `_avConfig`: lê a primeira linha de `SystemSettings` (falha = sem linha). */
export async function avConfig(ctx: Pick<Contexto, 'plat'>): Promise<ConfigAvisos> {
  let linha: Obj | null = null
  try {
    linha = (((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[])[0] || null
  } catch {
    /* sem configuração */
  }
  return avLerConfig(linha)
}

/** `_avNaJanela`. */
export function avNaJanela(c: Obj, janela: unknown): boolean {
  return String(c.aviso_plantao_janela || '') === String(janela)
}

/** `_avContagem`: qual aviso é este na janela (1 = o primeiro). */
export function avContagem(c: Obj, janela: unknown): number {
  return (avNaJanela(c, janela) ? Number(c.aviso_plantao_n || 0) : 0) + 1
}

/** `_avDaVez`: primeiro aviso, ou lembrete (até 3) com 5 min desde o último. */
export function avDaVez(c: Obj, janela: unknown, agoraMs: number): boolean {
  const n = avNaJanela(c, janela) ? Number(c.aviso_plantao_n || 0) : 0
  if (!(n > 0)) return true
  if (n >= 1 + AV_LEMBRETES) return false
  const ultimo = new Date(String(c.aviso_plantao_em || '')).getTime()
  if (isNaN(ultimo)) return true
  return agoraMs - ultimo >= AV_INTERVALO_MIN * 60000
}

/** `_avCuidada`: robô pausado, ou já tem responsável que respondeu. */
export function avCuidada(c: Obj, agoraIso: string): boolean {
  const pausa = String(c.robo_pausado_ate || c.roboPausadoAte || '')
  if (pausa && pausa > agoraIso) return true
  return !!((c.assigned_to_id || c.assignedToId) && (c.first_response_at || c.firstResponseAt))
}

/** `_avHora`: "HH:MM" no fuso; sem fuso no texto, o ISO é lido como UTC. */
export function avHora(iso: unknown, fuso: string): string {
  const cru = String(iso || '').trim()
  const t = new Date(/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(cru) ? cru : cru + 'Z').getTime()
  if (isNaN(t)) return ''
  try {
    const partes = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t))
    let h = ''
    let m = ''
    for (const p of partes) {
      if (p.type === 'hour') h = p.value
      if (p.type === 'minute') m = p.value
    }
    return h && m ? h + ':' + m : ''
  } catch {
    return ''
  }
}

/** `_avPreviaDe`: o texto renderizado com o exemplo e o link. */
export function avPreviaDe(chave: ChaveAviso, texto: unknown): { texto: string; tamanho: number } {
  const e = AV_EXEMPLO[chave]
  const msg = avRenderizar(chave, texto, e.valores) + e.sufixo
  return { texto: msg, tamanho: msg.length }
}

/** `_avErroDoTexto`: a mensagem de erro do texto, ou `null`. */
export function avErroDoTexto(chave: ChaveAviso, texto: unknown): string | null {
  if (typeof texto !== 'string') return 'Texto inválido.'
  if (texto.length > AV_MAX_TEXTO) return 'O texto passa de ' + AV_MAX_TEXTO + ' caracteres.'
  const achadas = texto.match(/\{\{[^}]*\}\}/g) || []
  for (const a of achadas) {
    const nome = a.replace(/[{}\s]/g, '')
    if (nome.toLowerCase() === 'link') return 'O link da conversa é acrescentado automaticamente ao fim da mensagem; tire {{link}} do texto.'
    if (AV_VARIAVEIS[chave].indexOf(nome) < 0) {
      return 'A variável {{' + nome + '}} não existe neste texto. Use: ' + AV_VARIAVEIS[chave].map((v) => '{{' + v + '}}').join(', ') + '.'
    }
  }
  if (/\{\{|\}\}/.test(texto.replace(/\{\{[^}]*\}\}/g, ''))) return 'Há chaves {{ }} soltas no texto.'
  return null
}

/** `_avResposta`: o corpo das três rotas de avisos. */
export function avResposta(cfg: ConfigAvisos, extra?: Obj | null): Obj {
  const previa: Obj = {}
  for (const k of CHAVES) previa[k] = avPreviaDe(k, cfg[k])
  const d: Obj = { config: cfg, padrao: AV_PADRAO, variaveis: AV_VARIAVEIS, maximo: AV_MAX_TEXTO, maximo_prazo: AV_MAX_PRAZO, previa }
  if (extra) for (const k in extra) d[k] = extra[k]
  return d
}

/**
 * `_avSoAdmin`: só admin configura avisos. Usa a tabela de apelidos de 490n
 * (sem `vendedor`, diferente da de `nucleo/guarda.ts`; como os dois ficam
 * abaixo de admin, a resposta seria a mesma, mas a cópia é literal). Leitura
 * de perfil que falha LANÇA (lá não havia try).
 */
export async function avSoAdmin(ctx: Contexto): Promise<{ resposta: Resposta } | { quem: string }> {
  const u = (ctx.user || {}) as Obj
  const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
  if (!quem) return { resposta: falha(403, 'Requer sessão') }
  const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(quem)) as Obj | null) : null
  if (rankAdmin(perfil ? perfil.role : '') < RANK.admin) return { resposta: falha(403, 'Sem permissão') }
  return { quem }
}

/** O `_canon` de 490n (sem o apelido `vendedor`). */
function rankAdmin(role: unknown): number {
  const v = String(role || '').trim().toLowerCase()
  const APELIDOS: Record<string, string> = { master: 'admin', gerente: 'admin', member: 'support', agent: 'support' }
  const c = RANK[v] !== undefined ? v : APELIDOS[v] || ''
  return RANK[c] || 0
}
