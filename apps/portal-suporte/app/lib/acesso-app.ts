/**
 * Subseção "Aplicativos" em Membros → Editar membro → Permissões extras.
 *
 * Cada caixa dá ou tira a ENTRADA da pessoa num app da plataforma: a membership
 * em `/v1/apps/<slug>/members`, com o login de quem está na tela. Não grava nada
 * no Suporte. Quem pode é a plataforma que decide (dono do app ou membership
 * `admin` nele); a caixa só aparece quando a leitura da lista de membros
 * responde, e some com 403 (não administra) ou 404 (o app não existe).
 *
 * O papel lá dentro continua sendo o que o próprio app dá. A membership criada
 * aqui é sempre `user`, e quem já é membro nunca é regravado (o POST é upsert
 * e rebaixaria um admin).
 *
 * O `userId` é o `id` do membro no Suporte, que é o `users.id` da plataforma —
 * o mesmo valor que vai na redefinição de senha.
 *
 * Desenho: docs/portal-suporte/2026-12-08-desenho-aplicativos-em-permissoes-extras.md
 */

export const PAPEL_DE_ENTRADA = 'user'

export type Aplicativo = { slug: string; nome: string; descricao: string }

/**
 * Os apps com caixa. Um app só entra aqui quando a membership BASTA para a
 * pessoa entrar nele (sem caixa de enfeite). O Faturamento é o primeiro.
 */
export const APLICATIVOS: readonly Aplicativo[] = [
  {
    slug: 'faturamento',
    nome: 'Faturamento',
    descricao:
      'Dá acesso ao app de Faturamento pelo Hub, inclusive emitir nota fiscal em nome da empresa. Grava na hora, fora do Salvar.',
  },
  {
    slug: 'portal-crm',
    nome: 'CRM',
    descricao:
      'Dá acesso ao CRM pelo Hub. O papel lá dentro é o de Usuários do CRM; sem cadastro lá, entra como vendedor. Grava na hora, fora do Salvar.',
  },
  {
    slug: 'portal-horas',
    nome: 'Gestão de Horas',
    descricao:
      'Dá acesso ao Gestão de Horas pelo Hub. Sem cadastro no Horas, entra no nível mais baixo e sem tarifa até alguém completar o cadastro em Usuários do Horas. Grava na hora, fora do Salvar.',
  },
  {
    slug: 'central-gestao',
    nome: 'Central de Gestão',
    descricao:
      'Dá acesso à Central de Gestão pelo Hub: ver e mexer no quadro de decisões, no resumo e no marketing. Sem cadastro na Central, entra como membro. Grava na hora, fora do Salvar.',
  },
  {
    slug: 'portal-cursos',
    nome: 'Aprendizado',
    descricao:
      'Dá acesso ao Aprendizado pelo Hub. Quem tem acesso pode criar, editar e apagar cursos e aulas. Grava na hora, fora do Salvar.',
  },
]

/**
 * Os outros apps do Hub, que não têm caixa aqui, cada um com o motivo curto.
 * Desenho: docs/portal-suporte/2026-12-09-desenho-aplicativos-os-7-apps.md
 */
export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [
  { nome: 'Suporte', motivo: 'a entrada é este cadastro: o nível e o Desativar.' },
  { nome: 'AraraTech', motivo: 'é o site público, sem entrada por aqui.' },
]

export type MembroDoApp = { userId: string; role: string }

/** O que a caixa mostra. `papel: null` = sem acesso. */
export type AcessoAoApp =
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

/** 403 (não administra o app) e 404 (o app não existe): a caixa não aparece. */
export function campoSome(e: unknown): boolean {
  const s = statusDe(e)
  return s === 403 || s === 404
}

export function acessoDaLista(membros: MembroDoApp[] | undefined, userId: string): AcessoAoApp {
  if (!Array.isArray(membros)) return { estado: 'erro' }
  const m = membros.find((x) => x && x.userId === userId)
  return { estado: 'pronto', papel: m ? String(m.role) : null }
}

export async function lerAcesso(api: ApiDeMembros, slug: string, userId: string): Promise<AcessoAoApp> {
  try {
    const r = await api.membrosDoApp(slug)
    return acessoDaLista(r && r.members, userId)
  } catch (e) {
    return campoSome(e) ? { estado: 'oculto' } : { estado: 'erro' }
  }
}

/** Título da caixa: o nome do app, com o papel quando não é o de entrada. */
export function tituloDaCaixa(nome: string, papel: string | null): string {
  return papel !== null && papel !== PAPEL_DE_ENTRADA ? `${nome} (${papel})` : nome
}

/** Tirar quem tem papel diferente do de entrada (um admin do app, por exemplo) pede confirmação. */
export function pedeConfirmacao(acesso: AcessoAoApp, querAcesso: boolean): boolean {
  return !querAcesso && acesso.estado === 'pronto' && acesso.papel !== null && acesso.papel !== PAPEL_DE_ENTRADA
}

/** Membro desativado no Suporte continua com a entrada nos apps: desativar não tira a membership. */
export function avisoDeDesativado(ativo: boolean | undefined, acesso: AcessoAoApp, nome: string): string | null {
  if (ativo !== false) return null
  return acesso.estado === 'pronto' && acesso.papel !== null ? `Ainda tem acesso ao ${nome}` : null
}

/**
 * Dá ou tira o acesso e devolve o que a plataforma tem DEPOIS (relê a lista).
 * - Quem já é membro nunca é regravado: o POST é upsert e rebaixaria um admin.
 *   Por isso a lista é relida logo antes do POST, e não só ao abrir a caixa.
 * - Tirar quem já não é membro (404) não é erro.
 * Falha do POST ou do DELETE lança; a tela volta ao valor lido.
 */
export async function trocarAcesso(
  api: ApiDeMembros,
  slug: string,
  userId: string,
  querAcesso: boolean,
  atual: AcessoAoApp,
): Promise<AcessoAoApp> {
  if (atual.estado !== 'pronto') throw new Error('O acesso ao app ainda não foi lido')
  const temAcesso = atual.papel !== null
  if (querAcesso && !temAcesso) {
    // A leitura da tela pode estar velha: relê logo antes do POST.
    const agora = await lerAcesso(api, slug, userId)
    if (agora.estado !== 'pronto') throw new Error('Não foi possível conferir o acesso ao app')
    if (agora.papel !== null) return agora
    await api.darAcessoAoApp(slug, userId, PAPEL_DE_ENTRADA)
  } else if (!querAcesso && temAcesso) {
    try {
      await api.tirarAcessoDoApp(slug, userId)
    } catch (e) {
      if (statusDe(e) !== 404) throw e
    }
  } else {
    return atual
  }
  return lerAcesso(api, slug, userId)
}
