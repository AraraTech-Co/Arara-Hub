// =============================================================================
// Link direto para um cartão do Kanban Dev: /admin/kanban-dev/?cardId=<id>.
//
// Regra pura, fora da tela, como os filtros e a ordenação. O endereço leva o ID
// do cartão, não o código: o código serve para buscar (`?q=`), o ID para abrir.
// =============================================================================

const CHAVE = 'cardId'

export function cardIdDaUrl(search: string): string {
  const id = (new URLSearchParams(search).get(CHAVE) || '').trim()
  return id.length <= 100 ? id : ''
}

/** Põe ou tira o cartão da query string, preservando filtros, produtos e ordem. */
export function cardIdNaUrl(search: string, id: string | null): string {
  const p = new URLSearchParams(search)
  p.delete(CHAVE)
  if (id) p.set(CHAVE, id)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export type PassoDoLink<T> =
  | { tipo: 'nada' }
  | { tipo: 'abrir'; card: T }
  | { tipo: 'buscar_arquivados' }
  | { tipo: 'nao_encontrado' }

/**
 * O que fazer com o cartão pedido no endereço, depois que o quadro carregou.
 * Aplicado arquivado fica fora da primeira leitura: havendo algum escondido,
 * busca com eles antes de dizer que não achou. Nunca devolve outro cartão.
 */
export function passoDoLink<T extends { id: string }>(
  pedido: string,
  quadro: { cards: T[]; comArquivados: boolean; ocultos: number } | null,
): PassoDoLink<T> {
  if (!pedido || !quadro) return { tipo: 'nada' }
  const card = quadro.cards.find((c) => c.id === pedido)
  if (card) return { tipo: 'abrir', card }
  if (!quadro.comArquivados && quadro.ocultos > 0) return { tipo: 'buscar_arquivados' }
  return { tipo: 'nao_encontrado' }
}
