// =============================================================================
// Produto do Kanban Dev — SGC / PDV / SGI (e NONE sem categoria).
// Constantes centralizadas para filtro, UI e atribuição por arraste.
// =============================================================================

export const DevProduto = {
  SGC: 'SGC',
  PDV: 'PDV',
  SGI: 'SGI',
  NONE: 'NONE',
} as const

export type DevProdutoId = (typeof DevProduto)[keyof typeof DevProduto]

/** Produtos atribuíveis (sem NONE). */
export const DEV_PRODUTOS = [DevProduto.SGC, DevProduto.PDV, DevProduto.SGI] as const
export type DevProdutoAtribuivel = (typeof DEV_PRODUTOS)[number]

export const DEV_PRODUTOS_PADRAO: DevProdutoAtribuivel[] = [...DEV_PRODUTOS]

/** Cores dos botões de filtro (Tailwind-friendly classes). */
export const DEV_PRODUTO_COR: Record<
  DevProdutoAtribuivel,
  { selecionado: string; desmarcado: string; dropAtivo: string }
> = {
  SGC: {
    selecionado: 'bg-blue-600 text-white border-blue-600',
    desmarcado: 'bg-transparent text-blue-600 border-blue-600 hover:bg-blue-600/10',
    dropAtivo: 'ring-2 ring-blue-500 ring-offset-2',
  },
  PDV: {
    selecionado: 'bg-red-600 text-white border-red-600',
    desmarcado: 'bg-transparent text-red-600 border-red-600 hover:bg-red-600/10',
    dropAtivo: 'ring-2 ring-red-500 ring-offset-2',
  },
  SGI: {
    selecionado: 'bg-green-600 text-white border-green-600',
    desmarcado: 'bg-transparent text-green-600 border-green-600 hover:bg-green-600/10',
    dropAtivo: 'ring-2 ring-green-500 ring-offset-2',
  },
}

const PRODUTOS_SET = new Set<string>(DEV_PRODUTOS)

export type CardComProduto = {
  product?: string | null
  github_repo?: string | null
}

/** Prefere `product`, cai em `github_repo`; inválido/vazio → NONE. */
export function produtoDoCard(card: CardComProduto): DevProdutoId {
  const cru = String(card.product || card.github_repo || '').trim().toUpperCase()
  if (PRODUTOS_SET.has(cru)) return cru as DevProdutoAtribuivel
  return DevProduto.NONE
}

/**
 * Seleção vazia → só cards NONE.
 * Com produtos → cards cujo produto está no conjunto (nunca NONE).
 */
export function cardPassaFiltroProduto(
  card: CardComProduto,
  selecionados: readonly DevProdutoId[],
): boolean {
  const p = produtoDoCard(card)
  if (selecionados.length === 0) return p === DevProduto.NONE
  return selecionados.includes(p)
}

export function isDevProdutoAtribuivel(v: string): v is DevProdutoAtribuivel {
  return PRODUTOS_SET.has(String(v || '').trim().toUpperCase())
}

/** Id droppable dos botões de produto no DndContext. */
export function droppableProdutoId(p: DevProdutoAtribuivel): string {
  return `produto:${p}`
}

export function produtoDoDroppableId(overId: string): DevProdutoAtribuivel | null {
  if (!overId.startsWith('produto:')) return null
  const p = overId.slice('produto:'.length)
  return isDevProdutoAtribuivel(p) ? (p as DevProdutoAtribuivel) : null
}

// ── URL ──────────────────────────────────────────────────────────────────────
const CHAVE = 'produto'

/**
 * Ausente → default (os 3).
 * `produto=NONE` (único) → seleção vazia (só sem categoria).
 * `produto=SGC&produto=PDV` → esses.
 */
export function produtosDaUrl(search: string): DevProdutoAtribuivel[] | null {
  const p = new URLSearchParams(search)
  if (!p.has(CHAVE)) return null
  const vals = p.getAll(CHAVE).map((v) => String(v || '').trim().toUpperCase())
  if (vals.length === 1 && vals[0] === DevProduto.NONE) return []
  const out: DevProdutoAtribuivel[] = []
  for (const v of vals) {
    if (isDevProdutoAtribuivel(v) && !out.includes(v)) out.push(v)
  }
  return out
}

export function produtosNaUrl(search: string, selecionados: readonly DevProdutoAtribuivel[]): string {
  const p = new URLSearchParams(search)
  p.delete(CHAVE)
  const todos =
    selecionados.length === DEV_PRODUTOS.length &&
    DEV_PRODUTOS.every((x) => selecionados.includes(x))
  if (todos) {
    // Default: some da URL.
  } else if (selecionados.length === 0) {
    p.append(CHAVE, DevProduto.NONE)
  } else {
    for (const s of DEV_PRODUTOS) {
      if (selecionados.includes(s)) p.append(CHAVE, s)
    }
  }
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}
