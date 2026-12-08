// =============================================================================
// Cores pastel dos Projetos — identificação visual no Kanban Dev e na lista.
//
// A cor “oficial” vive em `Projeto.cor` quando o servidor já atribuiu. Sem ela
// (card só com `projeto_id`, ou projeto antigo), `corDoProjetoId` é estável: o
// mesmo id sempre pinta a mesma pastel, sem precisar de grant de Projetos.
// =============================================================================

/** Pastéis distintos o bastante para ler no card e na lista. */
export const PROJETO_CORES_PASTEL = [
  '#FECACA', // vermelho
  '#FED7AA', // laranja
  '#FDE68A', // âmbar
  '#D9F99D', // lima
  '#BBF7D0', // verde
  '#A7F3D0', // esmeralda
  '#99F6E4', // teal
  '#A5F3FC', // ciano
  '#BAE6FD', // céu
  '#BFDBFE', // azul
  '#C7D2FE', // indigo
  '#DDD6FE', // violeta
  '#E9D5FF', // roxo
  '#F5D0FE', // fuchsia
  '#FBCFE8', // rosa
  '#FECDD3', // rose
] as const

export type ProjetoCorPastel = (typeof PROJETO_CORES_PASTEL)[number]

const SET_PASTEL = new Set<string>(PROJETO_CORES_PASTEL)

export function ehCorPastelProjeto(cor: unknown): cor is string {
  const s = String(cor || '').trim().toUpperCase()
  return SET_PASTEL.has(s) || SET_PASTEL.has(s.replace(/^#/, '#')) || /^#[0-9A-F]{6}$/i.test(String(cor || ''))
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

/** Prefere a cor gravada; senão deriva do id. */
export function corDoProjeto(p: { id?: string; cor?: string | null }): string {
  const gravada = String(p.cor || '').trim()
  if (/^#[0-9A-Fa-f]{6}$/.test(gravada)) return gravada.toUpperCase()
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
