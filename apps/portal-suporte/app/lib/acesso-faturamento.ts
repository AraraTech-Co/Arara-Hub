/**
 * Campo "Faturamento" em Membros → Editar membro.
 *
 * Não grava nada no Suporte: dá ou tira a membership da pessoa no app
 * `faturamento` da plataforma, pelas rotas `/v1/apps/faturamento/members`,
 * com o login de quem está na tela. Quem pode é a plataforma que decide (dono
 * do app ou membership `admin` nele); a tela só mostra o campo quando a leitura
 * da lista de membros responde, e some com 403 (não administra) ou 404 (o app
 * ainda não existe).
 *
 * O `userId` é o `id` do membro no Suporte, que é o `users.id` da plataforma —
 * o mesmo valor que vai na redefinição de senha.
 *
 * Desenho: docs/portal-suporte/2026-12-07-desenho-seletor-faturamento-v2.md
 */

export const SLUG_FATURAMENTO = 'faturamento'
export const PAPEL_FATURAMENTO = 'user'
export const AVISO_DESATIVADO_COM_ACESSO = 'Ainda tem acesso ao Faturamento'

export type MembroDoApp = { userId: string; role: string }

/** O que o campo mostra. `papel: null` = sem acesso. */
export type AcessoFaturamento =
  | { estado: 'conferindo' }
  | { estado: 'oculto' }
  | { estado: 'erro' }
  | { estado: 'pronto'; papel: string | null }

/** As três chamadas, com o login da pessoa. Em produção é o `arara` de `lib/arara/client`. */
export type ApiDeMembros = {
  membrosDoApp: (slug: string) => Promise<{ members?: MembroDoApp[] }>
  darAcessoAoApp: (slug: string, userId: string, role: string) => Promise<unknown>
  tirarAcessoDoApp: (slug: string, userId: string) => Promise<unknown>
}

function statusDe(e: unknown): number | undefined {
  const s = e && typeof e === 'object' ? (e as { status?: unknown }).status : undefined
  return typeof s === 'number' ? s : undefined
}

/** 403 (não administra o app) e 404 (o app não existe): o campo não aparece. */
export function campoSome(e: unknown): boolean {
  const s = statusDe(e)
  return s === 403 || s === 404
}

export function acessoDaLista(membros: MembroDoApp[] | undefined, userId: string): AcessoFaturamento {
  if (!Array.isArray(membros)) return { estado: 'erro' }
  const m = membros.find((x) => x && x.userId === userId)
  return { estado: 'pronto', papel: m ? String(m.role) : null }
}

export async function lerAcesso(api: ApiDeMembros, userId: string): Promise<AcessoFaturamento> {
  try {
    const r = await api.membrosDoApp(SLUG_FATURAMENTO)
    return acessoDaLista(r && r.members, userId)
  } catch (e) {
    return campoSome(e) ? { estado: 'oculto' } : { estado: 'erro' }
  }
}

export function rotuloDoAcesso(papel: string | null): string {
  if (papel === null) return 'Sem acesso'
  if (papel === PAPEL_FATURAMENTO) return 'Com acesso'
  return `Com acesso (${papel})`
}

/** Tirar quem tem papel diferente do padrão (um admin do app, por exemplo) pede confirmação. */
export function pedeConfirmacao(acesso: AcessoFaturamento, querAcesso: boolean): boolean {
  return !querAcesso && acesso.estado === 'pronto' && acesso.papel !== null && acesso.papel !== PAPEL_FATURAMENTO
}

/** Membro desativado no Suporte continua com o Faturamento: desativar não tira a membership. */
export function avisoDeDesativado(ativo: boolean | undefined, acesso: AcessoFaturamento): string | null {
  if (ativo !== false) return null
  return acesso.estado === 'pronto' && acesso.papel !== null ? AVISO_DESATIVADO_COM_ACESSO : null
}

/**
 * Dá ou tira o acesso e devolve o que a plataforma tem DEPOIS (relê a lista).
 * - Quem já é membro nunca é regravado: o POST é upsert e rebaixaria um admin.
 * - Tirar quem já não é membro (404) não é erro.
 * Falha do POST ou do DELETE lança; a tela volta ao valor lido.
 */
export async function trocarAcesso(
  api: ApiDeMembros,
  userId: string,
  querAcesso: boolean,
  atual: AcessoFaturamento,
): Promise<AcessoFaturamento> {
  if (atual.estado !== 'pronto') throw new Error('Acesso ao Faturamento ainda não foi lido')
  const temAcesso = atual.papel !== null
  if (querAcesso && !temAcesso) {
    await api.darAcessoAoApp(SLUG_FATURAMENTO, userId, PAPEL_FATURAMENTO)
  } else if (!querAcesso && temAcesso) {
    try {
      await api.tirarAcessoDoApp(SLUG_FATURAMENTO, userId)
    } catch (e) {
      if (statusDe(e) !== 404) throw e
    }
  } else {
    return atual
  }
  return lerAcesso(api, userId)
}
