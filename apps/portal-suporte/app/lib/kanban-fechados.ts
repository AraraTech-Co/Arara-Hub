/**
 * Fechados arquivados no Kanban de Suporte.
 *
 * O quadro recebe só os 50 fechados mais recentes; o servidor diz quantos ficaram
 * de fora em `fechados_ocultos`. O botão "Arquivados (N)" busca de novo com
 * `?arquivados=1`, que devolve todos. Nada é apagado.
 */

export const URL_DO_QUADRO = '/api/tickets/kanban'

export function urlDoQuadro(verArquivados: boolean): string {
  return verArquivados ? `${URL_DO_QUADRO}?arquivados=1` : URL_DO_QUADRO
}

/** Quantos fechados o servidor deixou de fora (0 quando o campo falta ou não é número). */
export function fechadosOcultos(res: unknown): number {
  const v = res && typeof res === 'object' ? (res as { fechados_ocultos?: unknown }).fechados_ocultos : undefined
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Texto do botão; `null` = o botão não aparece. */
export function rotuloDosArquivados(verArquivados: boolean, ocultos: number): string | null {
  if (verArquivados) return 'Ocultar arquivados'
  return ocultos > 0 ? `Arquivados (${ocultos})` : null
}
