/**
 * Guardas de acesso, iguais às que os handlers antigos traziam embutidas.
 *
 * Cada rota declara a sua corrente, de fora para dentro, exatamente como o
 * `module.exports` do handler antigo a montava. Há seis correntes no módulo do
 * WhatsApp (levantadas em d515f41):
 *
 *   sessao('support') → controle('support') → rota    a maioria
 *   sessao('support') → controle('admin')   → rota    cadastros e editor de fluxo
 *   sessao('support')                       → rota    diagnóstico, IA, avisos
 *   sessao('user')    → controle('support') → rota    diagnóstico da Avisa (443, 449)
 *   desativado()                            → rota    rotas que conferem o resto por dentro
 *   (nenhuma)                               → rota    webhook e tarefas do agendador
 *
 * A semântica de cada uma, inclusive o que acontece quando a leitura do perfil
 * falha (o erro sobe e vira 500 em `controle`; vira "sem perfil" em `sessao`;
 * vira 503 em `desativado`), é a de hoje.
 */
import { falha, type Contexto, type Resposta } from './contexto.js'

export const RANK: Record<string, number> = { user: 10, support: 20, developer: 30, admin: 40 }
const APELIDOS: Record<string, string> = { master: 'admin', gerente: 'admin', member: 'support', agent: 'support', vendedor: 'user' }

export type Nivel = 'user' | 'support' | 'developer' | 'admin'

export function canonico(cru: unknown): string {
  const v = String(cru || '').trim().toLowerCase()
  if (RANK[v] !== undefined) return v
  return APELIDOS[v] || ''
}

export function rankDe(perfil: unknown): number {
  const role = perfil && typeof perfil === 'object' ? (perfil as { role?: unknown }).role : ''
  return RANK[canonico(role)] || 0
}

/** Lê o cabeçalho `x-portal-sessao` (`<id>.<verificador>`) e devolve o user_id da sessão válida. */
export async function sessaoDoPortal(ctx: Contexto): Promise<string | null> {
  try {
    const h = (ctx.headers && (ctx.headers['x-portal-sessao'] || ctx.headers['X-Portal-Sessao'])) || ''
    const partes = String(h).split('.')
    if (partes.length !== 2 || !partes[0] || !partes[1]) return null
    const S = ctx.plat.models.Sessao
    if (!S) return null
    const linha = (await S.findById('ses_' + partes[0])) as Record<string, unknown> | null
    if (!linha || linha.revogada === true) return null
    if (String(linha.verificador || '') !== partes[1]) return null
    if (linha.expira_em && new Date(String(linha.expira_em)).getTime() < ctx.relogio.agora()) return null
    return (linha.user_id as string) || null
  } catch {
    return null
  }
}

function idDoUser(ctx: Contexto): string | null {
  const u = (ctx.user || {}) as { id?: unknown; userId?: unknown }
  return (u.id as string) || (u.userId as string) || null
}

/** Quem chamou: a pessoa do JWT ou, sem ela, a da sessão do portal. */
export async function quemChamou(ctx: Contexto): Promise<string | null> {
  return idDoUser(ctx) || (await sessaoDoPortal(ctx))
}

export async function perfilDeQuemChamou(ctx: Contexto): Promise<Record<string, unknown> | null> {
  let quem: string | null = idDoUser(ctx)
  if (!quem) {
    try { quem = await sessaoDoPortal(ctx) } catch { quem = null }
  }
  if (!quem) return null
  try {
    return ((await ctx.plat.models.Profile?.findById(String(quem))) as Record<string, unknown>) ?? null
  } catch {
    return null
  }
}

export type Proximo = () => Promise<Resposta>
export type Guarda = (ctx: Contexto, proximo: Proximo) => Promise<Resposta>

/** `_gsComSessao`: exige pessoa, barra desativado e nível abaixo do mínimo. */
export function sessao(minimo: Nivel): Guarda {
  return async (ctx, proximo) => {
    const quem = await quemChamou(ctx)
    if (!quem) return falha(401, 'Requer sessão do portal')
    let p: Record<string, unknown> | null = null
    if (ctx.plat.models.Profile) {
      p = ((await ctx.plat.models.Profile.findById(quem).catch(() => null)) as Record<string, unknown>) ?? null
    }
    // Só `false` literal desativa: cadastro sem o campo é de antes dele existir.
    if (p && p.active === false) return falha(403, 'Acesso desativado', { desativado: true })
    if (rankDe(p) < RANK[minimo]) return falha(403, 'Sem permissão para esta operação')
    return proximo()
  }
}

/** `_comControleDeAcesso`: com pessoa, confere o nível (erro de leitura sobe). Sem pessoa, passa. */
export function controle(minimo: Nivel): Guarda {
  return async (ctx, proximo) => {
    const quem = await quemChamou(ctx)
    if (quem && ctx.plat.models.Profile) {
      const perfil = await ctx.plat.models.Profile.findById(quem)
      if (rankDe(perfil) < RANK[minimo]) return falha(403, 'Sem permissão para esta operação')
    }
    return proximo()
  }
}

/** `_dsBarra`: só barra quem está desativado; leitura que falha vira 503. */
export function desativado(): Guarda {
  return async (ctx, proximo) => {
    const quem = await quemChamou(ctx)
    if (quem && ctx.plat.models.Profile) {
      let p: Record<string, unknown> | null
      try {
        p = ((await ctx.plat.models.Profile.findById(quem)) as Record<string, unknown>) ?? null
      } catch {
        return falha(503, 'Não foi possível conferir o acesso')
      }
      if (p && p.active === false) return falha(403, 'Acesso desativado', { desativado: true })
    }
    return proximo()
  }
}

// ── Conta de WhatsApp (Fase 3c) ────────────────────────────────────────────

export function contaDaConversa(c: unknown): string {
  const o = (c || {}) as { conta_id?: unknown; contaId?: unknown }
  const t = String(o.conta_id || o.contaId || '').trim()
  return t || 'default'
}

/** Conta default: support+. Outra conta: admin, ou o grant `wa_conta_<id>`. */
export function podeVerConta(perfil: unknown, contaId: unknown): boolean {
  const rank = rankDe(perfil)
  const id = String(contaId || '').trim() || 'default'
  if (id === 'default') return rank >= RANK.support
  if (rank >= RANK.admin) return true
  const p = (perfil || {}) as { feature_grants?: unknown; featureGrants?: unknown }
  const g = p.feature_grants || p.featureGrants || []
  return Array.isArray(g) && g.indexOf('wa_conta_' + id) >= 0
}

/** `_barrarPorConta`: conversa ausente é 404; de outra conta sem acesso, 403; senão `null` (passa). */
export async function barrarPorConta(ctx: Contexto, conv: unknown): Promise<Resposta | null> {
  if (!conv) return falha(404, 'Conversa não encontrada')
  const conta = contaDaConversa(conv)
  if (conta === 'default') return null
  const perfil = await perfilDeQuemChamou(ctx)
  if (podeVerConta(perfil, conta)) return null
  return falha(403, 'Esta conversa é de outra conta de WhatsApp')
}
