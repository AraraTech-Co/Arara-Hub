// =============================================================================
// Cores pastel dos Projetos — identificação visual no Kanban Dev e na lista.
//
// A cor “oficial” vive em `Projeto.cor` quando o servidor já atribuiu. Sem ela
// (card só com `projeto_id`, ou projeto antigo), `corDoProjetoId` é estável: o
// mesmo id sempre pinta a mesma pastel, sem precisar de grant de Projetos.
//
// Tons suaves de propósito: wash no card Dev não pode lavar título/status.
// =============================================================================

/** Pastéis suaves e distintos — sem lima/âmbar neon. */
export const PROJETO_CORES_PASTEL = [
  '#E8C5C5', // rosa antigo
  '#E8D2B8', // areia
  '#E2D9A8', // trigo
  '#D2DEC4', // sálvia
  '#C5D9CF', // menta
  '#C2D6D4', // água
  '#C2D2DC', // névoa azul
  '#C5CCE0', // pervincla
  '#CFC8E0', // lavanda
  '#DAC5DC', // lilás
  '#E0C5D0', // blush
  '#DCC8C8', // pó de arroz
  '#D4D0C8', // pedra quente
  '#CCD2CE', // cinza-verde
  '#D0CCD4', // malva
  '#C8D0D8', // cinza-azul
] as const

export type ProjetoCorPastel = (typeof PROJETO_CORES_PASTEL)[number]

const SET_PASTEL = new Set(PROJETO_CORES_PASTEL.map((c) => c.toUpperCase()))

export function ehCorPastelProjeto(cor: unknown): cor is string {
  const s = String(cor || '').trim().toUpperCase()
  return SET_PASTEL.has(s)
}

/** Hash FNV-1a → índice estável na paleta. */
export function corDoProjetoId(id: string): string {
  const s = String(id || '')
  if (!s) return PROJETO_CORES_PASTEL[0]
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return PROJETO_CORES_PASTEL[(h >>> 0) % PROJETO_CORES_PASTEL.length]
}

/** Prefere a cor gravada se for pastel da paleta; senão deriva do id. */
export function corDoProjeto(p: { id?: string; cor?: string | null }): string {
  const gravada = String(p.cor || '').trim().toUpperCase()
  if (ehCorPastelProjeto(gravada)) return gravada
  return corDoProjetoId(String(p.id || ''))
}

/** Primeira pastel ainda livre; se todas ocupadas, volta ao hash do `paraId`. */
export function proximaCorLivre(usadas: Iterable<string>, paraId = ''): string {
  const ocupadas = new Set(
    [...usadas].map((c) => String(c || '').trim().toUpperCase()).filter(Boolean),
  )
  for (const c of PROJETO_CORES_PASTEL) {
    if (!ocupadas.has(c.toUpperCase())) return c
  }
  return corDoProjetoId(paraId || String(ocupadas.size))
}

export function hexComAlpha(hex: string, alpha: number): string {
  const h = String(hex || '').replace('#', '')
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) return `rgba(148,163,184,${alpha})`
  const n = parseInt(h, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r},${g},${b},${alpha})`
}
